import { readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { FakeEmbedder, NOTES, startService, type Service } from './fake.js';

const LONG = { id: 'long', text: 'A sentence about gardens and trees. '.repeat(80), labels: { n: 1 } };
const DOCUMENTS = [...NOTES, LONG];

async function filled(): Promise<{ service: Service; file: string }> {
  const service = await startService();
  await service.call('PUT', '/collections/notes', { chunk_size: 500, chunk_overlap: 50 });
  await service.call('PUT', '/collections/notes/documents', { documents: DOCUMENTS, wait: true });
  return { service, file: (await service.call('GET', '/collections/notes/export')).text };
}
const search = async (service: Service, name = 'notes', query = 'gardens key bins') => (await service.call('POST', `/collections/${name}/search`, { query })).body;
const embedded = (service: Service) => service.embedder.texts.filter(text => !/library opens|gare la plus|const total/.test(text));
const edit = (file: string, line: number, change: (value: any) => void) => {
  const lines = file.trimEnd().split('\n').map(text => JSON.parse(text));
  change(lines[line]);
  return lines.map(value => JSON.stringify(value) + '\n').join('');
};

describe('export and import', () => {
  it('moves a collection with its embeddings, and gives the same results', async () => {
    const { service, file } = await filled();
    const other = await startService();
    const response = await other.call('POST', '/collections/notes/import', file);
    expect(response).toMatchObject({ status: 200, body: { documents: 4, embeddings: 'reused', waiting: 0 } });
    expect(embedded(other).length).toBeLessThanOrEqual(10); // Only the sample.
    expect(await search(other)).toEqual(await search(service));
    expect((await other.call('GET', '/collections/notes')).body).toMatchObject({ chunk_size: 500, chunk_overlap: 50 });
    // A second export is the same, apart from its date.
    const again = (await other.call('GET', '/collections/notes/export')).text;
    expect(again.split('\n').slice(1)).toEqual(file.split('\n').slice(1));
    expect(readdirSync(other.dir).filter(name => name.endsWith('.tmp'))).toEqual([]);
  });

  it('embeds everything again when embeddings differ here', async () => {
    const { file } = await filled();
    const embedder = new FakeEmbedder();
    embedder.flavour = 'b';
    const other = await startService({ embedder });
    expect((await other.call('POST', '/collections/notes/import', file)).body).toMatchObject({ documents: 4, embeddings: 'rebuilding', waiting: 4 });
    await other.settle();
    expect((await search(other)).complete).toBe(true);
    expect(embedder.texts).toEqual(expect.arrayContaining(NOTES.map(note => note.text)));
  });

  it('can leave embeddings out', async () => {
    const { service } = await filled();
    const { text } = await service.call('GET', '/collections/notes/export?embeddings=false');
    expect(text).not.toContain('chunks"');
    expect((await service.call('POST', '/collections/copy/import', text)).body).toMatchObject({ embeddings: 'rebuilding', waiting: 4 });
    await service.settle();
    expect(await search(service, 'copy')).toEqual(await search(service));
  });

  it('embeds a document again if someone edited it in the file', async () => {
    const { service, file } = await filled();
    const edited = edit(file, 1, value => (value.text = 'The spare key moved to the garage.'));
    expect((await service.call('POST', '/collections/copy/import', edited)).body).toMatchObject({ embeddings: 'reused', waiting: 1 });
    await service.settle();
    expect((await search(service, 'copy', 'garage')).results[0]).toMatchObject({ id: 'key', chunk: 'The spare key moved to the garage.' });
  });

  it.each([
    ['cut short', (file: string) => file.slice(0, -200)],
    ['missing its last line', (file: string) => file.trimEnd().split('\n').slice(0, -1).join('\n')],
    ['another kind of file', () => '{"hello": 1}\n'],
    ['empty', () => ''],
    ['from a newer version', (file: string) => edit(file, 0, value => (value.version = 2))],
    ['repeating an id', (file: string) => edit(file, 2, value => (value.id = 'key'))],
  ])('refuses a file %s, and changes nothing', async (_name, damage) => {
    const { service, file } = await filled();
    const before = (await service.call('GET', '/collections')).body;
    expect((await service.call('POST', '/collections/copy/import', damage(file))).status).toBe(400);
    expect((await service.call('POST', '/collections/notes/import?mode=replace', damage(file))).status).toBe(400);
    expect((await service.call('GET', '/collections')).body).toEqual(before);
    expect(readdirSync(service.dir).filter(name => name.endsWith('.tmp'))).toEqual([]);
  });

  it('changes nothing if local-embed is unavailable for the test', async () => {
    const { service, file } = await filled();
    service.embedder.up = false;
    expect((await service.call('POST', '/collections/copy/import', file)).status).toBe(503);
    expect((await service.call('GET', '/collections')).body.collections).toHaveLength(1);
  });

  it('refuses to import over a collection unless told how', async () => {
    const { service, file } = await filled();
    expect((await service.call('POST', '/collections/notes/import', file)).status).toBe(409);
    expect((await service.call('POST', '/collections/notes/import?mode=other', file)).status).toBe(400);
  });

  it('replaces a collection', async () => {
    const { service, file } = await filled();
    await service.call('PUT', '/collections/target/documents', { documents: [{ id: 'gone', text: 'old thing' }, { id: 'key', text: 'old key' }], wait: true });
    expect((await service.call('POST', '/collections/target/import?mode=replace', file)).body.embeddings).toBe('reused');
    expect(await search(service, 'target')).toEqual(await search(service));
  });

  it('merges into a collection, keeping what the file does not have', async () => {
    const { service, file } = await filled();
    await service.call('PUT', '/collections/target', { chunk_size: 500, chunk_overlap: 50 });
    await service.call('PUT', '/collections/target/documents', { documents: [{ id: 'mine', text: 'my own note' }, { id: 'key', text: 'old key' }, { ...NOTES[1], labels: { old: true } }], wait: true });
    expect((await service.call('POST', '/collections/target/import?mode=merge', file)).body).toMatchObject({ documents: 4, embeddings: 'reused', waiting: 0 });
    expect((await service.call('GET', '/collections/target')).body.documents).toBe(5);
    const { results } = await search(service, 'target', 'spare key bins my own note');
    const found = Object.fromEntries(results.map((result: any) => [result.id, result]));
    expect(found.key.chunk).toBe(NOTES[0]!.text);
    expect(found.mine.chunk).toBe('my own note');
    expect(found.bins.labels).toEqual(NOTES[1]!.labels);
  });

  it('keeps the settings of the collection it merges into, and its old text until the new is ready', async () => {
    const { service, file } = await filled();
    await service.call('PUT', '/collections/target/documents', { documents: [{ id: 'key', text: 'old key' }, NOTES[1]], wait: true });
    let open!: () => void;
    service.embedder.gate = new Promise(resolve => (open = resolve));
    const importing = service.call('POST', '/collections/target/import?mode=merge', file);
    const real = service.embedder.gate;
    // Let the import's own sample through, then hold the queue.
    open();
    await real;
    expect((await importing).body).toMatchObject({ embeddings: 'rebuilding' });
    // The document that is the same in both does not have to wait.
    await service.settle();
    expect((await service.call('GET', '/collections/target')).body).toMatchObject({ chunk_size: 1000, documents: 4, waiting: 0 });
    expect((await search(service, 'target', 'spare key flowerpot')).results[0].chunk).toBe(NOTES[0]!.text);
  });
});
