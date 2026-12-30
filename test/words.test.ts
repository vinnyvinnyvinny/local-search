import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';
import { FakeEmbedder, dataDir, startService, type Service } from './fake.js';

const DOCS = [
  { id: 'part', text: 'The boiler needs part 87-AX2 from the shop.', labels: { area: 'heating' } },
  { id: 'other', text: 'AX2 is a road, and 87 is the bus that takes it.', labels: { area: 'travel' } },
  { id: 'zoe', text: 'Zoë Smith likes the garden.', labels: { area: 'people' } },
  { id: 'samuel', text: 'Samuel Jones likes the kitchen.', labels: { area: 'people' } },
];

/** Meaning says nothing here, so that only words can decide. */
class Meaningless extends FakeEmbedder {
  override async embed(text: string, task: 'search_query' | 'search_document') {
    return super.embed(text.includes('close to the question') || task === 'search_query' ? 'near' : 'near far', task);
  }
}

async function withDocs(documents: object[] = DOCS, options: Parameters<typeof startService>[0] = {}): Promise<Service> {
  const service = await startService(options);
  expect((await service.call('PUT', '/collections/c/documents', { documents, wait: true })).status).toBe(200);
  return service;
}
const search = async ({ call }: Service, body: object, collection = 'c') => {
  const answer = await call('POST', `/collections/${collection}/search`, body);
  expect(answer.status, answer.text).toBe(200);
  return answer.body.results as { id: string; chunk: string; score: number; words: number }[];
};
const ids = (results: { id: string }[]) => results.map(result => result.id).sort();

describe('words in a search', () => {
  it('move results up, and leave the score alone', async () => {
    const documents = [{ id: 'near', text: 'close to the question' }, { id: 'code', text: 'order QX77 arrived' }];
    const service = await withDocs(documents, { embedder: new Meaningless() });
    const [by, plain] = [await search(service, { query: 'QX77', words_weight: 1 }), await search(service, { query: 'QX77', words_weight: 0 })];
    expect(by.map(r => r.id)).toEqual(['code', 'near']);
    expect(plain.map(r => r.id)).toEqual(['near', 'code']);
    expect(by[0]).toMatchObject({ words: 1, score: plain[1]!.score });
    expect(by[1]!.words).toBe(0);
    expect(by[0]!.score).toBeLessThan(by[1]!.score);
  });

  it('use the service setting unless the request has its own', async () => {
    const documents = [{ id: 'near', text: 'close to the question' }, { id: 'code', text: 'order QX77 arrived' }];
    const service = await withDocs(documents, { embedder: new Meaningless(), config: { wordsWeight: 1 } });
    expect((await search(service, { query: 'QX77' }))[0]!.id).toBe('code');
    expect((await search(service, { query: 'QX77', words_weight: 0 }))[0]!.id).toBe('near');
  });

  it('count for more when they are rare', async () => {
    const documents = [...Array.from({ length: 9 }, (_, i) => ({ id: `common${i}`, text: `the garden ${i}` })), { id: 'rare', text: 'quokka' }];
    const service = await withDocs(documents, { embedder: new Meaningless() });
    const results = await search(service, { query: 'garden quokka', limit: 10 });
    expect(results.find(r => r.id === 'rare')!.words).toBeGreaterThan(0.75);
    expect(results.find(r => r.id === 'common1')!.words).toBeLessThan(0.25);
  });

  it('judge rarity within the collection only', async () => {
    const service = await withDocs([{ id: 'a', text: 'garden' }, { id: 'b', text: 'quokka' }], { embedder: new Meaningless() });
    const before = await search(service, { query: 'garden quokka' });
    const more = Array.from({ length: 20 }, (_, i) => ({ id: `${i}`, text: `garden ${i}` }));
    await service.call('PUT', '/collections/elsewhere/documents', { documents: more, wait: true });
    expect(await search(service, { query: 'garden quokka' })).toEqual(before);
  });

  it('choose the chunk that has them', async () => {
    const filler = 'Nothing much happened that day, and nobody minded. '.repeat(8);
    const service = await startService({ embedder: new Meaningless() });
    await service.call('PUT', '/collections/c', { chunk_size: 200, chunk_overlap: 0 });
    await service.call('PUT', '/collections/c/documents', { documents: [{ id: 'long', text: `${filler}The code was QX77. ${filler}` }], wait: true });
    const results = await search(service, { query: 'QX77' });
    expect(results).toHaveLength(1);
    expect(results[0]!.chunk).toContain('QX77');
  });

  it('work with questions of any shape', async () => {
    const service = await withDocs();
    for (const query of ['?!', '"', 'a" OR "b', 'NEAR(x y) AND NOT *', 'हिन्दी में', '東京', '👍', 'word '.repeat(500), Array.from({ length: 300 }, (_, i) => `w${i}`).join(' ')]) {
      for (const { words } of await search(service, { query })) expect(words >= 0 && words <= 1).toBe(true);
    }
  });
});

