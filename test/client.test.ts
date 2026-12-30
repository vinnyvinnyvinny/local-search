import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config.js';
import { EmbedClient, EmbedUnavailable, TextTooLong } from '../src/embed-client.js';

let http: Server | undefined;
afterEach(() => void http?.close());

async function answering(status: number, body: unknown): Promise<{ client: EmbedClient; sent: any[] }> {
  const sent: any[] = [];
  http = createServer(async (request, response) => {
    let text = '';
    for await (const part of request) text += part;
    if (text) sent.push(JSON.parse(text));
    response.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));
  });
  await new Promise<void>(resolve => http!.listen(0, '127.0.0.1', resolve));
  return { client: new EmbedClient(`http://127.0.0.1:${(http.address() as AddressInfo).port}`), sent };
}

describe('EmbedClient', () => {
  it('reads packed embeddings, at length 1', async () => {
    const embedding = Buffer.from(new Float32Array([3, 4]).buffer).toString('base64');
    const { client, sent } = await answering(200, { model: 'm', data: [{ embedding }] });
    const { vector, model } = await client.embed('hello', 'search_query');
    expect([...vector].map(value => +value.toFixed(3))).toEqual([0.6, 0.8]);
    expect(model).toBe('m');
    expect(sent).toEqual([{ input: 'hello', task: 'search_query', encoding_format: 'base64' }]);
  });

  it('tells problems that pass from ones that do not', async () => {
    await expect((await answering(503, { error: { code: 'model_not_downloaded' } })).client.embed('x', 'search_query')).rejects.toThrow(EmbedUnavailable);
    http!.close();
    await expect((await answering(400, { error: { code: 'text_too_long' } })).client.embed('x', 'search_query')).rejects.toThrow(TextTooLong);
    http!.close();
    await expect((await answering(500, { error: { code: 'embedding_failed' } })).client.embed('x', 'search_query')).rejects.toThrow('embedding_failed');
    http!.close();
    await expect((await answering(403, { error: 'Host not allowed' })).client.status()).rejects.toThrow('ALLOWED_HOSTS');
    await expect(new EmbedClient('http://127.0.0.1:1').status()).rejects.toThrow(EmbedUnavailable);
  });

  it('sends its key, and waits rather than fails when it is refused', async () => {
    const asked: (string | undefined)[] = [];
    http = createServer((request, response) => {
      asked.push(request.headers.authorization);
      const allowed = request.url === '/health' || request.headers.authorization === 'Bearer right';
      response.writeHead(allowed ? 200 : 401, { 'content-type': 'application/json' }).end(JSON.stringify({ version: '1', model_ready: true }));
    });
    await new Promise<void>(resolve => http!.listen(0, '127.0.0.1', resolve));
    const url = `http://127.0.0.1:${(http.address() as AddressInfo).port}`;

    expect(await new EmbedClient(url, 'right').status()).toEqual({ version: '1', ready: true });
    expect(asked).toEqual(['Bearer right', 'Bearer right']);
    await expect(new EmbedClient(url).status()).rejects.toThrow('needs an API key');
    await expect(new EmbedClient(url, 'wrong').status()).rejects.toThrow('refused the API key');
    await expect(new EmbedClient(url, 'wrong').embed('x', 'search_query')).rejects.toThrow(EmbedUnavailable);
  });
});

describe('loadConfig', () => {
  it('has defaults, and refuses mistakes', () => {
    expect(loadConfig({})).toMatchObject({ port: 9878, host: '127.0.0.1', embedUrl: 'http://localhost:9877', allowedHosts: [] });
    expect(loadConfig({ EMBED_URL: 'http://local-embed:9877/', ALLOWED_HOSTS: 'a, b' })).toMatchObject({ embedUrl: 'http://local-embed:9877', allowedHosts: ['a', 'b'] });
    expect(loadConfig({}).sharedWordsWeight).toBe(0.15);
    expect(loadConfig({ SEARCH_SHARED_WORDS_WEIGHT: '0' }).sharedWordsWeight).toBe(0);
    for (const value of ['-0.1', '2', 'x', ' ']) expect(() => loadConfig({ SEARCH_SHARED_WORDS_WEIGHT: value })).toThrow('SEARCH_SHARED_WORDS_WEIGHT');
    expect(loadConfig({}).wordsWeight).toBe(0.2);
    expect(loadConfig({ SEARCH_WORDS_WEIGHT: '0' }).wordsWeight).toBe(0);
    expect(() => loadConfig({ SEARCH_WORDS_WEIGHT: '2' })).toThrow('SEARCH_WORDS_WEIGHT');
    expect(loadConfig({ API_KEY: '', EMBED_API_KEY: 'k' })).toMatchObject({ apiKey: null, embedApiKey: 'k' });
    expect(loadConfig({ EMBED_API_KEY: 'k', EMBED_READ_API_KEY: 'r' }).embedApiKey).toBe('k');
    expect(loadConfig({ EMBED_API_KEY: '', EMBED_READ_API_KEY: 'r' }).embedApiKey).toBe('r');
    // The kit's keys only go to its own local-embed.
    const kit = { KIT_EMBED_API_KEY: 'main', KIT_EMBED_READ_API_KEY: 'reader' };
    const key = (EMBED_URL: string, more = {}) => loadConfig({ EMBED_URL, ...kit, ...more }).embedApiKey;
    expect(key('http://local-embed:9877')).toBe('main');
    expect(key('http://local-embed:9877', { KIT_EMBED_API_KEY: '' })).toBe('reader');
    expect(key('http://local-embed:9877', { KIT_EMBED_API_KEY: 'open', KIT_EMBED_READ_API_KEY: '' })).toBeNull();
    for (const url of ['http://host.docker.internal:9877', 'https://local-embed.example.com']) {
      expect(key(url)).toBeNull();
      expect(key(url, { EMBED_API_KEY: 'theirs' })).toBe('theirs');
    }
    expect(() => loadConfig({ API_KEY: 'two words' })).toThrow('API_KEY');
    expect(() => loadConfig({ PORT: 'x' })).toThrow('PORT');
    expect(() => loadConfig({ EMBED_URL: 'local-embed:9877' })).toThrow('EMBED_URL');
  });
});
