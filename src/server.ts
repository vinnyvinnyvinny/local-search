import Fastify, { type FastifyError, type FastifyInstance, type FastifyReply, type FastifyRequest } from 'fastify';
import { createWriteStream, readdirSync, readFileSync, rmSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';
import { refusalReason } from './access.js';
import { checkKeys, READS, noKeyWarning } from './access-level.js';
import { appOf, APPS_READ, canRead, checkAppKeys, checkRequest, describeAccess } from './app-keys.js';
import { loadConfig, type Config } from './config.js';
import { EmbedClient, type Embedder } from './embed-client.js';
import { RequestError } from './errors.js';
import { PAGE } from './page.js';
import { invalid, readCheck, readDocuments, readListing, readName, readSearch, readSettings, readSimilar } from './input.js';
import { flatten } from './map.js';
import { Store, type Collection, type Hit } from './store.js';
import { exportLines, importFile } from './transfer.js';
import { sharedWords, words } from './words.js';
import { Worker } from './worker.js';

const { version: VERSION } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as { version: string };

const SLOW_REQUEST_MS = 5000;
const HEALTH_LIMIT_MS = 2000;
const WAIT_MS = 30_000;
// Keep below stop_grace_period in docker-compose.yml.
const SHUTDOWN_LIMIT_MS = 25_000;

// How many of the closest documents a check compares word by word.
const CHECK_CANDIDATES = 200;

// The most documents on a map. Drawing it up holds up other requests, so this keeps it to about a second.
const MAP_LIMIT = 2000;

const MB = 1024 * 1024;
const round = (score: number): number => Math.round(score * 10_000) / 10_000;

type Named = { Params: { name: string } };

export interface Options extends Partial<Config> {
  embedder?: Embedder;
  /** How long `"wait": true` waits. */
  waitMs?: number;
}

export async function buildServer({ embedder: givenEmbedder, waitMs = WAIT_MS, ...overrides }: Options = {}): Promise<FastifyInstance> {
  const config: Config = { ...loadConfig(), ...overrides };
  checkKeys(config);
  checkAppKeys(config);
  const embedder = givenEmbedder ?? new EmbedClient(config.embedUrl, config.embedApiKey);
  const store = new Store(join(config.dataDir, 'local-search.db'));
  const worker = new Worker(store, embedder);
  // Left by an import that was interrupted.
  for (const file of readdirSync(config.dataDir)) {
    if (/^import-[0-9a-f-]+\.tmp$/.test(file)) rmSync(join(config.dataDir, file), { force: true });
  }
  const server = Fastify({ logger: false, bodyLimit: config.maxRequestMb * MB });

  // Some HTTP helpers say that every request is JSON, even one with nothing in it, such as a delete.
  const parseJson = server.getDefaultJsonParser('error', 'error');
  server.addContentTypeParser('application/json', { parseAs: 'string' }, (request, body, done) => {
    if (body.length === 0) done(null, undefined);
    else void parseJson(request, body as string, done);
  });

  server.addHook('onRequest', async (request, reply) => {
    const reason = refusalReason(request.headers.host, request.headers.origin, config.allowedHosts);
    if (reason) throw new RequestError(403, 'forbidden', reason);
    try {
      checkRequest(config, request);
    } catch (err) {
      if (err instanceof RequestError && err.status === 401) reply.header('www-authenticate', 'Bearer');
      throw err;
    }
  });

  server.setErrorHandler((err: FastifyError | RequestError, _request, reply) => {
    if (err instanceof RequestError) return reply.status(err.status).send({ error: err.message, code: err.code });
    // Fastify's own refusals, such as for a body that is not JSON.
    if ('statusCode' in err && err.statusCode && err.statusCode < 500) return reply.status(err.statusCode).send({ error: err.message, code: 'invalid_request' });
    console.error(`[search] ${err.message}`);
    return reply.status(500).send({ error: 'Something went wrong. The service log says more', code: 'internal_error' });
  });
  server.setNotFoundHandler((_request, reply) => reply.status(404).send({ error: 'Unknown address', code: 'not_found' }));

  // Logs must never include document text, questions or ids.
  server.addHook('onResponse', async (request: FastifyRequest, reply: FastifyReply) => {
    if (reply.statusCode < 400 && reply.elapsedTime < SLOW_REQUEST_MS) return;
    const app = appOf(config, request);
    console.log(`[search] ${request.method} ${request.routeOptions.url ?? '(unknown path)'} ${reply.statusCode} in ${Math.round(reply.elapsedTime)}ms${app ? ` for ${app.app}` : ''}`);
  });

  server.addHook('onReady', async () => worker.start());
  server.addHook('onClose', async () => {
    await worker.stop();
    store.close();
  });

  const describe = (collection: Collection) => {
    const counts = store.counts(collection.id);
    return {
      name: collection.name,
      chunk_size: collection.chunk_size,
      chunk_overlap: collection.chunk_overlap,
      split_at_headings: collection.split_at_headings,
      ...counts,
      ...(counts.failed > 0 && { failed_ids: store.failedIds(collection.id) }),
    };
  };
  /** A chunk as answers show it, with the headings it is under. */
  const found = (chunkId: number) => {
    const { text: chunk, headings } = store.chunk(chunkId);
    return { headings, chunk };
  };
  /** Whether an answer has every match. If not, says what to do something about first: wait, ask for more, or look at what failed. */
  const completeness = (collection: Collection, limited: boolean) => {
    const { waiting, failed } = store.counts(collection.id);
    const reason = waiting > 0 ? 'waiting' : limited ? 'limit' : failed > 0 ? 'failed' : null;
    return { complete: reason === null, ...(reason !== null && { stopped_by: reason }) };
  };

  // ── Service ───────────────────────────────────────────────────────────────

  server.get('/', async (_request, reply) => {
    // The page may talk to this service and nothing else.
    reply.header('content-security-policy', "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'");
    return reply.type('text/html; charset=utf-8').send(PAGE);
  });

  server.get('/health', async () => {
    const limit = new Promise<null>(resolve => setTimeout(resolve, HEALTH_LIMIT_MS, null).unref());
    const embed = await Promise.race([embedder.status().catch(() => null), limit]);
    return { status: 'ok', version: VERSION, model_ready: embed?.ready ?? false, waiting: store.waiting() };
  });

  server.get('/access', APPS_READ, async request => describeAccess(config, request));

  // ── Collections ───────────────────────────────────────────────────────────

  server.get('/collections', APPS_READ, async request => {
    const readable = canRead(config, request);
    return { collections: store.collections().filter(({ name }) => readable(name)).map(describe) };
  });

  server.get<Named>('/collections/:name', READS, async request => describe(store.get(request.params.name)));

  server.put<Named>('/collections/:name', async request => {
    const name = readName(request.params.name);
    const collection = store.configure(name, readSettings(request.body, store.find(name) ?? undefined));
    worker.wake();
    return describe(collection);
  });

  server.delete<Named>('/collections/:name', async (request, reply) => {
    store.remove(request.params.name);
    worker.wake();
    return reply.status(204).send();
  });

  // ── Documents ─────────────────────────────────────────────────────────────

  server.put<Named>('/collections/:name/documents', async (request, reply) => {
    const name = readName(request.params.name);
    const { documents, wait } = readDocuments(request.body);
    const queued = store.put(name, documents);
    worker.wake();
    const ids = documents.map(document => document.id);
    const searchable = wait ? await worker.waitFor(name, ids, waitMs) : !store.anyWaiting(name, ids);
    return reply.status(searchable ? 200 : 202).send({ documents: documents.length, queued, searchable });
  });

  server.delete<{ Params: { name: string; '*': string } }>('/collections/:name/documents/*', async (request, reply) => {
    store.removeDocument(request.params.name, request.params['*']);
    worker.wake();
    return reply.status(204).send();
  });

  // ── Looking at what is stored ─────────────────────────────────────────────

  // A POST, so that what is looked for stays out of addresses, which proxies may log.
  server.post<Named>('/collections/:name/documents/list', READS, async request => {
    const listing = readListing(request.body);
    const { total, documents, more } = store.list(store.get(request.params.name).id, listing);
    return { complete: !more, ...(more && { stopped_by: 'limit', next: documents.at(-1)!.id }), total, documents };
  });

  server.get<{ Params: { name: string; '*': string }; Querystring: { embeddings?: string } }>('/collections/:name/documents/*', READS, async request => {
    const { embeddings = 'false' } = request.query;
    if (embeddings !== 'true' && embeddings !== 'false') throw invalid('embeddings must be true or false');
    const { stored, chunks: _count, ...document } = store.document(store.get(request.params.name).id, request.params['*']);
    return {
      ...document,
      ...(stored.length > 0 && { model: store.identity()?.model, dimensions: stored[0]!.vector.length }),
      chunks: stored.map(({ text, headings, vector }) => ({ headings, text, ...(embeddings === 'true' && { embedding: Array.from(vector) }) })),
    };
  });

  server.post<Named>('/collections/:name/similar', READS, async request => {
    const { id, chunk, limit } = readSimilar(request.body);
    const collection = store.get(request.params.name);
    const { stored } = store.document(collection.id, id);
    if (stored.length === 0) throw new RequestError(409, 'not_embedded', 'That document has no embeddings yet');
    if (chunk >= stored.length) throw invalid(`chunk must be from 0 to ${stored.length - 1} for this document`);
    // One extra for the document itself, and one that shows whether there are more.
    const hits = store.nearest(collection.id, stored[chunk]!.vector, limit + 2, {}).filter(hit => hit.id !== id);
    const results = hits.slice(0, limit).map(({ id: other, labels, chunkId, score }) => ({ id: other, ...found(chunkId), score: round(score), labels }));
    return { ...completeness(collection, hits.length > limit), results };
  });

  server.get<Named>('/collections/:name/map', READS, async request => {
    const collection = store.get(request.params.name);
    const { documents, more } = store.averages(collection.id, MAP_LIMIT);
    const { points, kept } = flatten(documents.map(({ vector }) => vector));
    return { ...completeness(collection, more), kept: round(kept), points: documents.map(({ id, labels }, i) => ({ id, x: round(points[i]!.x), y: round(points[i]!.y), labels })) };
  });

  // ── Searching ─────────────────────────────────────────────────────────────

  server.post<Named>('/collections/:name/search', READS, async request => {
    const { text, limit, scope, weight } = readSearch(request.body, config.wordsWeight);
    store.get(request.params.name);
    await worker.check();
    const { vector } = await embedder.embed(text, 'search_query');
    const collection = store.get(request.params.name); // It may have been deleted meanwhile.
    const hits = store.nearest(collection.id, vector, limit + 1, scope, { text, weight }); // One extra shows whether there are more.
    const results = hits
      .slice(0, limit)
      .map(({ id, labels, chunkId, score, words: share }) => ({ id, ...found(chunkId), score: round(score), words: round(share), labels }));
    return { ...completeness(collection, hits.length > limit), results };
  });

  server.post<Named>('/collections/:name/check', READS, async request => {
    const { text, limit, scope, weight } = readCheck(request.body, config.sharedWordsWeight);
    const { chunk_size: size } = store.get(request.params.name);
    if (text.trim().length > size) throw invalid(`text must fit in one chunk, which is ${size} characters in this collection`);
    await worker.check();
    const { vector } = await embedder.embed(text.trim(), 'search_document');
    const collection = store.get(request.params.name);

    const identical = store.identical(collection.id, text, scope);
    const matches = identical.map(({ id, text: chunk, labels }) => ({ id, headings: [] as string[], chunk: chunk.trim(), exact: true, score: 1, shared_words: 1, labels }));
    const same = new Set(identical.map(({ id }) => id));
    const wanted = words(text);
    const order = ({ score, shared_words }: { score: number; shared_words: number }) => score + weight * shared_words;
    const near = store
      .nearest(collection.id, vector, Math.max(CHECK_CANDIDATES, limit + 1) + same.size, scope)
      .filter(({ id }) => !same.has(id))
      .map(({ id, labels, chunkId, score }: Hit) => {
        const { headings, chunk } = found(chunkId);
        return { id, headings, chunk, exact: false, score: round(score), shared_words: round(sharedWords(wanted, words(chunk))), labels };
      })
      .sort((a, b) => order(b) - order(a));
    const all = [...matches, ...near];
    return { ...completeness(collection, all.length > limit), matches: all.slice(0, limit) };
  });

  // ── Export and import ─────────────────────────────────────────────────────

  server.get<Named & { Querystring: { embeddings?: string } }>('/collections/:name/export', READS, async (request, reply) => {
    const { embeddings = 'true' } = request.query;
    if (embeddings !== 'true' && embeddings !== 'false') throw invalid('embeddings must be true or false');
    const collection = store.get(request.params.name);
    reply.header('content-type', 'application/x-ndjson; charset=utf-8');
    reply.header('content-disposition', `attachment; filename="${collection.name}.jsonl"`);
    return reply.send(Readable.from(exportLines(store, collection, embeddings === 'true')));
  });

  // In a scope of its own, because its body goes to a file instead of being read as JSON.
  let importing = false;
  await server.register(async scope => {
    scope.removeAllContentTypeParsers();
    scope.addContentTypeParser('*', (_request, _payload, done) => done(null));

    scope.post<Named & { Querystring: { mode?: string } }>('/collections/:name/import', { bodyLimit: config.maxImportMb * MB }, async request => {
      const name = readName(request.params.name);
      const { mode = null } = request.query;
      if (mode !== null && mode !== 'merge' && mode !== 'replace') throw invalid('mode must be merge or replace');
      if (!mode && store.find(name)) throw new RequestError(409, 'collection_exists', `Collection ${name} already exists. To import into it, add ?mode=merge or ?mode=replace`);
      if (importing) throw new RequestError(409, 'import_in_progress', 'Another import is running. Try again when it has finished');
      importing = true;
      const file = join(config.dataDir, `import-${randomUUID()}.tmp`);
      try {
        let bytes = 0;
        const limit = new Transform({
          transform(chunk: Buffer, _encoding, done) {
            bytes += chunk.length;
            if (bytes > config.maxImportMb * MB) done(new RequestError(413, 'file_too_large', `The file is over ${config.maxImportMb} MB. SEARCH_MAX_IMPORT_MB can raise this`));
            else done(null, chunk);
          },
        });
        await pipeline(request.raw, limit, createWriteStream(file, { mode: 0o600 }));
        return await importFile({ store, worker, embedder }, file, name, mode);
      } finally {
        importing = false;
        rmSync(file, { force: true });
      }
    });
  });

  return server;
}

// Finishes requests already being handled, then exits. A second signal, or taking
// too long, exits straight away.
function stopOnSignal(server: FastifyInstance): void {
  let stopping = false;
  const stop = (signal: string) => {
    if (stopping) process.exit(1);
    stopping = true;
    console.log(`[search] ${signal} received, finishing active requests`);
    setTimeout(() => {
      console.error('[search] Requests still running, stopping anyway');
      process.exit(1);
    }, SHUTDOWN_LIMIT_MS);
    server.close().then(
      () => {
        console.log('[search] Stopped');
        process.exit(0);
      },
      (err: unknown) => {
        console.error('[search] Stopping failed:', err instanceof Error ? err.message : err);
        process.exit(1);
      },
    );
  };
  process.on('SIGTERM', stop);
  process.on('SIGINT', stop);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    const config = loadConfig();
    const warning = noKeyWarning(process.env, config, config.host, config.appKeys?.length);
    const server = await buildServer(config);
    stopOnSignal(server);
    await server.listen({ port: config.port, host: config.host });
    console.log(`[search] Listening on ${config.host}:${config.port}, using local-embed at ${config.embedUrl}`);
    if (warning) console.warn(`[search] ${warning}`);
  } catch (err) {
    console.error('[search] Fatal:', err instanceof Error ? err.message : err);
    process.exit(1);
  }
}
