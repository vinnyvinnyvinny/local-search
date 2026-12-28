import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config.js';
import { keyRefusal, readKey } from '../src/key.js';
import { buildServer } from '../src/server.js';

const embedder = { status: async () => ({ version: '1', ready: false }), embed: async () => { throw new Error('Not used'); } };
const dataDir = mkdtempSync(join(tmpdir(), 'local-search-key-'));
afterAll(() => rmSync(dataDir, { recursive: true, force: true }));

describe('readKey', () => {
  it('treats unset and empty as none, and refuses keys that a header may not carry', () => {
    expect(readKey('API_KEY', undefined)).toBeNull();
    expect(readKey('API_KEY', '')).toBeNull();
    expect(readKey('API_KEY', 'a+/=1')).toBe('a+/=1');
    for (const value of [' ', 'two words', 'clé', 'line\nbreak']) {
      expect(() => readKey('API_KEY', value)).toThrow(/^API_KEY can only have/);
    }
  });
});

describe('keyRefusal', () => {
  it.each(['Bearer secret', 'bearer secret', 'Bearer  secret '])('allows "%s"', header => {
    expect(keyRefusal('secret', '/models', header)).toBeNull();
  });
  it.each([undefined, '', 'secret', 'Basic secret', 'Bearer', 'Bearer secre', 'Bearer secrets', 'Bearer SECRET', 'Bearer x secret'])('refuses "%s"', header => {
    expect(keyRefusal('secret', '/models', header)).toContain('API key');
  });
});

describe('server', () => {
  let server: Awaited<ReturnType<typeof buildServer>> | undefined;
  afterEach(() => server?.close());

  it('with a key, leaves only the page and /health open', async () => {
    server = await buildServer({ embedder, dataDir, apiKey: 'secret' });
    for (const url of ['/', '/health']) expect((await server.inject(url)).statusCode).toBe(200);
    for (const url of ['/collections', '/nothing-here', '//health', '/health/']) {
      const refused = await server.inject(url);
      expect(refused.statusCode).toBe(401);
      expect(refused.headers['www-authenticate']).toBe('Bearer');
      expect(refused.body).not.toContain('secret');
    }
    expect((await server.inject({ url: '/collections', headers: { authorization: 'Bearer wrong' } })).statusCode).toBe(401);
    expect((await server.inject({ url: '/collections', headers: { authorization: 'Bearer secret' } })).statusCode).toBe(200);
    // A key doesn't let other sites in.
    expect((await server.inject({ url: '/collections', headers: { authorization: 'Bearer secret', origin: 'https://evil.example' } })).statusCode).toBe(403);
  });

  it('without a key, needs none and ignores any that is sent', async () => {
    server = await buildServer({ embedder, dataDir, apiKey: null });
    expect((await server.inject('/collections')).statusCode).toBe(200);
    expect((await server.inject({ url: '/collections', headers: { authorization: 'Bearer unused' } })).statusCode).toBe(200);
  });
});

describe('read-only key', () => {
  let server: Awaited<ReturnType<typeof buildServer>> | undefined;
  afterEach(() => server?.close());
  const start = async () => (server = await buildServer({ embedder, dataDir, apiKey: 'main-key-1', readApiKey: 'reader-key-2' }));
  const ask = async (method: 'GET' | 'HEAD' | 'PUT' | 'POST' | 'DELETE', url: string, key?: string) => {
    const { statusCode, body } = await server!.inject({ method, url, ...(key && { headers: { authorization: `Bearer ${key}` } }) });
    return { status: statusCode, code: body.startsWith('{') ? (JSON.parse(body) as { code?: string }).code : undefined, body };
  };

  it.each([
    ['GET', '/collections'],
    ['HEAD', '/collections'],
    ['GET', '/collections/none'],
    ['POST', '/collections/none/documents/list'],
    ['GET', '/collections/none/documents/x'],
    ['POST', '/collections/none/similar'],
    ['GET', '/collections/none/map'],
    ['POST', '/collections/none/search'],
    ['POST', '/collections/none/check'],
    ['GET', '/collections/none/export'],
  ] as const)('can use %s %s', async (method, url) => {
    await start();
    // Past the key, there is no such collection, or the request is empty.
    const { status } = await ask(method, url, 'reader-key-2');
    expect([200, 400, 404]).toContain(status);
    expect(await ask(method, url, 'reader-key-2')).toEqual(await ask(method, url, 'main-key-1'));
    if (method !== 'HEAD') expect(await ask(method, url)).toMatchObject({ status: 401, code: 'invalid_api_key' });
  });

  it.each([
    ['PUT', '/collections/none'],
    ['DELETE', '/collections/none'],
    ['PUT', '/collections/none/documents'],
    ['DELETE', '/collections/none/documents/x'],
    ['POST', '/collections/none/import'],
  ] as const)("can't use %s %s", async (method, url) => {
    await start();
    expect(await ask(method, url, 'reader-key-2')).toMatchObject({ status: 403, code: 'read_only_key' });
    expect((await ask(method, url, 'reader-key-2')).body).not.toMatch(/main-key-1|reader-key-2/);
    expect((await ask(method, url, 'main-key-1')).code).not.toBe('read_only_key');
    expect((await ask(method, url)).status).toBe(401);
  });

  it('says what each key allows, and answers as usual for an address that does not exist', async () => {
    await start();
    expect((await ask('GET', '/access', 'reader-key-2')).body).toBe('{"access":"read_only"}');
    expect((await ask('GET', '/access', 'main-key-1')).body).toBe('{"access":"read_write"}');
    expect((await ask('GET', '/access', 'other')).status).toBe(401);
    expect(await ask('GET', '/nothing-here', 'reader-key-2')).toMatchObject({ status: 404, code: 'not_found' });
    for (const url of ['/', '/health']) expect((await ask('GET', url)).status).toBe(200);
  });

  it('does not work around the check for other sites', async () => {
    await start();
    expect((await server!.inject({ url: '/collections', headers: { authorization: 'Bearer reader-key-2', origin: 'https://evil.example' } })).json()).toMatchObject({ code: 'forbidden' });
  });

  it('without any key, everything is allowed', async () => {
    server = await buildServer({ embedder, dataDir, apiKey: null, readApiKey: null });
    expect((await ask('GET', '/access')).body).toBe('{"access":"read_write"}');
  });

  it('is refused if it protects nothing', async () => {
    expect(loadConfig({ API_KEY: 'a', READ_API_KEY: 'b' })).toMatchObject({ apiKey: 'a', readApiKey: 'b' });
    expect(loadConfig({ API_KEY: 'a', READ_API_KEY: '' }).readApiKey).toBeNull();
    expect(() => loadConfig({ READ_API_KEY: 'hush' })).toThrow(/^READ_API_KEY needs API_KEY(?!.*hush)/);
    expect(() => loadConfig({ API_KEY: 'hush', READ_API_KEY: 'hush' })).toThrow(/^READ_API_KEY must be different(?!.*hush)/);
  });
});
