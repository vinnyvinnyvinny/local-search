# local-search: design

**Status:** approved 27 December 2026. The first version is built. No code until this is approved.

## Summary

A small service that stores text and finds it by meaning. An app sends it documents, then asks questions in plain language. It never handles an embedding.

It would be the fourth service in local-ai-kit. Today, local-embed turns text into embeddings, but each app still has to store, update and search them itself.

**Aim:** search by meaning in any app, with one line in its compose file and two requests.

## What the first version does

| Request | What it does |
|---|---|
| `PUT /collections/:name/documents` | Add or replace documents |
| `POST /collections/:name/search` | Find the best matches for a question |
| `POST /collections/:name/check` | Find entries that may already say the same thing |
| `GET /collections/:name` | Show settings, the number of documents, and how many are waiting to be embedded |
| `GET /collections` | List every collection |
| `PUT /collections/:name` | Change how a collection is split into chunks |
| `GET /collections/:name/export` | Download everything in a collection |
| `POST /collections/:name/import` | Load an exported file |
| `DELETE /collections/:name/documents/:id` | Remove one document |
| `DELETE /collections/:name` | Remove a collection |
| `GET /health` | Show whether it is ready |

A collection is a separate set of documents, such as `notes` or `recipes`. It is created when first used.

**Add**

```json
{ "documents": [
  { "id": "bins", "text": "Bins go out on Tuesday evening.", "labels": { "area": "home", "tags": ["weekly", "chores"] } }
] }
```

**Search.** Only `query` is required.

```json
{ "query": "When do I put the rubbish out?", "filter": { "area": "home" }, "ids": ["bins", "boiler"], "limit": 5 }
```

- `filter`: every label given must match. If a label holds a list, one matching item is enough.
- `ids`: search only these documents. This lets an app rank a list it already has.

**Answer** (the score is an example)

```json
{ "complete": true, "results": [
  { "id": "bins", "chunk": "Bins go out on Tuesday evening.", "score": 0.78, "labels": { "area": "home", "tags": ["weekly", "chores"] } }
] }
```

`complete` is `false` while some documents are still waiting to be embedded. (Since 0.5, also if `limit` left some out: `stopped_by` says which.) There is no built-in score cut-off, because a good value depends on the content.

### Check: "do I already have this?"

Send new text before saving it, and see the closest existing entries. `filter`, `ids` and `limit` work as they do for search.

```json
{ "text": "The bins are collected on Tuesdays", "filter": { "area": "home" }, "shared_words_weight": 0.15 }
```

```json
{ "complete": true, "matches": [
  { "id": "bins", "chunk": "Bins go out on Tuesday evening.", "exact": false, "score": 0.84, "shared_words": 0.5 }
] }
```

- **It suggests, and the app decides.** "Moved in 2019" and "moved in 2021" score as close. The README should show how to pick a cut-off, and how to have a person or a language model judge close matches.
- **Order:** by meaning, plus a small bonus for words in common, as in the version this is based on. Both numbers are returned. A request can set the size of the bonus with `shared_words_weight`, from 0 (meaning alone) to 1. `SEARCH_SHARED_WORDS_WEIGHT` sets the default for the whole service, which is otherwise 0.15.
- **Length:** the text must fit in one chunk. This is for facts and short entries, not for comparing whole documents.
- **New documents:** identical text is found even while it waits to be embedded. For near matches, an app that saves and checks in a loop can add `"wait": true` to its `PUT`, which then answers once those documents are searchable, or after 30 seconds with `202`.

It uses the embeddings already stored for search. That version uses a different local-embed setting (`classification`) and removes the person's name first, so results will differ. The test on real data covers this.

### Chunk settings

Each collection has its own, set before adding documents or changed later:

```json
{ "chunk_size": 1000, "chunk_overlap": 150 }
```

| Setting | Default | Allowed |
|---|---|---|
| `chunk_size` | 1,000 characters | 200 to 8,000 |
| `chunk_overlap` | 150 characters | 0 to half of `chunk_size` |

Smaller chunks point to a more exact place, but carry less context. Larger ones suit text that only makes sense as a whole. A document shorter than `chunk_size` is never split.