describe('contains', () => {
  it('finds exact names and codes, ignoring capitals, accents and punctuation', async () => {
    const service = await withDocs();
    for (const [phrase, found] of [
      ['87-AX2', ['part']], ['87 ax2', ['part']], ['AX2', ['other', 'part']], ['zoe', ['zoe']], ['ZOË smith', ['zoe']],
      ['Zoe\u0308', ['zoe']], ['Sam', []], ['Smith Zoe', []], ['Samuel', ['samuel']], ['"', null],
    ] as [string, string[] | null][]) {
      if (found) expect(ids(await search(service, { query: 'anything', contains: [phrase] })), phrase).toEqual(found);
      else expect((await service.call('POST', '/collections/c/search', { query: 'x', contains: [phrase] })).status).toBe(400);
    }
  });

  it('needs every phrase, and works with filters and ids', async () => {
    const service = await withDocs();
    expect(ids(await search(service, { query: 'x', contains: ['likes', 'garden'] }))).toEqual(['zoe']);
    expect(ids(await search(service, { query: 'x', contains: ['AX2'], filter: { area: 'travel' } }))).toEqual(['other']);
    expect(ids(await search(service, { query: 'x', contains: ['likes'], ids: ['samuel', 'part'] }))).toEqual(['samuel']);
    expect(ids(await search(service, { query: 'x', contains: ['likes'], words_weight: 0 }))).toEqual(['samuel', 'zoe']);
  });

  it('accepts phrases in different chunks of one document', async () => {
    const filler = 'Nothing much happened that day, and nobody minded. '.repeat(8);
    const service = await startService();
    await service.call('PUT', '/collections/c', { chunk_size: 200, chunk_overlap: 0 });
    await service.call('PUT', '/collections/c/documents', { documents: [{ id: 'long', text: `Zebra. ${filler}Quokka.` }], wait: true });
    expect(ids(await search(service, { query: 'x', contains: ['zebra', 'quokka'] }))).toEqual(['long']);
  });

  it('matches scripts that use vowel signs', async () => {
    const service = await withDocs([{ id: 'hi', text: 'मुझे हिन्दी पसंद है' }, { id: 'en', text: 'plain' }]);
    expect(ids(await search(service, { query: 'x', contains: ['हिन्दी'] }))).toEqual(['hi']);
  });

  it('refuses mistakes', async () => {
    const service = await withDocs();
    for (const extra of [{ contains: 'Zoe' }, { contains: [] }, { contains: [''] }, { contains: [1] }, { contains: Array(21).fill('a') }, { words_weight: 2 }, { words_weight: '1' }, { words_wieght: 1 }]) {
      expect((await service.call('POST', '/collections/c/search', { query: 'x', ...extra })).status, JSON.stringify(extra)).toBe(400);
    }
    expect((await service.call('POST', '/collections/c/check', { text: 'x', contains: ['Zoe'] })).status).toBe(400);
  });
});

describe('the word index', () => {
  /** Fails if the index and the stored chunks differ. */
  const verify = (dir: string) => {
    const db = new DatabaseSync(join(dir, 'local-search.db'));
    try {
      db.exec("INSERT INTO chunk_words(chunk_words, rank) VALUES ('integrity-check', 1)");
    } finally {
      db.close();
    }
  };

  it('follows edits, deletes, new chunk settings, imports and rebuilds', async () => {
    const service = await withDocs();
    const { call, dir, embedder } = service;
    await call('PUT', '/collections/c/documents', { documents: [{ id: 'zoe', text: 'Moved to Norway.' }], wait: true });
    expect(await search(service, { query: 'x', contains: ['garden'] })).toEqual([]);
    expect(ids(await search(service, { query: 'x', contains: ['norway'] }))).toEqual(['zoe']);
    verify(dir);

    await call('DELETE', '/collections/c/documents/zoe');
    expect(await search(service, { query: 'x', contains: ['norway'] })).toEqual([]);
    verify(dir);

    const file = (await call('GET', '/collections/c/export')).text;
    expect((await call('POST', '/collections/copy/import', file)).status).toBe(200);
    expect((await call('POST', '/collections/c/import?mode=merge', file)).status).toBe(200);
    await call('DELETE', '/collections/c');
    expect(ids(await search(service, { query: 'x', contains: ['87-AX2'] }, 'copy'))).toEqual(['part']);
    verify(dir);

    embedder.flavour = 'b';
    embedder.version = '2.0.0';
    await search(service, { query: 'x' }, 'copy');
    await service.settle();
    expect(ids(await search(service, { query: 'x', contains: ['samuel'] }, 'copy'))).toEqual(['samuel']);
    verify(dir);
  });

  it('is added to data from 0.1, without embedding anything again', async () => {
    const dir = dataDir();
    const first = await withDocs(DOCS, { dir });
    await first.server.close();
    const db = new DatabaseSync(join(dir, 'local-search.db'));
    db.exec('DROP TRIGGER chunk_words_add; DROP TRIGGER chunk_words_remove; DROP TABLE chunk_words; ALTER TABLE collections DROP COLUMN split_at_headings; ALTER TABLE chunks DROP COLUMN headings; PRAGMA user_version = 1');
    db.close();

    const second = await startService({ dir });
    expect(ids(await search(second, { query: 'x', contains: ['87-AX2'] }))).toEqual(['part']);
    expect(second.embedder.texts.filter(text => DOCS.some(doc => doc.text === text))).toEqual([]);
    verify(dir);
  });

  it('refuses data from a newer version', async () => {
    const dir = dataDir();
    await (await startService({ dir })).server.close();
    const db = new DatabaseSync(join(dir, 'local-search.db'));
    db.exec('PRAGMA user_version = 4');
    db.close();
    await expect(startService({ dir })).rejects.toThrow('newer version');
  });
});
