import { describe, expect, it } from 'vitest';
import { halve, splitRanges } from '../src/chunker.js';

const splitText = (text: string, settings: { chunk_size: number; chunk_overlap: number }) => splitRanges(text, settings).map(([from, to]) => text.slice(from, to));

const sentence = (n: number) => `This is sentence number ${n} of the long text.`;
const long = Array.from({ length: 100 }, (_, i) => sentence(i)).join(' ');

describe('splitText', () => {
  it('leaves short text whole', () => {
    expect(splitText('  Short. Text.  ', { chunk_size: 200, chunk_overlap: 50 })).toEqual(['Short. Text.']);
    expect(splitText('   ', { chunk_size: 200, chunk_overlap: 50 })).toEqual([]);
  });

  it('keeps every sentence whole in some chunk, within the size', () => {
    const chunks = splitText(long, { chunk_size: 300, chunk_overlap: 60 });
    expect(chunks.every(chunk => chunk.length <= 300)).toBe(true);
    for (let i = 0; i < 100; i++) expect(chunks.some(chunk => chunk.includes(sentence(i)))).toBe(true);
    expect(chunks.every(chunk => chunk.endsWith('.'))).toBe(true);
  });

  it('repeats a little of the chunk before, starting at a word', () => {
    const [first, second] = splitText(long, { chunk_size: 300, chunk_overlap: 60 });
    const start = second!.slice(0, 40);
    expect(first).toContain(start);
    expect(first![first!.indexOf(start) - 1]).toBe(' ');
  });

  it('loses nothing without an overlap', () => {
    expect(splitText(long, { chunk_size: 250, chunk_overlap: 0 }).join(' ')).toBe(long);
  });

  it('prefers to break between paragraphs', () => {
    const text = `${'First paragraph. '.repeat(9).trim()}\n\n${'Second one here. '.repeat(9).trim()}`;
    expect(splitText(text, { chunk_size: 200, chunk_overlap: 0 })[0]).toBe('First paragraph. '.repeat(9).trim());
  });

  it('copes with no spaces, and never cuts a character in half', () => {
    for (const text of ['😀'.repeat(1500), 'x'.repeat(3000), '東京は日本の首都です。'.repeat(200)]) {
      for (const chunk_overlap of [0, 33, 100]) {
        const chunks = splitText(text, { chunk_size: 201, chunk_overlap });
        expect(chunks.every(chunk => chunk.length <= 201 && chunk.isWellFormed())).toBe(true);
        expect(chunks.join('').length).toBeGreaterThanOrEqual(text.length);
      }
    }
  });
});

describe('halve', () => {
  it('splits near the middle and loses nothing', () => {
    const [a, b] = halve(long)!;
    expect(`${a} ${b}`).toBe(long);
    expect(Math.max(a.length, b.length)).toBeLessThan(long.length * 0.8);
    expect(halve('x')).toBeNull();
  });
});
