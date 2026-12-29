import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { checkAppKeys, parseAppKeys, readAppKeys } from '../src/app-keys.js';
import { loadConfig } from '../src/config.js';
import { dataDir, FakeEmbedder } from './fake.js';
import { buildServer, type Options } from '../src/server.js';

const start = (options: Options) => buildServer({ embedder: new FakeEmbedder(), dataDir: dataDir(), ...options });
/** Something that stores a little, and so creates the collection. */
const STORE = { method: 'PUT', path: '/documents', body: { documents: [{ id: 'a', text: 'Hello' }] } } as const;

// From here on, this file is the same in local-graph and local-search.

const APPS = `
# Three apps, one of which reads from both the others.
recipes    recipes-key    recipes:write shared:read
work       work-key       work-*:write
assistant  assistant-key  recipes:read work-notes:read
`;
type Method = 'GET' | 'HEAD' | 'PUT' | 'POST' | 'DELETE';

let server: Awaited<ReturnType<typeof buildServer>> | undefined;
afterEach(async () => {
  await server?.close();
  server = undefined;
  vi.restoreAllMocks();
});
async function open(options: Options = {}): Promise<void> {
  vi.spyOn(console, 'log').mockImplementation(() => {});
  server = await start({ apiKey: 'main-key', readApiKey: 'reader-key', allowedHosts: [], appKeys: parseAppKeys('APP_KEYS', APPS), ...options });
}
async function ask(key: string | null, method: Method, url: string, body?: unknown) {
  const response = await server!.inject({ method, url, headers: { ...(key && { authorization: `Bearer ${key}` }), ...(body !== undefined && { 'content-type': 'application/json' }) }, ...(body !== undefined && { payload: JSON.stringify(body) }) });
  const isJson = String(response.headers['content-type']).startsWith('application/json') && response.body !== '';
  return { status: response.statusCode, body: isJson ? response.json() : response.body };
}
const store = (key: string, name: string) => ask(key, STORE.method, `/collections/${name}${STORE.path}`, STORE.body);
const names = async (key: string) => (await ask(key, 'GET', '/collections')).body.collections.map((each: { name: string }) => each.name);

