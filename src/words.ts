// Common English words say little about whether two texts mean the same. Other
// languages keep theirs, which only makes the small bonus for shared words less exact.
const COMMON = new Set(
  ('the a an and or of to in on at for with is was are were be been her his she he they them their it its this that ' +
    'as by from has have had about who what when where which but not very also just after before into over than then ' +
    'there would will can could you your our out').split(' '),
);

/** The words of a text that say something about its meaning. */
export function words(text: string): Set<string> {
  return new Set((text.toLowerCase().match(/[\p{L}\p{N}]{2,}/gu) ?? []).filter(word => !COMMON.has(word)));
}

/** The words of a text to look up in the word index, which ignores capitals and accents itself. */
export function indexWords(text: string): string[] {
  return (text.toLowerCase().match(/[\p{L}\p{N}\p{M}]+/gu) ?? []).filter(word => /[\p{L}\p{N}]/u.test(word));
}

/** How many words two texts share, from 0 to 1, as a part of the shorter one. */
export function sharedWords(a: Set<string>, b: Set<string>): number {
  let shared = 0;
  for (const word of a) if (b.has(word)) shared++;
  return shared / Math.max(1, Math.min(a.size, b.size));
}
