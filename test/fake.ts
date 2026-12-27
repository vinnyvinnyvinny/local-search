import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, vi } from 'vitest';
import type { FastifyInstance } from 'fastify';
import type { Config } from '../src/config.js';
import { EmbedUnavailable, TextTooLong, toUnitLength, type Embedder, type EmbedTask } from '../src/embed-client.js';
import { buildServer } from '../src/server.js';

/** Stands in for local-embed. Texts are similar when they share words. */
export class FakeEmbedder implements Embedder {
  version = '1.0.0';
  /** Change this to make different embeddings. */
  flavour = 'a';
  up = true;
  ready = true;
  maxLength = Infinity;
  /** Texts containing this always fail. */
  poison: string | null = null;
  /** Embeddings wait for this. */
  gate: Promise<void> = Promise.resolve();
  texts: string[] = [];

  async status() {
    if (!this.up) throw new EmbedUnavailable("local-embed can't be reached");
    return { version: this.version, ready: this.ready };
  }

  async embed(text: string, task: EmbedTask) {
    if (!this.up) throw new EmbedUnavailable("local-embed can't be reached");
    if (task === 'search_document') this.texts.push(text);
    if (text.length > this.maxLength) throw new TextTooLong('too long');
    if (this.poison && text.includes(this.poison)) throw new Error('local-embed answered 500');
    const flavour = this.flavour;
    await this.gate;
    const vector = new Float32Array(256);
    for (const word of text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? ['?']) {
      vector[createHash('md5').update(flavour + word).digest().readUInt16LE(0) % 256]! += 1;
    }
    return { vector: toUnitLength(vector), model: 'fake' };
  }
}

const cleanups: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
  vi.restoreAllMocks();
});

export function dataDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'local-search-test-'));
  cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

export interface Service {
  server: FastifyInstance;
  embedder: FakeEmbedder;
  dir: string;
  call(method: 'GET' | 'PUT' | 'POST' | 'DELETE', url: string, body?: unknown): Promise<{ status: number; body: any; text: string }>;
  /** Waits until nothing is waiting to be embedded. */
  settle(): Promise<void>;
}

export async function startService({ embedder = new FakeEmbedder(), dir = dataDir(), waitMs = 5000, config = {} as Partial<Config> } = {}): Promise<Service> {
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
  const server = await buildServer({ embedder, dataDir: dir, waitMs, ...config });
  await server.ready();
  cleanups.push(() => server.close());
  const call: Service['call'] = async (method, url, body) => {
    const raw = typeof body === 'string';
    const response = await server.inject({
      method,
      url,
      headers: { host: 'localhost' },
      ...(body !== undefined && { payload: raw ? body : JSON.stringify(body), headers: { host: 'localhost', 'content-type': raw ? 'application/x-ndjson' : 'application/json' } }),
    });
    const json = String(response.headers['content-type'] ?? '').startsWith('application/json');
    return { status: response.statusCode, body: json ? response.json() : undefined, text: response.body };
  };
  return {
    server, embedder, dir, call,
    settle: () => vi.waitFor(async () => { if ((await call('GET', '/health')).body.waiting > 0) throw new Error('still waiting'); }, { timeout: 8000, interval: 10 }),
  };
}

export const NOTES = [
  { id: 'key', text: 'The spare key is under the blue flowerpot by the back door.', labels: { area: 'home', tags: ['outside'] } },
  { id: 'bins', text: 'Bins go out on Tuesday evening, and recycling every other week.', labels: { area: 'home', tags: ['weekly', 'outside'] } },
  { id: 'boiler', text: 'The boiler was last serviced in March by a local engineer.', labels: { area: 'heating', year: 2026 } },
];
