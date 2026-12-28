import { describe, expect, it, vi } from 'vitest';
import { dataDir, FakeEmbedder, NOTES, startService, type Service } from './fake.js';

const ids = (body: { results?: { id: string }[]; matches?: { id: string }[] }) => (body.results ?? body.matches)!.map(result => result.id);

describe('documents and search', () => {
  it('finds the closest documents first', async () => {
    const { call } = await startService();
    expect(await call('PUT', '/collections/notes/documents', { documents: NOTES, wait: true })).toMatchObject({ status: 200, body: { documents: 3, queued: 3, searchable: true } });
    const { status, body } = await call('POST', '/collections/notes/search', { query: 'recycling and bins evening', limit: 2 });
    expect(status).toBe(200);
    expect(body).toMatchObject({ complete: false, stopped_by: 'limit' });
    expect(body.results).toHaveLength(2);
    expect(body.results[0]).toMatchObject({ id: 'bins', chunk: NOTES[1]!.text, labels: NOTES[1]!.labels });
    expect(body.results[0].score).toBeGreaterThan(body.results[1].score);
  });

  it('answers before embedding, and says so', async () => {
    const service = await startService({ waitMs: 50 });
    let open!: () => void;
    await service.call('PUT', '/collections/notes', {});
    await service.call('POST', '/collections/notes/search', { query: 'warm up' });
    service.embedder.gate = new Promise(resolve => (open = resolve));
    expect(await service.call('PUT', '/collections/notes/documents', { documents: NOTES })).toMatchObject({ status: 202, body: { searchable: false } });
    expect(await service.call('PUT', '/collections/notes/documents', { documents: [NOTES[0]], wait: true })).toMatchObject({ status: 202, body: { searchable: false, queued: 0 } });
    expect((await service.call('GET', '/collections/notes')).body).toMatchObject({ documents: 3, waiting: 3, chunks: 0 });
    const search = service.call('POST', '/collections/notes/search', { query: 'key' });
    open();
    expect((await search).status).toBe(200);
    await service.settle();
    expect((await service.call('GET', '/collections/notes')).body).toMatchObject({ waiting: 0, chunks: 3 });
  });

  it('filters by labels and ids', async () => {
    const { call } = await startService();
    await call('PUT', '/collections/notes/documents', { documents: NOTES, wait: true });
    const search = async (scope: object) => ids((await call('POST', '/collections/notes/search', { query: 'the', ...scope })).body).sort();
    expect(await search({ filter: { area: 'home' } })).toEqual(['bins', 'key']);
    expect(await search({ filter: { tags: 'weekly' } })).toEqual(['bins']);
    expect(await search({ filter: { tags: ['weekly', 'nothing'], area: 'home' } })).toEqual(['bins']);
    expect(await search({ filter: { year: 2026 } })).toEqual(['boiler']);
    expect(await search({ filter: { year: '2026' } })).toEqual([]);
    expect(await search({ filter: { constructor: 'x' } })).toEqual([]);
    expect(await search({ ids: ['key', 'boiler', 'missing'], filter: { area: 'home' } })).toEqual(['key']);
    expect(await search({ ids: [] })).toEqual([]);
  });

  it('says when the limit left documents out', async () => {
    const { call } = await startService();
    const documents = Array.from({ length: 251 }, (_, i) => ({ id: `n${i}`, text: `note ${i}`, labels: { odd: i % 2 === 1 } }));
    await call('PUT', '/collections/notes/documents', { documents, wait: true });
    for (const [path, text, list] of [['search', 'query', 'results'], ['check', 'text', 'matches']] as const) {
      const ask = async (extra: object) => {
        const { body } = await call('POST', `/collections/notes/${path}`, { [text]: 'note 7', ...extra });
        return [body[list].length, body.complete, body.stopped_by];
      };
      expect(await ask({})).toEqual([5, false, 'limit']);
      expect(await ask({ limit: 250 })).toEqual([250, false, 'limit']);
      expect(await ask({ limit: 251 })).toEqual([251, true, undefined]);
      expect(await ask({ limit: 1000 })).toEqual([251, true, undefined]);
      expect(await ask({ limit: 125, filter: { odd: true } })).toEqual([125, true, undefined]);
      expect(await ask({ limit: 124, filter: { odd: true } })).toEqual([124, false, 'limit']);
    }
  });

  it('returns each document once, with its best chunk', async () => {
    const { call } = await startService();
    const text = `${'Filler words here. '.repeat(30)}\n\nThe zebra crossed. ${'More padding text. '.repeat(30)}`;
    await call('PUT', '/collections/notes', { chunk_size: 200, chunk_overlap: 0 });
    await call('PUT', '/collections/notes/documents', { documents: [{ id: 'long', text }], wait: true });
    const { body } = await call('POST', '/collections/notes/search', { query: 'zebra crossed' });
    expect(body.results).toHaveLength(1);
    expect(body.results[0].chunk).toContain('zebra');
  });

  it('does not embed unchanged text again, and applies labels at once', async () => {
    const { call, embedder } = await startService();
    await call('PUT', '/collections/notes/documents', { documents: NOTES, wait: true });
    embedder.texts = [];
    const relabelled = NOTES.map(note => ({ ...note, labels: { area: 'new' } }));
    expect(await call('PUT', '/collections/notes/documents', { documents: relabelled })).toMatchObject({ status: 200, body: { queued: 0, searchable: true } });
    expect(embedder.texts).toEqual([]);
    expect(ids((await call('POST', '/collections/notes/search', { query: 'the', filter: { area: 'new' } })).body)).toHaveLength(3);
  });

  it('keeps finding the old text until all of the new text is ready', async () => {
    const service = await startService();
    const { call, embedder } = service;
    await call('PUT', '/collections/notes', { chunk_size: 200, chunk_overlap: 0 });
    const version = (word: string) => Array.from({ length: 40 }, (_, i) => `${word} line ${i}.`).join(' ');
    await call('PUT', '/collections/notes/documents', { documents: [{ id: 'doc', text: version('apple') }], wait: true });

    let open!: () => void;
    const real = embedder.embed.bind(embedder);
    let started = 0;
    embedder.embed = async (text, task) => {
      // Hold the second new chunk, so that the first is done and the rest are not.
      if (text.includes('banana') && ++started === 2) await new Promise<void>(resolve => (open = resolve));
      return real(text, task);
    };
    await call('PUT', '/collections/notes/documents', { documents: [{ id: 'doc', text: version('banana') }] });
    await vi.waitFor(() => expect(started).toBe(2));
    const during = (await call('POST', '/collections/notes/search', { query: 'apple' })).body;
    expect(during.complete).toBe(false);
    expect(during.results[0].chunk).toContain('apple');
    open();
    await service.settle();
    const after = (await call('POST', '/collections/notes/search', { query: 'apple' })).body;
    expect(after.complete).toBe(true);
    expect(after.results[0].chunk).toContain('banana');
    expect(after.results[0].chunk).not.toContain('apple');
  });

  it('uses the latest text when a document changes while it is being embedded', async () => {
    const service = await startService();
    let open!: () => void;
    await service.call('PUT', '/collections/notes', {});
    await service.call('POST', '/collections/notes/search', { query: 'warm up' });
    service.embedder.gate = new Promise(resolve => (open = resolve));
    await service.call('PUT', '/collections/notes/documents', { documents: [{ id: 'a', text: 'first version' }] });
    await vi.waitFor(() => expect(service.embedder.texts).toContain('first version'));
    await service.call('PUT', '/collections/notes/documents', { documents: [{ id: 'a', text: 'second version' }] });
    open();
    await service.settle();
    expect((await service.call('POST', '/collections/notes/search', { query: 'version' })).body.results[0].chunk).toBe('second version');
  });

  it('removes documents and collections', async () => {
    const { call } = await startService();
    await call('PUT', '/collections/notes/documents', { documents: [...NOTES, { id: 'folder/a b.md', text: 'odd id' }], wait: true });
    expect((await call('DELETE', '/collections/notes/documents/folder/a%20b.md')).status).toBe(204);
    expect((await call('DELETE', '/collections/notes/documents/key')).status).toBe(204);
    expect((await call('DELETE', '/collections/notes/documents/key')).status).toBe(404);
    expect(ids((await call('POST', '/collections/notes/search', { query: 'the' })).body).sort()).toEqual(['bins', 'boiler']);
    expect((await call('GET', '/collections')).body.collections).toMatchObject([{ name: 'notes', documents: 2 }]);
    expect((await call('DELETE', '/collections/notes')).status).toBe(204);
    expect((await call('POST', '/collections/notes/search', { query: 'the' })).status).toBe(404);
  });

  it('splits again when chunk settings change', async () => {
    const service = await startService();
    const text = 'Some words to fill the space. '.repeat(40);
    await service.call('PUT', '/collections/notes/documents', { documents: [{ id: 'a', text }], wait: true });
    const before = (await service.call('GET', '/collections/notes')).body.chunks;
    expect((await service.call('PUT', '/collections/notes', { chunk_size: 300 })).body).toMatchObject({ chunk_size: 300, chunk_overlap: 150, waiting: 1 });
    await service.settle();
    expect((await service.call('GET', '/collections/notes')).body.chunks).toBeGreaterThan(before);
  });
});

