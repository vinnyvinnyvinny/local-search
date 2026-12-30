# Splitting at headings: design

**Status:** built, 29 December 2026, and on by default for new collections, because [the test](#results-29-december-2026) was passed.

## The problem

local-search cuts long text into chunks of up to 1,000 characters, ending at a paragraph or sentence where it can. It takes no notice of headings, so:

- A chunk can hold the end of one section and the start of another, and match neither well.
- A chunk loses its subject. "It can ask questions, list and export" is under "Read-only key" in local-graph's page, but nothing in those words says so.

## What would change

A new setting for each collection, on for new ones. Collections that already exist keep it off until you turn it on:

```json
PUT /collections/notes
{ "split_at_headings": true }
```

**With it on, for text longer than `chunk_size`:**

1. **A new chunk starts at each heading.** Sections longer than `chunk_size` are cut as they are now. Chunks only overlap within a section.
2. **Small sections are joined.** One under 200 characters goes with the next, unless the next is at a higher level. So a heading with nothing under it stays with what follows.
3. **Each chunk remembers the headings above it,** such as `local-graph > API key > Read-only key`. They count when searching, both by meaning and by words.

Results say where the text came from:

```json
{ "id": "graph-readme", "headings": ["local-graph", "API key", "Read-only key"], "chunk": "An app or AI agent that only looks things up can...", "score": 0.81 }
```

`chunk` is still exactly what was in your text. `headings` is empty when the text was split by length.

## What counts as a heading

Only Markdown headings: a line starting with one to six `#` and a space. Lines inside code blocks don't count.

Not included: underlined headings, numbered ones such as "2.1 Scope", lines in capitals, or bold lines. Guessing at those gets it wrong too often. In one long PDF, the document reader found only 504 of 734 numbered headings.

So **this won't help with PDFs or voice transcripts** unless something adds Markdown headings first.

## When headings can't be trusted

A `#` can also start a comment in a script, and some converters mark nearly every line as a heading. So local-search looks at each text first, and splits it by length, as now, if any of these is true:

- It has no headings.
- It starts with `#!`, as scripts do.
- Two headings of the same level are on lines next to each other, as comments often are.
- Every heading has a single `#`, and one after the first line has no blank line before or after it.
- More than half of the text is headings.

## What stays the same

- **Text no longer than `chunk_size` is never split,** as API.md says now.
- **Existing collections don't change.** Turning the setting on embeds that collection again in the background, as changing `chunk_size` does.
- **Text without headings** gives the same chunks, on or off.
- **`contains`** still needs each phrase to be within one chunk. It would also find words in the headings above it.

## Inside

- `chunker.ts`: finds the sections, then uses today's `splitText` on each. It returns each chunk with its headings.
- `store.ts`: a new column for the setting, and one for each chunk's headings, which the word index also covers. This raises the database version, so **older versions of local-search can't open the data afterwards**. The changelog must say so. Nothing is embedded again by updating.
- `worker.ts`: embeds the headings above a chunk, then its text. Very long lists of headings are cut to 200 characters, keeping the nearest.
- `transfer.ts`: exports the setting and the headings. Older exports still import, with the setting off. An export with the setting off should stay readable by older versions.
- The browser page, API.md and the kit's guide: the new setting, and headings above each chunk.
- Tests: headings in code blocks, no headings, a first section with no heading, skipped levels, very long headings, small sections, changing the setting while text waits, export and import both ways, and opening data from every earlier release.

## Costs

- **More chunks, so more time to embed.** For the 12 test pages, roughly 290 instead of 230, or a quarter more.
- **One more setting** to explain.
- **A few headings will be misjudged,** either way. The setting can be turned off for a collection.

## Results, 29 December 2026

40 questions about 12 pages of local-ai-kit's documentation, 159,000 characters. The questions and pass mark were fixed first. An answer is right if the text returned contains it, not only if the page is the right one.

| | 0.10.0 | With headings |
|---|---|---|
| Right text in the first result | 15 | 27 |
| ... for 20 answers that need their heading to make sense | 3 | 13 |
| ... for 20 that stand on their own | 12 | 14 |
| Right text in the first three results | 21 | 28 |
| Chunks | 218 | 280 |

Splitting at headings without embedding them gave 20 in the first result, so both halves help. These pages are tidy Markdown with many headings, so other text may gain less.
