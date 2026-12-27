# Exact names and words: design

**Status:** approved and built, 27 December 2026. Words count by default, because [the second test](#results-27-december-2026) was passed.

## Summary

local-search finds text by meaning, so it can miss names, codes and part numbers. This adds two things to `POST /collections/:name/search`:

1. **Words count towards the order.** Results that contain the question's rarer words move up. On by default.
2. **`contains`:** return only documents with an exact name or phrase.

It needs no new service, dependency or model, and stored text is not embedded again.

## Requests

```json
{ "query": "When was the boiler with part 87-AX2 serviced?", "words_weight": 0.2 }
```

```json
{ "query": "holiday plans", "contains": ["Sam Jones"] }
```

| Field | Default | What it does |
|---|---|---|
| `words_weight` | `0.2` | How much matching words count, from 0 to 1. 0 goes by meaning alone, as now |
| `contains` | none | Names or phrases that must all appear in the document |

`SEARCH_WORDS_WEIGHT` sets the default weight for the whole service.

Each result gains one number, `words`:

```json
{ "id": "boiler", "chunk": "…", "score": 0.61, "words": 0.83, "labels": {} }
```

- `score` is still closeness in meaning, so existing cut-offs keep working.
- `words` is how much of the question's wording the chunk contains, from 0 to 1. Rare words count for more.
- **Results are in order of `score + words_weight × words²`,** so the first no longer always has the highest `score`.

### How words match

- Capitals and accents are ignored: `zoe` finds `Zoë`.
- Only whole words match: `Sam` does not find `Samuel`, and `bin` does not find `bins`.
- Punctuation separates words, so `87-AX2` is `87` then `AX2`. In `contains`, they must be next to each other and in that order.
- There is no list of common words to ignore. A word found in nearly every chunk counts for almost nothing, in any language.

## Why this way of combining them

Tested on 1,396 entries from a personal assistant, using their existing embeddings. Each cell shows: right entry first / right entry in the top 5.

| Order by | 100 names | 60 questions with a name | 60 codes | 20 reworded questions |
|---|---|---|---|---|
| Meaning alone (now) | 79 / 89 | 42 / 49 | 1 / 9 | 5 / 14 |
| Words alone | 97 / 98 | 36 / 48 | 57 / 59 | 3 / 5 |
| Rank fusion, the usual method | 91 / 98 | 53 / 58 | 39 / 52 | 4 / 9 |
| Meaning + 0.15 × words | 96 / 99 | 54 / 59 | 55 / 60 | 5 / 12 |
| **Meaning + 0.2 × words²** | **96 / 99** | **52 / 57** | **56 / 60** | **4 / 14** |

- Codes are the biggest gain. Meaning alone almost never finds them.
- Rank fusion helps with names, but pushes good matches in meaning out of the top 5.
- Squaring keeps a few shared words from outweighing meaning, while a full match still counts.

**Limits of this test:**
- For the first three groups, "right" only means that the entry contains the name or code, not that it answers the question.
- Claude wrote the reworded questions, and 20 is few.
- The weight was chosen on the same questions it is reported on.
- Every entry was a single chunk.

So the default was [tested again](#results-27-december-2026) on new questions.

## How it works

- **Index:** a word index over `chunks`, using FTS5, which is part of the SQLite in Node.js 24. Database triggers keep it in step when chunks are added or deleted.
- **Searching:**
  1. Look up which chunks contain each word of the question. Only the first 100 different words are used.
  2. Work out how rare each word is within the collection.
  3. Score every chunk in scope by meaning and words together. Each document appears once, with its best chunk.
- **`contains`** narrows the documents before scoring, like `filter`. Each phrase must be within one chunk, though different phrases can be in different chunks.

| Chunks | Build the index | Look up a 14-word question | Extra disk space |
|---|---|---|---|
| 1,396 | 11 ms | 5 ms | 0.3 MB |
| 9,772 | 90 ms | 31 ms | 1.9 MB |
| 97,720 | 1.2 seconds | 158 ms | 18 MB |

These are lookups only, on the development computer. Embedding the question takes extra time, as it does now.

## Updating

- This would be **0.2.0**, because the order of results changes. `words_weight: 0` keeps the old order.
- The index is built once, at the first start.
- **Going back to 0.1 won't work with the same data,** because the older version refuses a newer database. The changelog should say to export first.
- Exports keep the same format, and 0.1 exports can still be imported.
- `check` stays as it is, so its cut-offs still hold.

## Not included

- **New documents before they are embedded.** They can't be found by word until then, usually a few seconds. `complete: false` already shows this.
- **Searching while local-embed is unavailable.** It still answers `503`.
- **Spelling mistakes and parts of words.**
- **Chinese, Japanese and Thai words.** They are written without spaces, so this index would treat a whole phrase as one word. Meaning still works as now.
- **Nicknames.** local-search can't know that "Mum" is a particular person. An app can put both names in the text.
- **A limit on results per person, and leaving names out when ranking.** The assistant does both, but they depend on knowing which words are names.

## Testing

1. Automated tests for matching rules, `contains`, both weights, deletes, imports, rebuilds and opening a 0.1 database.
2. New questions, written before seeing any results: 30 reworded, 30 with a name and a specific answer, and 20 codes. Include documents of several chunks, where the name appears only in the first.
3. **Keep 0.2 as the default if** names and codes improve, and reworded questions lose no more than one right answer from the top 5. Otherwise make the default 0, so that apps choose to turn it on.

### Results, 27 December 2026

**The test was passed, so words count by default.** It used the same 1,396 entries, split into 1,979 chunks, and new questions written before the feature was built. Each cell shows: right entry first / right entry in the top 5.

| Questions | Meaning alone | With words, at 0.2 |
|---|---|---|
| 30 reworded | 20 / 27 | 21 / 27 |
| 30 with a name and a specific answer | 21 / 24 | 22 / 28 |
| 20 codes | 0 / 2 | 14 / 18 |

- Claude wrote the questions, after seeing the start of each entry. Most of the codes were parts of ids and timestamps, not product codes.
- **Long documents that give a name only at the start are not helped.** In a separate test with 8 made-up people, each had one long document, with the answer in a later chunk than the name, and three short ones that mention them. The long one came fourth every time, with or without words. An app can avoid this by repeating the name in each part of a long text.
- A search took about 20 ms, not counting the time to embed the question.

## Order of work

1. Index, and the update from 0.1.
2. `words_weight` and `words`, then `contains`.
3. The test on new questions, which settles the default.
4. API.md, README, the browser page, and release 0.2.0. Then update local-ai-kit.

## Decisions, all agreed

| Question | Decision |
|---|---|
| Should words count by default? | Yes, as the test was passed. Most apps would not know to turn it on. |
| Is `contains` needed as well? | Yes. A higher place in the order can't promise that a name is there. |