describe('when local-embed misbehaves', () => {
  it('keeps documents until it is back, and refuses searches with 503', async () => {
    const embedder = new FakeEmbedder();
    embedder.up = false;
    const service = await startService({ embedder });
    expect((await service.call('PUT', '/collections/notes/documents', { documents: NOTES })).status).toBe(202);
    expect((await service.call('POST', '/collections/notes/search', { query: 'key' })).status).toBe(503);
    expect((await service.call('POST', '/collections/notes/check', { text: 'key' })).status).toBe(503);
    expect((await service.call('GET', '/health')).body).toMatchObject({ status: 'ok', model_ready: false, waiting: 3 });
    embedder.up = true;
    await service.settle();
    expect((await service.call('POST', '/collections/notes/search', { query: 'key' })).body.results).toHaveLength(3);
  });

  it('waits while the model is downloading', async () => {
    const embedder = new FakeEmbedder();
    embedder.ready = false;
    const service = await startService({ embedder });
    await service.call('PUT', '/collections/notes/documents', { documents: NOTES });
    expect((await service.call('POST', '/collections/notes/search', { query: 'key' })).status).toBe(503);
    expect(embedder.texts).toEqual([]);
  });

  it('splits a chunk that has too many tokens', async () => {
    const embedder = new FakeEmbedder();
    embedder.maxLength = 150;
    const { call } = await startService({ embedder });
    const text = 'Word after word after word. '.repeat(30).trim();
    expect((await call('PUT', '/collections/notes/documents', { documents: [{ id: 'a', text }], wait: true })).status).toBe(200);
    expect((await call('GET', '/collections/notes')).body.chunks).toBeGreaterThan(5);
  });

  it('sets aside a document that keeps failing, and carries on with the rest', { timeout: 15_000 }, async () => {
    const service = await startService();
    service.embedder.poison = 'flowerpot';
    await service.call('PUT', '/collections/notes/documents', { documents: NOTES });
    await service.settle();
    expect((await service.call('GET', '/collections/notes')).body).toMatchObject({ failed: 1, failed_ids: ['key'], chunks: 2 });
    expect((await service.call('POST', '/collections/notes/search', { query: 'the' })).body).toMatchObject({ complete: false, stopped_by: 'failed' });
    // Asking for more would help first.
    expect((await service.call('POST', '/collections/notes/search', { query: 'the', limit: 1 })).body).toMatchObject({ complete: false, stopped_by: 'limit' });
    service.embedder.poison = null;
    expect((await service.call('PUT', '/collections/notes/documents', { documents: [NOTES[0]], wait: true })).status).toBe(200);
    expect((await service.call('GET', '/collections/notes')).body).toMatchObject({ failed: 0, chunks: 3 });
  });
});