A third setting, `split_at_headings`, came in 0.11: see [DESIGN-headings.md](DESIGN-headings.md).

Changing any of them splits and embeds the collection again. Searches use the old chunks until each document's new ones are ready. If a chunk is still too long for local-embed, which counts tokens instead of characters, it is split further.

### Export and import

For moving to another computer, making backups, or leaving for another tool.

**The export** is a text file with one JSON object per line. The first line holds the format version, chunk settings and embedding model. Each line after that is one document: its ID, text, labels, chunks and embeddings. Adding `?embeddings=false` makes a much smaller file, which is embedded again on import. Documents still waiting are included without embeddings. **The file contains the full text, unencrypted.**

**An import is checked before anything changes:**

1. Read the whole file. If it is damaged, incomplete or from an unknown version, refuse it and change nothing.
2. Take 10 chunks spread through the file, embed their text here, and compare the results with the embeddings in the file.
3. **If they match,** use the file's embeddings, so the import is quick. **If any don't,** import the text and labels, and embed everything from the file again in the background.
4. If a document's text no longer matches its own checksum, for example because someone edited the file, embed that document again.

The answer says which happened, for example `"embeddings": "reused"` or `"embeddings": "rebuilding"`.

"Match" means very nearly equal, not identical, because different processors may give slightly different numbers. The exact limit needs testing on two kinds of processor.

**If the collection already exists,** the import is refused unless the app chooses:

- `?mode=merge`: add the file's documents, replacing any with the same ID. Documents that aren't in the file stay as they are. If the chunk settings differ, the collection's own are used and the imported documents are embedded again.
- `?mode=replace`: swap the whole collection for the file's.

### Not in the first version