// Taken from the code, so that a new address is tested here without anyone adding it.
const source = readFileSync(new URL('../src/server.ts', import.meta.url), 'utf8');
const routes = [...source.matchAll(/\b(?:server|scope)\.(get|put|post|delete)\b[^(\n]*\('([^']+)'(, READS|, APPS_READ)?/g)].map(([, method, url, marked]) => ({ method: method!.toUpperCase() as Method, url: url!, reads: marked !== undefined }));
const inCollections = routes.filter(({ url }) => url.startsWith('/collections/:name'));
const at = (url: string, name: string) => url.replace(':name', name).replace(/:\w+|\*/g, 'x');

describe('every address', () => {
  it('is known here', () => {
    expect(inCollections.length).toBeGreaterThan(12);
    expect(routes.filter(each => !inCollections.includes(each)).map(({ url }) => url).sort()).toEqual(['/', '/access', '/collections', '/health']);
  });

  it.each(inCollections)('$method $url is refused for other collections, the same whether or not they exist', async ({ method, url }) => {
    await open();
    await store('main-key', 'private');
    const existing = await ask('recipes-key', method, at(url, 'private'));
    expect(existing).toMatchObject({ status: 403, body: { code: 'collection_not_allowed' } });
    expect(await ask('recipes-key', method, at(url, 'missing'))).toEqual(existing);
    if (method === 'GET') expect((await ask('recipes-key', 'HEAD', at(url, 'private'))).status).toBe(403);
    expect((await ask('wrong-key', method, at(url, 'recipes'))).status).toBe(401);
    expect(await names('main-key')).toEqual(['private']);
  });

  it.each(inCollections)('$method $url follows read and write', async ({ method, url, reads }) => {
    await open();
    await store('main-key', 'recipes');
    const reader = await ask('assistant-key', method, at(url, 'recipes'));
    if (reads) expect([401, 403]).not.toContain(reader.status);
    else expect(reader).toMatchObject({ status: 403, body: { code: 'read_only_key' } });
    expect([401, 403]).not.toContain((await ask('recipes-key', method, at(url, 'recipes'))).status);
  });
});

describe("apps' keys", () => {
  it('list only what they can read, and say what they allow', async () => {
    await open();
    for (const name of ['recipes', 'shared', 'work-notes', 'work-plans', 'private']) await store('main-key', name);
    expect(await names('recipes-key')).toEqual(['recipes', 'shared']);
    expect(await names('work-key')).toEqual(['work-notes', 'work-plans']);
    expect(await names('assistant-key')).toEqual(['recipes', 'work-notes']);
    for (const key of ['main-key', 'reader-key']) expect(await names(key)).toHaveLength(5);
    expect((await ask('recipes-key', 'GET', '/access')).body).toEqual({ access: 'read_write', collections: [{ name: 'recipes', access: 'read_write' }, { name: 'shared', access: 'read_only' }] });
    expect((await ask('assistant-key', 'GET', '/access')).body.access).toBe('read_only');
    expect((await ask('main-key', 'GET', '/access')).body).toEqual({ access: 'read_write' });
    expect((await ask('reader-key', 'GET', '/access')).body).toEqual({ access: 'read_only' });
  });

  it('can create and delete a collection that they can change, and no other', async () => {
    await open();
    expect((await store('work-key', 'work-new')).status).toBeLessThan(300);
    expect((await ask('work-key', 'DELETE', '/collections/work-new')).status).toBe(204);
    for (const name of ['work', 'Work-new', 'my-work-new', 'recipes']) expect((await store('work-key', name)).body.code).toBe('collection_not_allowed');
    expect(await names('main-key')).toEqual([]);
  });

  it('are not fooled by how an address is written', async () => {
    await open();
    await store('main-key', 'private');
    for (const url of ['/collections/%70rivate', '/collections/recipes/../private', '/collections/recipes%2F..%2Fprivate', '/collections/private?name=recipes']) {
      expect([403, 404]).toContain((await ask('recipes-key', 'GET', url)).status);
    }
    expect((await ask('recipes-key', 'GET', '/collections/%72ecipes')).body.code).toBe('unknown_collection');
    // The start matches, but it isn't a name that a collection can have.
    expect((await store('work-key', 'work-%2F..%2Fprivate')).status).toBe(400);
  });

  it('leave the page and /health open, and answer as usual for an address that does not exist', async () => {
    await open();
    for (const url of ['/', '/health']) for (const key of [null, 'recipes-key', 'wrong']) expect((await ask(key, 'GET', url)).status).toBe(200);
    expect((await ask('recipes-key', 'GET', '/nothing-here')).body.code).toBe('not_found');
    expect((await ask(null, 'GET', '/nothing-here')).status).toBe(401);
  });

  it('close the service even if there is no other key', async () => {
    await open({ apiKey: null, readApiKey: null });
    for (const key of [null, 'wrong']) for (const url of ['/collections', '/access', '/collections/recipes']) expect((await ask(key, 'GET', url)).body.code).toBe('invalid_api_key');
    expect((await store('recipes-key', 'recipes')).status).toBeLessThan(300);
  });

  it('are never in an answer or the log, which names the app', async () => {
    await open();
    const answers = [await ask('recipes-key', 'GET', '/collections/private'), await ask('assistant-key', 'DELETE', '/collections/recipes'), await ask('recipes-key', 'GET', '/access'), await ask(null, 'GET', '/')];
    expect(JSON.stringify(answers)).not.toMatch(/(recipes|work|assistant|main|reader)-key/);
    const log = vi.mocked(console.log).mock.calls.flat().join('\n');
    expect(log).toContain(' for recipes');
    expect(log).not.toMatch(/-key|private/);
  });
});

describe('the settings', () => {
  it('are read line by line, and an app can have two keys', () => {
    expect(parseAppKeys('APP_KEYS', '\r\n a  k1  x:read  y-*:write \r\n\n# note\na k2 *:read')).toEqual([
      { app: 'a', key: 'k1', grants: [{ collection: 'x', access: 'read_only' }, { collection: 'y-*', access: 'read_write' }] },
      { app: 'a', key: 'k2', grants: [{ collection: '*', access: 'read_only' }] },
    ]);
    for (const none of [undefined, '']) expect(parseAppKeys('APP_KEYS', none)).toEqual([]);
  });

  it.each([
    ['a', 'the key is missing'],
    ['a x:read y:read', 'the key is missing'],
    ['a hush', 'at least one collection'],
    ['a hush x', ':read or :write'],
    ['a hush x:admin', ':read or :write'],
    ['a hush *x:read', ':read or :write'],
    ['a hush x*y:read', ':read or :write'],
    ['a hush x:read,y:read', ':read or :write'],
    ['a/b hush x:read', "the app's name"],
    ['a hushé x:read', 'English letters'],
    ['\n', 'has no apps'],
    ['# a hush x:read', 'has no apps'],
  ])('refuse %j, without repeating the key', (value, reason) => {
    expect(() => parseAppKeys('APP_KEYS', value)).toThrow(reason);
    expect(() => parseAppKeys('APP_KEYS', value)).not.toThrow(/hush/);
  });

  it('refuse a key that is used twice', () => {
    const appKeys = parseAppKeys('APP_KEYS', 'a hush x:read');
    for (const other of ['apiKey', 'readApiKey', 'sharedApiKey', 'sharedReadApiKey']) expect(() => checkAppKeys({ apiKey: null, readApiKey: null, appKeys, [other]: 'hush' })).toThrow(/^The key of a in APP_KEYS must be different(?!.*hush)/);
    expect(() => loadConfig({ APP_KEYS: 'a hush x:read\nb hush y:read' })).toThrow(/must be different/);
    expect(() => loadConfig({ API_KEY: 'hush', APP_KEYS: 'a hush x:read' })).toThrow(/must be different/);
    expect(loadConfig({ API_KEY: 'main', APP_KEYS: 'a hush x:read' }).appKeys).toHaveLength(1);
  });

  it("add the kit's shared list to its own, but not if that is empty", () => {
    const apps = (APP_KEYS: string, SHARED_APP_KEYS: string) => readAppKeys({ APP_KEYS, SHARED_APP_KEYS }).map(({ app }) => app);
    expect(apps('a k1 x:read', 'b k2 x:read')).toEqual(['a', 'b']);
    expect(apps('b k2 x:read', 'b k2 x:read')).toEqual(['b']);
    expect(apps('', 'b k2 x:read')).toEqual([]);
    expect(apps('a k1 x:read', '')).toEqual(['a']);
  });
});
