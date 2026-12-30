import { describe, expect, it } from 'vitest';
import { flatten } from '../src/map.js';
import { NOTES, startService, type Service } from './fake.js';

const list = async ({ call }: Service, body: object = {}) => (await call('POST', '/collections/notes/documents/list', body)).body;
const ids = (body: { documents: { id: string }[] }) => body.documents.map(document => document.id);

async function notes(): Promise<Service> {
  const service = await startService();
  await service.call('PUT', '/collections/notes/documents', { documents: NOTES, wait: true });
  return service;
}

describe('listing documents', () => {
  it('gives every document, in order of id', async () => {
    const answer = await list(await notes());
    expect(answer).toMatchObject({ complete: true, total: 3 });
    expect(answer.next).toBeUndefined();
    expect(ids(answer)).toEqual(['bins', 'boiler', 'key']);
    expect(answer.documents[0]).toEqual({ id: 'bins', state: 'ready', characters: NOTES[1]!.text.length, chunks: 1, labels: NOTES[1]!.labels, start: NOTES[1]!.text });
  });

  it('goes on from where it stopped', async () => {
    const service = await notes();
    const first = await list(service, { limit: 2 });
    expect(first).toMatchObject({ complete: false, stopped_by: 'limit', next: 'boiler', total: 3 });
    const second = await list(service, { limit: 2, after: first.next });
    expect(second).toMatchObject({ complete: true, total: 3 });
    expect([...ids(first), ...ids(second)]).toEqual(['bins', 'boiler', 'key']);
  });

  it('picks by text, id, labels and state', async () => {
    const service = await notes();
    await service.call('PUT', '/collections/notes/documents', { documents: [{ id: '50%_a', text: 'back\\slash' }], wait: true });
    expect(ids(await list(service, { match: 'FLOWER' }))).toEqual(['key']);
    expect(ids(await list(service, { match: 'boil' }))).toEqual(['boiler']);
    expect(ids(await list(service, { match: '%' }))).toEqual(['50%_a']);
    expect(ids(await list(service, { match: '_' }))).toEqual(['50%_a']);
    expect(ids(await list(service, { match: '\\' }))).toEqual(['50%_a']);
    expect(await list(service, { filter: { tags: 'outside' }, limit: 1 })).toMatchObject({ total: 2, next: 'bins' });
    expect(ids(await list(service, { state: 'ready' }))).toHaveLength(4);
    expect(ids(await list(service, { state: 'failed' }))).toEqual([]);
  });

  it('says why a document failed, until it works', { timeout: 15_000 }, async () => {
    const service = await startService();
    service.embedder.poison = 'flowerpot';
    await service.call('PUT', '/collections/notes/documents', { documents: NOTES });
    await service.settle();
    const failed = await list(service, { state: 'failed' });
    expect(failed.documents).toMatchObject([{ id: 'key', state: 'failed', chunks: 0, problem: 'local-embed answered 500' }]);
    expect((await service.call('GET', '/collections/notes/documents/key')).body).toMatchObject({ state: 'failed', problem: 'local-embed answered 500', chunks: [] });
    expect((await service.call('POST', '/collections/notes/similar', { id: 'key' }))).toMatchObject({ status: 409, body: { code: 'not_embedded' } });
    service.embedder.poison = null;
    await service.call('PUT', '/collections/notes/documents', { documents: [NOTES[0]], wait: true });
    expect((await list(service, { match: 'key' })).documents[0].problem).toBeUndefined();
  });

  it('shows documents that are waiting, with the old chunks until the new ones are ready', async () => {
    const service = await notes();
    let open!: () => void;
    service.embedder.gate = new Promise(resolve => (open = resolve));
    await service.call('PUT', '/collections/notes/documents', { documents: [{ id: 'key', text: 'Moved to the shed.' }] });
    expect(ids(await list(service, { state: 'waiting' }))).toEqual(['key']);
    expect((await service.call('GET', '/collections/notes/documents/key')).body).toMatchObject({ state: 'waiting', text: 'Moved to the shed.', chunks: [{ text: NOTES[0]!.text }] });
    open();
    await service.settle();
  });

  it.each([{ limit: 0 }, { limit: 1001 }, { state: 'lost' }, { match: '' }, { after: 5 }, { fliter: {} }])('refuses %j', async body => {
    const { call } = await notes();
    expect(await call('POST', '/collections/notes/documents/list', body)).toMatchObject({ status: 400, body: { code: 'invalid_request' } });
  });
});