- Reading PDFs or web pages. Apps send plain text.
- Matching exact words, names or codes. Search by meaning can miss these, so it is the most likely next addition.
- Writing answers. It finds text and does not generate any.
- Logins. As with the other services, only the app or this computer can connect by default. **Filters are not a security barrier.** Since 0.9.0, [keys for some collections](README.md#keys-for-some-collections) are.

## How it works

**Adding is quick, and embedding happens in the background.** Embedding is by far the slowest step: see [Speed and size](#speed-and-size). So a `PUT` saves the text and answers `202` straight away, then a queue does the rest:

1. Split the text into chunks of about 1,000 characters with a small overlap, breaking between paragraphs or sentences where possible.
2. Embed one chunk at a time, so that a search never waits behind a long batch. New documents go ahead of rebuilds.
3. Once every chunk of the document is ready, replace its old chunks with the new ones in a single step.

So when a document is edited, searches keep finding its old text until the new text is fully ready, usually a few seconds later. They never see a mixture of the two, or find the document missing. A brand new document appears once it is ready.

The queue is stored on disk, so it carries on after a restart or if local-embed is unavailable. Unchanged text is not embedded again, and changing only labels takes effect at once.

**Searching** embeds the question, narrows by `ids` and `filter`, then compares it with every remaining chunk. Each document appears once, with its best chunk. If local-embed is unavailable, search and check answer `503`.

**Changed embeddings are noticed automatically.** A model name is not enough to go on: local-embed's changelog says a new version can change embeddings while the model stays the same. So local-search embeds a fixed sentence when it starts, and again whenever local-embed's version or model changes. If the result differs from the stored one, by the same test as an import, every chunk goes back in the queue. Old and new embeddings can't be compared with each other, so searches then cover only the chunks already redone, with `complete: false`.

**Storage** is one SQLite file holding documents, chunks, embeddings and the queue. Embeddings are also kept in memory for searching.

## Speed and size

Measured on this computer (a two-core i3 laptop) **while a transcription was running**, so expect better when it is idle. Measure again before publishing any figures.

| Step | Time |
|---|---|
| Embed a 300-character chunk | 0.5 seconds |
| Embed a 1,200-character chunk | 1.9 seconds |
| Compare a question with 100,000 chunks | about 0.25 seconds, using 307 MB of memory |

So searching is fast, and **the time to embed is the real limit**. At roughly 1.6 seconds for a 1,000-character chunk, first-time loading, or a full rebuild, would take about:

| Chunks | Time |
|---|---|
| 1,400 | 40 minutes |
| 10,000 | 4 to 5 hours |
| 100,000 | 2 days |

I suggest describing it as suitable for up to about 10,000 chunks on a laptop, and more on a faster computer. No index beyond a plain comparison is needed at these sizes. An export of 10,000 chunks would be roughly 50 MB with embeddings.

## Fitting in with the kit

- **Browser page:** like the other services, it has one for trying it out.
- **Built like the others:** TypeScript, Fastify and Vitest, with the same access rules, and logs that never contain document text or questions.
- **Address:** `http://local-search:9878`. Port 9878 is free between local-embed and local-speak.
- **Setup:** `search/compose.yaml` includes local-embed, so an app adds one `include` line. It can use a local-embed that is already running instead.
- **Backups matter more here.** The other services mostly keep models that can be downloaded again. This one holds an app's data, and `docker compose down -v` would delete it. The README must say so clearly, and show how to back up with an export.

## Testing it on real data

Load a **copy** of roughly 1,400 notes and contact entries from an existing personal assistant, which has a search and a duplicate check of its own. Nothing in the assistant changes.

1. Write 30 real questions, each with the entry that should be found, before looking at any results.
2. Compare how often the right entry is in the top 5, for local-search and for the assistant's current search by meaning.
3. Take 30 facts that the assistant already has, reworded, and 30 that are new. Compare how well `check` and its own duplicate check tell them apart.
4. Export, then import into an empty copy. Search results must be the same. Repeat with altered embeddings, which must cause a rebuild.
5. Run the search questions through Meilisearch with local-embed, if the two work together. That has not been checked yet.

**Carry on if** local-search does at least as well as the assistant's current search, and is simpler to set up than Meilisearch or finds more. **Otherwise stop**, and add a compose file for the existing engine to the kit instead.

If only `check` falls short, try storing a second embedding for each chunk with the `classification` setting. That doubles the embedding time, so it would be optional for each collection.

Whether the assistant switches is a separate decision, for later.

### Results, 27 December 2026

**The test was passed, so carry on.** It used 1,396 entries, with the same text for each: the first 3,000 characters of a note.

| 30 questions | Right entry first | In the top 5 |
|---|---|---|
| local-search | 27 | 29 |
| The assistant's current search | 26 | 28 |
| Meilisearch 1.60.2, meaning and words | 21 | 26 |
| Meilisearch 1.60.2, meaning only | 20 | 25 |

| 60 facts, half already recorded | Right, with the best cut-off for each |
|---|---|
| local-search `check` | 57 |
| The assistant's duplicate check | 56 |

- The differences between local-search and the assistant are too small to mean much. The questions and facts were written by Claude, not taken from real use.
- Meilisearch needed an experimental setting to reach local-embed. It also refused to use local-embed's separate modes for questions and documents, so it used the document mode for both.
- Meilisearch was given one embedding for each entry, as the assistant has, and not split into chunks.
- The full export was 10 MB and took half a second. Importing it took 12 seconds, and two searches gave identical results from both copies. Altered embeddings caused a rebuild.
- A search took 0.11 to 0.17 seconds with 1,979 chunks.

## Order of work

1. Store, search and delete, with chunk settings, the background queue and the check for changed embeddings.
2. `check`, then export and import.
3. The test on real data, and the decision to carry on or stop.
4. README, Docker image, and `search/` in local-ai-kit.

## Decisions, all agreed

| Question | Suggestion |
|---|---|
| Is it right for `PUT` to answer before the text can be searched? | Yes. Waiting could take minutes for a large batch. |
| During a rebuild, give partial results or refuse searches? | Partial results, marked `complete: false`. A rebuild can take hours. |
| Test against Meilisearch before or after building? | After, on the same questions. Before is cheaper if you would be happy to use it. |
| Is `local-search` the right name? | Yes. It matches the others. |
| Refuse an import into a collection that already exists, unless told to merge or replace? | Yes. It avoids overwriting data by accident. |
| Export one collection at a time, or everything at once? | One at a time to start with. It keeps the checks and merging simple. |
