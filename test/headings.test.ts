import { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { findHeadings, splitDocument, textToEmbed } from '../src/headings.js';
import { dataDir, startService, type Service } from './fake.js';

const SETTINGS = { chunk_size: 1000, chunk_overlap: 100, split_at_headings: true };
/** Text of about this many characters. */
const words = (about: string, length: number) => `All about ${about}. `.repeat(Math.ceil(length / (about.length + 12))).trim();
const titles = (text: string) => findHeadings(text).map(({ title }) => title);
const GUIDE = [
  '# Garden guide', words('gardens', 300),
  '## Tools', words('tools', 300),
  '### Spades', words('digging', 1500),
  '## Plants', words('plants', 300),
].join('\n\n');

describe('findHeadings', () => {
  it('finds Markdown headings, and says them plainly', () => {
    const text = '# One\n\ntext\n\n  ## The `two` [link](https://x.test) ##\ntext\n\n###### C#\n\ntext\n\n#no space\n\nA longer paragraph, as real documents have more text than headings.\n\n####### seven\n\n#\n\n    # indented';
    expect(findHeadings(text).map(({ level, title }) => [level, title])).toEqual([[1, 'One'], [2, 'The two link'], [6, 'C#']]);
    expect(titles(text.replaceAll('\n', '\r\n'))).toEqual(['One', 'The two link', 'C#']);
  });

  it('leaves out code blocks', () => {
    const text = '# One\n\n```bash\n# not this\n~~~\n# nor this\n```\n\ntext\n\n~~~\n# nor this\n```\n~~~~\n\n## Two\n\ntext\n\n````\n```\n# no\n````\n\n## Three\n\ntext';
    expect(titles(text)).toEqual(['One', 'Two', 'Three']);
  });

  it.each([
    ['a script', '#!/bin/sh\n\n# Copy the files\n\ncp a b\n\n## Then\n\ndone'],
    ['comments in a script', 'x = 1\n\n# Add them up\ny = x + 1\n\n# Show it\nprint(y)'],
    ['a block of comments', '# This script copies files\n# and then deletes them\n\ncp a b\n\n## Note\n\nrm a\nls\nls'],
    ['text that is mostly headings', '# One\n\n## Two\n\n### Three\n\ntext\n\n## Four'],
    ['no headings', 'Just text.\n\nMore of it.'],
    ['nothing', ''],
  ])('finds none in %s', (_what, text) => expect(titles(text)).toEqual([]));

  it('accepts a title and one long paragraph for each section', () => {
    expect(titles(`# Top\n\n## One\n\n${words('one', 200)}\n\n## Two\n\n${words('two', 200)}`)).toEqual(['Top', 'One', 'Two']);
  });

  it('accepts notes that only use one level, set apart by blank lines', () => {
    expect(titles('# Monday\nRain for most of the day.\n\n# Tuesday\n\nSun, then wind.\nCold at night.\n')).toEqual(['Monday', 'Tuesday']);
  });
});

describe('splitDocument', () => {
  it('starts a chunk at each heading, and gives every chunk its headings', () => {
    const pieces = splitDocument(GUIDE, SETTINGS);
    expect(pieces.map(({ headings }) => headings.join(' > '))).toEqual([
      'Garden guide', 'Garden guide > Tools', 'Garden guide > Tools > Spades', 'Garden guide > Tools > Spades', 'Garden guide > Plants',
    ]);
    for (const { text } of pieces) {
      expect(text.length).toBeLessThanOrEqual(SETTINGS.chunk_size);
      expect(GUIDE).toContain(text);
      expect(['gardens', 'tools', 'digging', 'plants'].filter(word => text.includes(`about ${word}`))).toHaveLength(1);
    }
  });

  it('never splits text that fits in a chunk', () => {
    const text = '# One\n\nfirst words here\nand more\n\n# Two\n\nlast words here\nand more';
    expect(splitDocument(`\n${text}\n`, SETTINGS)).toEqual([{ text, headings: [] }]);
    expect(splitDocument('  ', SETTINGS)).toEqual([]);
  });

  it('splits by length when it is off, or there are no headings', () => {
    const plain = words('nothing much', 3000);
    expect(splitDocument(plain, SETTINGS)).toEqual(splitDocument(plain, { ...SETTINGS, split_at_headings: false }));
    const off = splitDocument(GUIDE, { ...SETTINGS, split_at_headings: false });
    expect(off.every(({ headings }) => headings.length === 0)).toBe(true);
    expect(off[0]!.text).toContain('about tools');
  });

  it('joins small sections to the next, but not to one at a higher level', () => {
    const text = ['Before any heading.', '# Top', '## Small', 'tiny', '## Next', words('next', 900), '### Last bit', 'tiny too', '# Other', words('other', 300)].join('\n\n');
    const pieces = splitDocument(text, SETTINGS);
    expect(pieces.map(({ text: part }) => part.split('\n')[0])).toEqual(['Before any heading.', '### Last bit', '# Other']);
    expect(pieces.map(({ headings }) => headings)).toEqual([[], ['Top', 'Next', 'Last bit'], ['Other']]);
  });

  it('gives later chunks of joined sections the heading they are really under', () => {
    const text = ['# Top', '## Small', 'tiny', '## Big', words('big', 1800)].join('\n\n');
    expect(splitDocument(text, SETTINGS).map(({ headings }) => headings.at(-1))).toEqual(['Top', 'Big']);
  });

  it('loses nothing', () => {
    const joined = splitDocument(GUIDE, { ...SETTINGS, chunk_overlap: 0 }).map(({ text }) => text).join(' ');
    expect(joined.replace(/\s+/g, ' ')).toBe(GUIDE.replace(/\s+/g, ' '));
  });
});

describe('textToEmbed', () => {
  it('puts the headings first, unless the text starts with them', () => {
    expect(textToEmbed({ text: 'Dig.', headings: ['Guide', 'Tools'] })).toBe('Guide > Tools\n\nDig.');
    expect(textToEmbed({ text: '## Tools\n\nDig.', headings: ['Guide', 'Tools'] })).toBe('Guide\n\n## Tools\n\nDig.');
    expect(textToEmbed({ text: 'Dig.', headings: [] })).toBe('Dig.');
  });

  it('keeps the nearest when there are too many', () => {
    const headings = ['a'.repeat(150), 'b'.repeat(100), 'c'.repeat(50)];
    expect(textToEmbed({ text: 'x', headings })).toBe(`${headings[1]} > ${headings[2]}\n\nx`);
  });
});

describe('a collection', () => {
  const fill = async (service: Service, settings?: object) => {
    if (settings) await service.call('PUT', '/collections/notes', settings);
    await service.call('PUT', '/collections/notes/documents', { documents: [{ id: 'guide', text: GUIDE }, { id: 'short', text: 'Short.' }], wait: true });
  };
  const chunks = async (service: Service, name = 'notes') => (await service.call('GET', `/collections/${name}/documents/guide?embeddings=true`)).body.chunks;
  const embedded = (service: Service) => service.embedder.texts.filter(text => !/library opens|gare la plus|const total/.test(text));

  it('splits at headings unless told not to, and shows them in answers', async () => {
    const service = await startService();
    await fill(service);
    expect((await service.call('GET', '/collections/notes')).body.split_at_headings).toBe(true);
    const { body } = await service.call('POST', '/collections/notes/search', { query: 'spades digging' });
    expect(body.results[0]).toMatchObject({ id: 'guide', headings: ['Garden guide', 'Tools', 'Spades'] });
    expect(GUIDE).toContain(body.results[0].chunk);
    expect(body.results[1]).toMatchObject({ id: 'short', headings: [] });
    expect(embedded(service)).toContain(`Garden guide\n\n## Plants\n\n${words('plants', 300)}`);
    const check = await service.call('POST', '/collections/notes/check', { text: 'short.' });
    expect(check.body.matches.map((match: any) => match.headings)).toEqual([[], expect.any(Array)]);
    const similar = await service.call('POST', '/collections/notes/similar', { id: 'short' });
    expect(similar.body.results[0].headings[0]).toBe('Garden guide');
  });

  it('finds words that are only in the headings', async () => {
    const service = await startService();
    await fill(service);
    const last = (await chunks(service))[3];
    expect(last.headings.at(-1)).toBe('Spades');
    expect(last.text).not.toContain('Spades');
    const search = (contains: string[]) => service.call('POST', '/collections/notes/search', { query: 'digging', contains });
    expect((await search(['garden guide', 'spades'])).body.results).toHaveLength(1);
    expect((await search(['wheelbarrow'])).body.results).toHaveLength(0);
  });

  it('is split again when the setting changes, reusing what it can', async () => {
    const service = await startService();
    await fill(service, { split_at_headings: false });
    expect((await chunks(service)).every((chunk: any) => chunk.headings.length === 0)).toBe(true);
    service.embedder.texts = [];
    await service.call('PUT', '/collections/notes', { split_at_headings: true });
    await service.settle();
    expect(await chunks(service)).toHaveLength(5);
    expect(embedded(service)).not.toContain('Short.');
    expect((await service.call('PUT', '/collections/notes', { chunk_overlap: 50 })).body.split_at_headings).toBe(true);
    expect((await service.call('PUT', '/collections/notes', { split_at_headings: 'yes' })).status).toBe(400);
  });

  it('keeps its headings when a chunk has too many tokens', async () => {
    const service = await startService();
    service.embedder.maxLength = 700;
    await fill(service);
    const spades = (await chunks(service)).filter((chunk: any) => chunk.headings.at(-1) === 'Spades');
    expect(spades.length).toBeGreaterThan(2);
  });

  it('is exported and imported with its headings and embeddings', async () => {
    const service = await startService();
    await fill(service);
    const file = (await service.call('GET', '/collections/notes/export')).text;
    const other = await startService();
    expect((await other.call('POST', '/collections/notes/import', file)).body).toMatchObject({ embeddings: 'reused', waiting: 0 });
    expect(await chunks(other)).toEqual(await chunks(service));
    expect((await other.call('GET', '/collections/notes')).body.split_at_headings).toBe(true);

    const edited = file.replace('"Spades"', '"Forks"');
    expect((await other.call('POST', '/collections/edited/import', edited)).body.waiting).toBe(1);
  });

  it('is still split by length if it comes from a file that does not say', async () => {
    const service = await startService();
    await fill(service, { split_at_headings: false });
    const lines = (await service.call('GET', '/collections/notes/export')).text.split('\n');
    expect(lines[1]).not.toContain('headings');
    const { split_at_headings: _, ...first } = JSON.parse(lines[0]!);
    const old = [JSON.stringify(first), ...lines.slice(1)].join('\n');
    expect((await service.call('POST', '/collections/old/import', old)).body).toMatchObject({ embeddings: 'reused', waiting: 0 });
    expect((await service.call('GET', '/collections/old')).body.split_at_headings).toBe(false);
  });

  it('from an older version is left as it was, until it is changed', async () => {
    const dir = dataDir();
    const first = await startService({ dir });
    await fill(first, { split_at_headings: false });
    const before = await chunks(first);
    await first.server.close();

    // Put the data back as version 2 kept it.
    const [file] = (await import('node:fs')).readdirSync(dir).filter(name => /\.(db|sqlite)$/.test(name));
    const db = new DatabaseSync(join(dir, file!));
    db.exec(`DROP TRIGGER chunk_words_add; DROP TRIGGER chunk_words_remove; DROP TABLE chunk_words;
      ALTER TABLE collections DROP COLUMN split_at_headings; ALTER TABLE chunks DROP COLUMN headings;
      CREATE VIRTUAL TABLE chunk_words USING fts5(text, content='chunks', content_rowid='id', columnsize=0, tokenize="unicode61 remove_diacritics 2");
      CREATE TRIGGER chunk_words_add AFTER INSERT ON chunks BEGIN INSERT INTO chunk_words(rowid, text) VALUES (new.id, new.text); END;
      CREATE TRIGGER chunk_words_remove AFTER DELETE ON chunks BEGIN INSERT INTO chunk_words(chunk_words, rowid, text) VALUES ('delete', old.id, old.text); END;
      INSERT INTO chunk_words(chunk_words) VALUES ('rebuild'); PRAGMA user_version = 2;`);
    db.close();

    const service = await startService({ dir });
    expect((await service.call('GET', '/collections/notes')).body).toMatchObject({ split_at_headings: false, waiting: 0 });
    expect(await chunks(service)).toEqual(before);
    expect(embedded(service)).toEqual([]);
    expect((await service.call('POST', '/collections/notes/search', { query: 'x', contains: ['about plants'] })).body.results).toHaveLength(1);
    await service.call('PUT', '/collections/notes', { split_at_headings: true });
    await service.settle();
    expect((await chunks(service))[1].headings).toEqual(['Garden guide', 'Tools']);
    expect((await service.call('DELETE', '/collections/notes/documents/guide')).status).toBe(204);
  });
});
