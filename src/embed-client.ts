import { RequestError } from './errors.js';

/** local-embed can't be reached, or has no model yet. Worth trying again later. */
export class EmbedUnavailable extends RequestError {
  constructor(message: string, code: 'model_not_downloaded' | 'embed_unavailable' = 'embed_unavailable') {
    super(503, code, message);
  }
}

/** The text has more tokens than local-embed accepts. */
export class TextTooLong extends Error {}

export interface EmbedStatus {
  version: string;
  ready: boolean;
}

export type EmbedTask = 'search_document' | 'search_query';

export interface Embedder {
  status(): Promise<EmbedStatus>;
  embed(text: string, task: EmbedTask): Promise<{ vector: Float32Array; model: string }>;
}

/** Scales a vector to length 1, so that similarity is a plain multiplication. */
export function toUnitLength(vector: Float32Array): Float32Array {
  let sum = 0;
  for (const value of vector) sum += value * value;
  const length = Math.sqrt(sum);
  if (!Number.isFinite(length) || length === 0) throw new Error('Not a usable embedding');
  return vector.map(value => value / length);
}

export function similarity(a: Float32Array, b: Float32Array): number {
  if (a.length !== b.length) return -1;
  let sum = 0;
  for (let i = 0; i < a.length; i++) sum += a[i]! * b[i]!;
  return sum;
}

const STATUS_TIMEOUT_MS = 20_000;
const EMBED_TIMEOUT_MS = 5 * 60_000; // Loading the model can take a while on a slow computer.

/** Error messages here must never include the text being embedded. */
export class EmbedClient implements Embedder {
  constructor(private readonly url: string, private readonly key: string | null = null) {}

  private async request(path: string, timeout: number, init?: RequestInit): Promise<{ status: number; body: any }> {
    try {
      const headers = { ...init?.headers, ...(this.key && { authorization: `Bearer ${this.key}` }) };
      const response = await fetch(this.url + path, { ...init, headers, signal: AbortSignal.timeout(timeout) });
      return { status: response.status, body: await response.json() };
    } catch (err) {
      const reason = err instanceof Error && err.name === 'TimeoutError' ? 'took too long to answer' : "can't be reached";
      throw new EmbedUnavailable(`local-embed ${reason} at ${this.url}`);
    }
  }

  /** Waiting is better than failing documents, because putting the key right makes them work. */
  private refused(): EmbedUnavailable {
    return new EmbedUnavailable(`local-embed at ${this.url} ${this.key ? 'refused the API key' : 'needs an API key'}. Set EMBED_API_KEY to its API_KEY`);
  }

  async status(): Promise<EmbedStatus> {
    const { status, body } = await this.request('/health', STATUS_TIMEOUT_MS);
    if (status !== 200 || typeof body?.version !== 'string') {
      throw new EmbedUnavailable(`local-embed at ${this.url} answered ${status}. If that is a refusal, add this address to its ALLOWED_HOSTS`);
    }
    // /health needs no key, so ask for something that does.
    if ((await this.request('/v1/models', STATUS_TIMEOUT_MS)).status === 401) throw this.refused();
    return { version: body.version, ready: body.model_ready !== false };
  }

  async embed(text: string, task: EmbedTask): Promise<{ vector: Float32Array; model: string }> {
    const { status, body } = await this.request('/v1/embeddings', EMBED_TIMEOUT_MS, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ input: text, task, encoding_format: 'base64' }),
    });
    if (status === 401) throw this.refused();
    if (status === 503) throw new EmbedUnavailable('local-embed has not finished downloading its model', 'model_not_downloaded');
    if (body?.error?.code === 'text_too_long') throw new TextTooLong('Text is too long for local-embed');
    const encoded = body?.data?.[0]?.embedding;
    if (status !== 200 || typeof encoded !== 'string') throw new Error(`local-embed answered ${status} (${body?.error?.code ?? 'no code'})`);
    return { vector: toUnitLength(fromBase64(encoded)), model: String(body.model) };
  }
}

/** 32-bit numbers, lowest byte first. */
export function fromBase64(text: string): Float32Array {
  return fromBytes(Buffer.from(text, 'base64'));
}

export function fromBytes(bytes: Uint8Array): Float32Array {
  if (bytes.byteLength === 0 || bytes.byteLength % 4 !== 0) throw new Error('Not a usable embedding');
  const copy = new Uint8Array(bytes); // Its own memory, so it starts at a multiple of 4.
  return new Float32Array(copy.buffer);
}

export function toBytes(vector: Float32Array): Uint8Array {
  return new Uint8Array(vector.buffer, vector.byteOffset, vector.byteLength);
}
