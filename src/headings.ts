import { splitRanges, type ChunkSettings } from './chunker.js';

/** Part of a document, and the headings it is under, outermost first. */
export interface Piece {
  text: string;
  headings: string[];
}

interface Heading {
  level: number;
  title: string;
  /** Where its line starts in the text. */
  start: number;
  /** Which line it is on. */
  line: number;
}

/** A section shorter than this goes with the next one. */
const SMALL_SECTION = 200;
/** Most characters of headings to embed with a chunk. */
const MAX_HEADINGS = 200;

const HEADING = /^ {0,3}(#{1,6})[ \t]+(\S.*)$/;
const FENCE = /^ {0,3}(`{3,}|~{3,})(.*)$/;

/** A heading as someone would say it, without Markdown's marks. */
const plain = (title: string): string => {
  const words = title
    .replace(/(^|[ \t]+)#+[ \t]*$/, '')
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/[`*]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  return [...words].slice(0, MAX_HEADINGS).join('');
};

function readHeading(line: string): { level: number; title: string } | null {
  const match = HEADING.exec(line);
  const title = match ? plain(match[2]!) : '';
  return title ? { level: match![1]!.length, title } : null;
}

/** The text's Markdown headings, leaving out code blocks. None if they don't look like real headings. */
export function findHeadings(text: string): Heading[] {
  const lines = text.split('\n').map(line => line.replace(/\r$/, ''));
  const blank = (line: number): boolean => (lines[line] ?? '').trim() === '';
  const headings: Heading[] = [];
  let fence: string | null = null;
  let start = 0;
  lines.forEach((content, line) => {
    const mark = FENCE.exec(content);
    if (fence) {
      if (mark && mark[1]![0] === fence[0] && mark[1]!.length >= fence.length && mark[2]!.trim() === '') fence = null;
    } else if (mark && !(mark[1]![0] === '`' && mark[2]!.includes('`'))) {
      fence = mark[1]!;
    } else {
      const heading = readHeading(content);
      if (heading) headings.push({ ...heading, start, line });
    }
    start = text.indexOf('\n', start) + 1;
  });
  if (headings.length === 0) return [];

  // A # can also start a comment in a script, and some converters make nearly everything a heading.
  const first = lines.findIndex(line => line.trim() !== '');
  const script = lines[first]!.startsWith('#!');
  const block = headings.some((heading, i) => i > 0 && headings[i - 1]!.line === heading.line - 1 && headings[i - 1]!.level === heading.level);
  const comments = headings.every(({ level }) => level === 1) && headings.some(({ line }) => line !== first && !(blank(line - 1) && blank(line + 1)));
  const crowded = headings.reduce((sum, { line }) => sum + lines[line]!.trim().length, 0) > lines.reduce((sum, line) => sum + line.trim().length, 0) / 2;
  return script || block || comments || crowded ? [] : headings;
}

/**
 * Splits a document into chunks. If it has headings, a chunk starts at each, and small sections are
 * joined. Otherwise, or if the headings can't be relied on, it is split by length alone.
 */
export function splitDocument(document: string, settings: ChunkSettings): Piece[] {
  const text = document.trim();
  const headings = settings.split_at_headings && text.length > settings.chunk_size ? findHeadings(text) : [];

  // Where each group of sections starts, and the level of its first heading.
  const groups: { start: number; level: number }[] = [];
  if (headings[0]?.start !== 0) groups.push({ start: 0, level: 0 });
  for (const { start, level } of headings) {
    const group = groups.at(-1);
    if (group && level >= group.level && text.slice(group.start, start).trim().length < SMALL_SECTION) continue;
    groups.push({ start, level });
  }

  const pieces: Piece[] = [];
  const path: Heading[] = [];
  let next = 0;
  groups.forEach(({ start }, i) => {
    const section = text.slice(start, groups[i + 1]?.start);
    for (const [from, to] of splitRanges(section, settings)) {
      // Chunks can overlap, but only within a section, so they never start further back than a heading already passed.
      for (; next < headings.length && headings[next]!.start <= start + from; next++) {
        while (path.length > 0 && path.at(-1)!.level >= headings[next]!.level) path.pop();
        path.push(headings[next]!);
      }
      pieces.push({ text: section.slice(from, to), headings: path.map(({ title }) => title) });
    }
  });
  return pieces;
}

/** What to embed for a chunk: the headings it is under, unless it starts with them, and then its text. */
export function textToEmbed({ text, headings }: Piece): string {
  const own = readHeading(text.split('\n', 1)[0]!.replace(/\r$/, ''));
  const above = own && own.title === headings.at(-1) ? headings.slice(0, -1) : headings;
  let line = '';
  for (const title of above.toReversed()) {
    const longer = line ? `${title} > ${line}` : title;
    if (longer.length > MAX_HEADINGS) break;
    line = longer;
  }
  return line ? `${line}\n\n${text}` : text;
}