describe('changed embeddings', () => {
  it('are noticed after an update, and everything is embedded again', async () => {
    const service = await startService();
    const { call, embedder } = service;
    await call('PUT', '/collections/notes/documents', { documents: NOTES, wait: true });
    let open!: () => void;
    const real = embedder.embed.bind(embedder);
    embedder.embed = async (text, task) => {
      if (NOTES.some(note => note.text === text)) await new Promise<void>(resolve => (open = resolve));
      return real(text, task);
    };
    embedder.version = '2.0.0';
    embedder.flavour = 'b';
    // Old embeddings mean nothing now, so they must not be used.
    expect((await call('POST', '/collections/notes/search', { query: 'spare key' })).body).toEqual({ complete: false, stopped_by: 'waiting', results: [] });
    await vi.waitFor(() => expect(open).toBeDefined());
    embedder.embed = real;
    open();
    await service.settle();
    const { body } = await call('POST', '/collections/notes/search', { query: 'spare key' });
    expect(body).toMatchObject({ complete: true, results: [{ id: 'key' }, {}, {}] });
    expect(body.results[0].score).toBeGreaterThan(0.3);
  });

  it('are noticed when local-embed is updated part-way through a document', async () => {
    const service = await startService();
    const { call, embedder } = service;
    await call('PUT', '/collections/notes', {});
    await call('POST', '/collections/notes/search', { query: 'warm up' });
    let open!: () => void;
    embedder.gate = new Promise(resolve => (open = resolve));
    await call('PUT', '/collections/notes/documents', { documents: [NOTES[0]] });
    await vi.waitFor(() => expect(embedder.texts).toContain(NOTES[0]!.text));
    embedder.version = '2.0.0'; // The embedding already on its way is of the old kind.
    embedder.flavour = 'b';
    open();
    await service.settle();
    const { body } = await call('POST', '/collections/notes/search', { query: NOTES[0]!.text });
    expect(body.results[0].score).toBeGreaterThan(0.99);
  });

  it('are not assumed when only the version changes', async () => {
    const { call, embedder } = await startService();
    await call('PUT', '/collections/notes/documents', { documents: NOTES, wait: true });
    embedder.texts = [];
    embedder.version = '2.0.0';
    expect((await call('POST', '/collections/notes/search', { query: 'key' })).body).toMatchObject({ complete: true });
    expect(embedder.texts.filter(text => NOTES.some(note => note.text === text))).toEqual([]);
  });

  it('are noticed at startup, even with the same version', async () => {
    const dir = dataDir();
    const first = await startService({ dir });
    await first.call('PUT', '/collections/notes/documents', { documents: NOTES, wait: true });
    await first.server.close();
    const embedder = new FakeEmbedder();
    embedder.flavour = 'b';
    const second = await startService({ dir, embedder });
    await second.call('POST', '/collections/notes/search', { query: 'key' });
    await second.settle();
    expect(embedder.texts).toEqual(expect.arrayContaining(NOTES.map(note => note.text)));
  });
});