describe('looking inside a document', () => {
  it('gives its text, chunks and embeddings', async () => {
    const { call } = await startService();
    const text = 'Word after word after word. '.repeat(30).trim();
    await call('PUT', '/collections/notes', { chunk_size: 200, chunk_overlap: 0 });
    await call('PUT', '/collections/notes/documents', { documents: [{ id: 'a/b c', text }], wait: true });
    const plain = (await call('GET', '/collections/notes/documents/a%2Fb%20c')).body;
    expect(plain).toMatchObject({ id: 'a/b c', state: 'ready', text, model: 'fake', dimensions: 256 });
    expect(plain.chunks.length).toBeGreaterThan(3);
    expect(Object.keys(plain.chunks[0])).toEqual(['headings', 'text']);
    const { chunks } = (await call('GET', '/collections/notes/documents/a%2Fb%20c?embeddings=true')).body;
    expect(chunks[0].embedding).toHaveLength(256);
    expect((await call('GET', '/collections/notes/documents/a?embeddings=yes')).status).toBe(400);
    expect(await call('GET', '/collections/notes/documents/missing')).toMatchObject({ status: 404, body: { code: 'unknown_document' } });
  });

  it('finds similar documents, but not itself', async () => {
    const { call } = await notes();
    await call('PUT', '/collections/notes/documents', { documents: [{ id: 'bins2', text: 'Bins go out on Tuesday evening.' }], wait: true });
    const similar = async (body: object) => (await call('POST', '/collections/notes/similar', body));
    const { body } = await similar({ id: 'bins', limit: 1 });
    expect(body).toMatchObject({ complete: false, stopped_by: 'limit', results: [{ id: 'bins2', chunk: 'Bins go out on Tuesday evening.' }] });
    const all = (await similar({ id: 'bins', limit: 3 })).body;
    expect(all.complete).toBe(true);
    expect(all.results).toHaveLength(3);
    expect((await similar({ id: 'bins', chunk: 1 })).status).toBe(400);
    expect((await similar({ id: 'none' })).status).toBe(404);
  });
});

describe('the map', () => {
  it('has a point for each document', async () => {
    const { call } = await notes();
    const { body } = await call('GET', '/collections/notes/map');
    expect(body.complete).toBe(true);
    // Three points always fit on a flat surface.
    expect(body.kept).toBeCloseTo(1, 3);
    expect(body.points.map((point: { id: string }) => point.id).sort()).toEqual(['bins', 'boiler', 'key']);
    expect(body.points[0]).toEqual({ id: expect.any(String), x: expect.any(Number), y: expect.any(Number), labels: expect.any(Object) });
  });

  it('copes with none, one, and all the same', async () => {
    const { call } = await startService();
    await call('PUT', '/collections/notes', {});
    expect((await call('GET', '/collections/notes/map')).body).toMatchObject({ complete: true, points: [] });
    const same = Float32Array.from([0.6, 0.8]);
    for (const vectors of [[same], [same, same, same]]) {
      const { points, kept } = flatten(vectors);
      expect(kept).toBe(1);
      for (const { x, y } of points) expect(Math.abs(x) + Math.abs(y)).toBeLessThan(1e-6);
    }
  });

  it('keeps distances when two directions are all there are', () => {
    const vectors = [[0, 0, 1], [3, 0, 1], [0, 4, 1], [3, 4, 1]].map(row => Float32Array.from(row));
    const { points, kept } = flatten(vectors);
    const distance = (a: number, b: number) => Math.hypot(points[a]!.x - points[b]!.x, points[a]!.y - points[b]!.y);
    expect(kept).toBeCloseTo(1);
    expect(distance(0, 1)).toBeCloseTo(3);
    expect(distance(0, 2)).toBeCloseTo(4);
    expect(distance(0, 3)).toBeCloseTo(5);
  });
});

it('serves a page whose script is valid', async () => {
  const { server } = await startService();
  const { body } = await server.inject({ url: '/', headers: { host: 'localhost' } });
  const scripts = [...body.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(match => match[1]!);
  expect(scripts.length).toBeGreaterThan(1);
  for (const script of scripts) expect(() => new Function(script)).not.toThrow();
});
