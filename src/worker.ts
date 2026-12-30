import { EventEmitter, once } from 'node:events';
import { halve } from './chunker.js';
import { EmbedUnavailable, fromBase64, similarity, TextTooLong, toBytes, type Embedder } from './embed-client.js';
import { splitDocument, textToEmbed } from './headings.js';
import type { EmbeddedChunk, Job, Store } from './store.js';

// Embedded again whenever local-embed may have changed, to see whether its embeddings did.
const PROBES = [
  'The library opens at nine and closes at half past five.',
  'Où se trouve la gare la plus proche ?',
  'const total = prices.reduce((sum, price) => sum + price, 0);',
];

/**
 * Embeddings of the same text at least this similar count as the same. They are not always
 * identical, because processors round differently. Unrelated texts score far lower.
 */
export const SAME_EMBEDDING = 0.99;

const IDLE_CHECK_MS = 60_000;
const MAX_BACKOFF_MS = 30_000;

/** Splits and embeds waiting documents, one chunk at a time, for as long as the service runs. */
export class Worker {
  private readonly events = new EventEmitter().setMaxListeners(0);
  private readonly stopping = new AbortController();
  private running: Promise<void> | null = null;
  private checking: Promise<void> | null = null;
  private checkedSinceStart = false;

  constructor(private readonly store: Store, private readonly embedder: Embedder) {}

  start(): void {
    this.running ??= this.run();
  }

  async stop(): Promise<void> {
    this.stopping.abort();
    await this.running;
  }

  /** Tells the worker, and anyone waiting for documents, that something changed. */
  wake(): void {
    this.events.emit('wake');
    this.events.emit('progress');
  }

  /** Waits until none of these documents are waiting, or time runs out. Says whether they are ready. */
  async waitFor(collection: string, ids: string[], ms: number): Promise<boolean> {
    const signal = AbortSignal.any([AbortSignal.timeout(ms), this.stopping.signal]);
    while (this.store.anyWaiting(collection, ids)) {
      try {
        await once(this.events, 'progress', { signal });
      } catch {
        return false;
      }
    }
    return true;
  }

  /** Makes sure stored embeddings can be compared with new ones. Call before embedding anything. */
  async check(): Promise<void> {
    this.checking ??= this.compareEmbeddings().finally(() => (this.checking = null));
    await this.checking;
  }

  private async compareEmbeddings(): Promise<void> {
    const { version, ready } = await this.embedder.status();
    if (!ready) throw new EmbedUnavailable('local-embed has not finished downloading its model', 'model_not_downloaded');
    const known = this.store.identity();
    if (known?.version === version && this.checkedSinceStart) return;

    const results = [];
    for (const probe of PROBES) results.push(await this.embedder.embed(probe, 'search_document'));
    const model = results[0]!.model;
    const same = known !== null && results.every(({ vector }, i) => similarity(vector, fromBase64(known.probes[i] ?? '')) >= SAME_EMBEDDING);
    // Keep the first ones when they match, so that many small changes can't add up unnoticed.
    const probes = same ? known.probes : results.map(({ vector }) => Buffer.from(toBytes(vector)).toString('base64'));
    this.store.setIdentity({ version, model, probes }, !same);
    if (known && !same) console.log('[search] local-embed now makes different embeddings, so everything is being embedded again');
    this.checkedSinceStart = true;
    if (!same) this.wake();
  }

  private async run(): Promise<void> {
    let backoff = 1000;
    let reported = false;
    while (!this.stopping.signal.aborted) {
      let job: Job | null = null;
      try {
        await this.check();
        job = this.store.nextJob();
        if (job) await this.embed(job);
        else await this.pause(IDLE_CHECK_MS);
        backoff = 1000;
        reported = false;
      } catch (err) {
        if (err instanceof EmbedUnavailable || !job) {
          if (!reported) console.error(`[search] ${err instanceof Error ? err.message : String(err)}. Trying again until it works`);
          reported = true;
        } else {
          const problem = err instanceof Error ? err.message : String(err);
          console.error(`[search] Embedding a document failed: ${problem}`);
          this.store.fail(job, problem);
          this.events.emit('progress');
        }
        await this.sleep(backoff);
        backoff = Math.min(backoff * 2, MAX_BACKOFF_MS);
      }
    }
  }

  private async pause(ms: number): Promise<void> {
    const signal = AbortSignal.any([AbortSignal.timeout(ms), this.stopping.signal]);
    await once(this.events, 'wake', { signal }).catch(() => undefined);
  }

  private async sleep(ms: number): Promise<void> {
    const signal = AbortSignal.any([AbortSignal.timeout(ms), this.stopping.signal]);
    if (!signal.aborted) await once(signal, 'abort');
  }

  private async embed(job: Job): Promise<void> {
    const todo = splitDocument(job.text, job);
    const chunks: EmbeddedChunk[] = [];
    while (todo.length > 0) {
      const piece = todo.shift()!;
      let vector = this.store.reusable(job, piece);
      if (!vector) {
        try {
          vector = (await this.embedder.embed(textToEmbed(piece), 'search_document')).vector;
        } catch (err) {
          const halves = err instanceof TextTooLong ? halve(piece.text) : null;
          if (!halves) throw err;
          todo.unshift(...halves.map(text => ({ ...piece, text })));
          continue;
        }
        this.store.stage(job, piece, vector);
        // What is done so far is kept, so it is fine to leave and come back.
        if (this.stopping.signal.aborted || !this.store.isCurrent(job)) return;
        if (job.state !== 1 && todo.length > 0 && this.store.hasNew()) return;
      }
      chunks.push({ ...piece, vector });
    }
    await this.check(); // local-embed may have been updated part-way through.
    this.store.finish(job, chunks);
    this.events.emit('progress');
  }
}