describe('restarting', () => {
  it('keeps documents, and carries on part-way through a long one', async () => {
    const dir = dataDir();
    const first = await startService({ dir });
    await first.call('PUT', '/collections/notes', { chunk_size: 200, chunk_overlap: 0 });
    await first.call('PUT', '/collections/notes/documents', { documents: NOTES, wait: true });
    const real = first.embedder.embed.bind(first.embedder);
    let done = 0;
    let open!: () => void;
    first.embedder.embed = async (text, task) => {
      if (text.includes('step') && ++done === 4) await new Promise<void>(resolve => (open = resolve));
      return real(text, task);
    };
    const text = Array.from({ length: 80 }, (_, i) => `This is step ${i}.`).join(' ');
    await first.call('PUT', '/collections/notes/documents', { documents: [{ id: 'long', text }] });
    await vi.waitFor(() => expect(done).toBe(4));
    const closing = first.server.close();
    await new Promise(resolve => setTimeout(resolve, 100)); // Let the shutdown begin.
    open();
    await closing;

    const second = await startService({ dir });
    await second.settle();
    const { chunks } = (await second.call('GET', '/collections/notes')).body;
    expect(chunks).toBeGreaterThan(8);
    expect(second.embedder.texts.filter(t => t.includes('step'))).toHaveLength(chunks - 3 - 4);
    expect((await second.call('POST', '/collections/notes/search', { query: 'spare key' })).body.results[0].id).toBe('key');
  });
});

