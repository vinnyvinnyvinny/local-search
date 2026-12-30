export interface ChunkSettings {
  chunk_size: number;
  chunk_overlap: number;
  /** Whether chunks start at headings, where a text has them. */
  split_at_headings: boolean;
}

export const sameSettings = (a: ChunkSettings, b: ChunkSettings): boolean =>
  a.chunk_size === b.chunk_size && a.chunk_overlap === b.chunk_overlap && a.split_at_headings === b.split_at_headings;

export const DEFAULT_CHUNKS: ChunkSettings = { chunk_size: 1000, chunk_overlap: 150, split_at_headings: true };
export const MIN_CHUNK_SIZE = 200;
export const MAX_CHUNK_SIZE = 8000;

// Best place to break first: between paragraphs, sentences, lines, then words.
const BREAKS = [/\n\s*\n/g, /[.!?…][)\]"'”’]*\s+|[。！？]/g, /\n/g, /\s+/g];

/** True between the two halves of one character, such as an emoji. */
const splitsCharacter = (text: string, at: number): boolean => /^[\uDC00-\uDFFF]/.test(text.charAt(at)) && /[\uD800-\uDBFF]$/.test(text.charAt(at - 1));

/** Where to end a chunk: the last good break after `from`, and no later than `to`. */
export function findBreak(text: string, from: number, to: number): number {
  const part = text.slice(from, to);
  for (const pattern of BREAKS) {
    let last = 0;
    for (const match of part.matchAll(pattern)) last = match.index + match[0].length;
    if (last > 0) return from + last;
  }
  return splitsCharacter(text, to) ? to - 1 : to;
}

/** Where a text's chunks start and end. Each is no longer than `chunk_size`, and repeats a little of the one before. */
export function splitRanges(text: string, { chunk_size: size, chunk_overlap: overlap }: Omit<ChunkSettings, 'split_at_headings'>): [number, number][] {
  const whole = text.trim();
  const offset = text.length - text.trimStart().length;
  const chunks: [number, number][] = [];
  const add = (from: number, to: number): void => {
    const part = whole.slice(from, to);
    const start = from + part.length - part.trimStart().length;
    if (part.trim()) chunks.push([offset + start, offset + start + part.trim().length]);
  };

  let start = 0;
  while (start < whole.length) {
    if (whole.length - start <= size) {
      add(start, whole.length);
      break;
    }
    // Never break in the first half, so chunks stay a useful size and always move forward.
    const end = findBreak(whole, start + Math.floor(size / 2) + 1, start + size);
    add(start, end);

    // Start the overlap at a word, unless there is no space to start at.
    let next = end - overlap;
    const space = whole.slice(next, end).search(/\s/);
    if (overlap > 0 && space !== -1) next += space + 1;
    if (splitsCharacter(whole, next)) next++;
    start = next;
  }
  return chunks;
}

/** Two halves of a chunk that is too long for the embedding model. */
export function halve(text: string): [string, string] | null {
  if (text.length < 2) return null;
  const middle = findBreak(text, Math.floor(text.length / 4), Math.ceil(text.length / 2) + 1);
  const halves: [string, string] = [text.slice(0, middle).trim(), text.slice(middle).trim()];
  return halves[0] && halves[1] ? halves : null;
}