describe('check', () => {
  it('puts identical text first, then near matches, and only suggests', async () => {
    const { call } = await startService();
    await call('PUT', '/collections/notes/documents', { documents: NOTES, wait: true });
    const same = (await call('POST', '/collections/notes/check', { text: '  the SPARE key is under the blue flowerpot\nby the back door. ' })).body;
    expect(same.matches[0]).toMatchObject({ id: 'key', exact: true, score: 1, shared_words: 1 });
    expect(same.matches.map((match: { id: string }) => match.id).sort()).toEqual(['bins', 'boiler', 'key']);
    const near = (await call('POST', '/collections/notes/check', { text: 'Bins go out on Tuesday', limit: 1 })).body.matches;
    expect(near).toMatchObject([{ id: 'bins', exact: false, shared_words: 1 }]);
  });

  it('finds identical text that is still waiting', async () => {
    const service = await startService();
    await service.call('PUT', '/collections/notes', {});
    service.embedder.poison = 'flowerpot by';
    await service.call('PUT', '/collections/notes/documents', { documents: [NOTES[0]] });
    service.embedder.poison = null;
    const { body } = await service.call('POST', '/collections/notes/check', { text: NOTES[0]!.text });
    expect(body.matches).toMatchObject([{ id: 'key', exact: true }]);
    const other = await service.call('POST', '/collections/notes/check', { text: NOTES[0]!.text, filter: { area: 'heating' } });
    expect(other.body.matches).toEqual([]);
  });

  it('orders by meaning and shared words, by as much as the request or the service says', async () => {
    const documents = [
      { id: 'meaning', text: 'alpha alpha alpha beta' }, // Closer, but shares fewer of its words.
      { id: 'words', text: 'alpha gamma delta omega omega' },
    ];
    const text = 'alpha alpha alpha gamma delta';
    const first = async (service: Service, extra: object) => {
      const { body } = await service.call('POST', '/collections/notes/check', { text, ...extra });
      return body.matches;
    };
    const plain = await startService();
    await plain.call('PUT', '/collections/notes/documents', { documents, wait: true });
    const off = await first(plain, { shared_words_weight: 0 });
    const on = await first(plain, { shared_words_weight: 1 });
    expect(off.map((m: any) => m.id)).toEqual(['meaning', 'words']);
    expect(on.map((m: any) => m.id)).toEqual(['words', 'meaning']);
    expect([...on].reverse()).toEqual(off); // The numbers are the same, whatever the order.
    expect(await first(plain, {})).toEqual(off); // 0.15 is not enough here.

    const configured = await startService({ config: { sharedWordsWeight: 1 } });
    await configured.call('PUT', '/collections/notes/documents', { documents, wait: true });
    expect(await first(configured, {})).toEqual(on);
    expect(await first(configured, { shared_words_weight: 0 })).toEqual(off); // The request wins.
  });

  it('refuses text longer than a chunk', async () => {
    const { call } = await startService();
    await call('PUT', '/collections/notes', { chunk_size: 200, chunk_overlap: 0 });
    expect((await call('POST', '/collections/notes/check', { text: 'x '.repeat(150) })).status).toBe(400);
  });
});

describe('refusals', () => {
  it.each([
    ['PUT', '/collections/notes/documents', { documents: [] }],
    ['PUT', '/collections/notes/documents', { documents: [{ id: 'a' }] }],
    ['PUT', '/collections/notes/documents', { documents: [{ id: 'a', text: ' ' }] }],
    ['PUT', '/collections/notes/documents', { documents: [{ id: '', text: 'x' }] }],
    ['PUT', '/collections/notes/documents', { documents: [{ id: 'a', text: 'x', lables: {} }] }],
    ['PUT', '/collections/notes/documents', { documents: [{ id: 'a', text: 'x', labels: { a: { b: 1 } } }] }],
    ['PUT', '/collections/notes/documents', { documents: [{ id: 'a', text: 'x' }, { id: 'a', text: 'y' }] }],
    ['PUT', '/collections/-bad/documents', { documents: [{ id: 'a', text: 'x' }] }],
    ['PUT', '/collections/notes', { chunk_size: 100 }],
    ['PUT', '/collections/notes', { chunk_size: 200, chunk_overlap: 101 }],
    ['POST', '/collections/notes/search', { query: '' }],
    ['POST', '/collections/notes/search', { query: 'x', limit: 0 }],
    ['POST', '/collections/notes/search', { query: 'x', limit: 1001 }],
    ['POST', '/collections/notes/check', { text: 'x', limit: 1001 }],
    ['POST', '/collections/notes/search', { query: 'x', filters: {} }],
    ['POST', '/collections/notes/search', { query: 'x', shared_words_weight: 0.5 }],
    ['POST', '/collections/notes/check', { text: 'x', shared_words_weight: 1.1 }],
    ['POST', '/collections/notes/check', { text: 'x', shared_words_weight: '0.5' }],
    ['POST', '/collections/notes/check', { text: 'x', shared_words_weight: null }],
  ] as const)('%s %s %j', async (method, url, body) => {
    const { call } = await startService();
    const response = await call(method, url, body);
    expect(response.status).toBe(400);
    expect(response.body.error).toEqual(expect.any(String));
    expect((await call('GET', '/collections')).body.collections).toEqual([]);
  });

  it('serves a page that can only talk to this service', async () => {
    const { server } = await startService();
    const response = await server.inject({ url: '/', headers: { host: 'localhost' } });
    expect(response.headers['content-type']).toContain('text/html');
    expect(response.headers['content-security-policy']).toContain("connect-src 'self'");
    expect(response.body).toContain('<h1>Local Search Service</h1>');
    expect(response.body).not.toContain('innerHTML');
  });

  it('refuses other sites, and never logs text', async () => {
    const service = await startService();
    const response = await service.server.inject({ url: '/collections', headers: { host: 'localhost', origin: 'https://evil.example' } });
    expect(response.statusCode).toBe(403);
    service.embedder.poison = 'secret';
    await service.call('PUT', '/collections/notes/documents', { documents: [{ id: 'secret-id', text: 'secret text' }] });
    await service.call('POST', '/collections/notes/search', { query: 'secret question' });
    await vi.waitFor(() => expect(console.error).toHaveBeenCalled());
    const logged = JSON.stringify([...vi.mocked(console.log).mock.calls, ...vi.mocked(console.error).mock.calls]);
    expect(logged).toContain('failed');
    expect(logged).not.toContain('secret');
  });
});

describe('problems', () => {
  it('have a message and a fixed code', async () => {
    const { call, embedder } = await startService();
    await call('PUT', '/collections/notes/documents', { documents: NOTES, wait: true });
    const file = (await call('GET', '/collections/notes/export')).text;
    const cases = [
      ['GET', '/nowhere', undefined, 404, 'not_found'],
      ['GET', '/collections/none', undefined, 404, 'unknown_collection'],
      ['DELETE', '/collections/notes/documents/none', undefined, 404, 'unknown_document'],
      ['POST', '/collections/notes/search', {}, 400, 'invalid_request'],
      ['POST', '/collections/notes/import', file, 409, 'collection_exists'],
    ] as const;
    for (const [method, url, body, status, code] of cases) expect(await call(method, url, body)).toMatchObject({ status, body: { error: expect.any(String), code } });
    embedder.up = false;
    expect(await call('POST', '/collections/notes/search', { query: 'key' })).toMatchObject({ status: 503, body: { code: 'embed_unavailable' } });
    embedder.up = true;
    embedder.ready = false;
    expect(await call('POST', '/collections/notes/search', { query: 'key' })).toMatchObject({ status: 503, body: { code: 'model_not_downloaded' } });
  });

  it('do not include a delete that says it is JSON', async () => {
    const { call, server } = await startService();
    await call('PUT', '/collections/notes/documents', { documents: NOTES, wait: true });
    const headers = { host: 'localhost', 'content-type': 'application/json' };
    for (const url of ['/collections/notes/documents/key', '/collections/notes']) expect((await server.inject({ method: 'DELETE', url, headers })).statusCode).toBe(204);
    const empty = await server.inject({ method: 'POST', url: '/collections/notes/search', headers });
    expect([empty.statusCode, empty.json().code]).toEqual([400, 'invalid_request']);
  });
});
