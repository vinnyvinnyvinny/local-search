# API reference

Base URL: `http://localhost:9878`

Bodies are JSON. Errors look like `{ "error": "What went wrong", "code": "unknown_collection" }`. The message is for people, and `code` is for your app. Misspelt field names are refused, not ignored.

| Status | `code` | Meaning |
|---|---|---|
| `400` | `invalid_request` | Something in the request is wrong |
| `401` | `invalid_api_key` | The service has a key, and the request didn't send it. Every request except `GET /` and `GET /health` needs it, as `Authorization: Bearer YOUR_KEY` |
| `403` | `forbidden` | The `Host` or `Origin` isn't allowed: see `ALLOWED_HOSTS` |
| `403` | `read_only_key` | The request would change something, and was sent with the `READ_API_KEY`: see [Read-only key](README.md#read-only-key). Or with an app's key, to a collection that it can only read |
| `403` | `collection_not_allowed` | The app's key doesn't cover that collection, which may or may not exist: see [Keys for some collections](README.md#keys-for-some-collections) |
| `404` | `unknown_collection`, `unknown_document`, `not_found` | No such collection, document or address |
| `409` | `collection_exists`, `import_in_progress`, `not_embedded` | The collection already exists, another import is running, or the document has no embeddings yet |
| `413` | `file_too_large` for an import, otherwise `invalid_request` | The request is too large |
| `500` | `internal_error` | Something else went wrong. The service's log says more |
| `503` | `model_not_downloaded`, `embed_unavailable` | local-embed has no model yet, can't be reached, or refused the key. Try again later |

## What stays the same

**This is the promise from version 1.0.0 on.** Until then, a new version can still change anything here, and the [changelog](CHANGELOG.md) says so.

Anything that would break an app written for 1.0.0 waits for 2.0.0. That covers:

- **Requests:** their addresses, fields, defaults and limits. A limit can go up, but not down.
- **Answers:** their fields and what they mean, and the statuses and codes in the table above.
- **Settings:** the names and defaults in the README's [Settings](README.md#settings), port 9878, and the `/data` folder in the Docker image.
- **Your data:** a new version opens what any older one stored, and imports any older one's exported files. If embeddings have to be made again, it does that by itself.

**Versions such as 1.1.0 can add things,** so write your app to allow for them:

- Answers can have new fields. Ignore any you don't know.
- Requests can have new optional fields, and there can be new addresses.

**These can change at any time:**

- The wording of error messages. Go by `code`.
- The browser page, the logs, speed and memory use.
- The database file itself. Use the API or an export to read your data, not the file.
- **The order of search results, and the scores.** They can improve, and a new local-embed or model changes them too. Don't rely on an exact score.
- Exactly where long text is split into chunks.
- Where documents are on [the map](#get-collectionsnamemap).

**Going back to an older version isn't promised.** It may refuse to open data that a newer one has used. Export your collections before updating if you may want to go back.

## Collections

A collection is a separate set of documents. It is created when first used. Names can have up to 100 letters, numbers, dots, dashes and underscores.

### GET /collections

Answers `{ "collections": [ … ] }`, with each collection as below.

With an app's key, only the collections that it can read are listed.

### GET /collections/:name

```json
{ "name": "notes", "chunk_size": 1000, "chunk_overlap": 150, "split_at_headings": true, "documents": 3, "chunks": 3, "waiting": 0, "failed": 0 }
```

- `waiting`: documents still to be embedded.
- `failed`: documents that local-embed couldn't embed after three tries. `failed_ids` then lists up to 20. They are tried again when sent again, or when the service restarts.

### PUT /collections/:name

Sets how text is split into chunks. Creates the collection if needed.

```json
{ "chunk_size": 1000, "chunk_overlap": 150, "split_at_headings": true }
```

| Field | Default | Allowed |
|---|---|---|
| `chunk_size` | 1,000 characters | 200 to 8,000 |
| `chunk_overlap` | 150 characters | 0 to half of `chunk_size` |
| `split_at_headings` | `true` | `true` or `false`. It is `false` for collections made before 0.11, until you change it |

Text no longer than `chunk_size` is one chunk. Longer text is split at a paragraph or sentence where possible.

**With `split_at_headings`, a chunk also starts at each Markdown heading** (`#` to `######`), and keeps the headings above it, which count when searching. Sections under 200 characters are joined to the next. If a text has no such headings, or they don't look like real ones, such as comments in a script, it is split by length alone. Numbered headings, and lines in bold or capitals, don't count.

A change splits and embeds every document again, in the background. The old chunks stay searchable until the new ones are ready.

### DELETE /collections/:name

Deletes a collection and everything in it. Answers `204`.

## Documents

### PUT /collections/:name/documents

Adds documents, or replaces those with the same `id`.

```json
{
  "documents": [
    { "id": "bins", "text": "Bins go out on Tuesday evening.", "labels": { "area": "home", "tags": ["weekly"] } }
  ],
  "wait": false
}
```

- `id`: text of 1 to 512 characters. Capitals and spaces matter.
- `text`: can't be empty.
- `labels` (optional): text, numbers, true or false, or lists of those.
- `wait` (optional): answer once these documents are searchable, or after 30 seconds.

```json
{ "documents": 1, "queued": 1, "searchable": false }
```

The status is `200` if they are all searchable, and `202` if not yet. `queued` counts documents with new text. Unchanged text isn't embedded again, and new labels apply at once.

### DELETE /collections/:name/documents/:id

Answers `204`. Encode special characters in the id, as in any web address.

## Looking at what is stored

The browser page's Documents and Map tabs use these. None of them needs local-embed.

### POST /collections/:name/documents/list

Lists documents in order of id, including ones that can't be searched yet. Everything in the body is optional.

```json
{ "match": "tuesday", "state": "ready", "filter": { "area": "home" }, "limit": 100, "after": "bins" }
```

- `match`: part of the id or the text. Ignores capitals in English letters only.
- `state`: `ready`, `waiting` (to be embedded) or `failed`.
- `filter`: works as for a search.
- `limit`: 1 to 1,000. The default is 100.
- `after`: to go on from an earlier answer, send its `next`.

```json
{ "complete": false, "stopped_by": "limit", "next": "bins", "total": 3, "documents": [
  { "id": "bins", "state": "ready", "characters": 31, "chunks": 1, "labels": { "area": "home" }, "start": "Bins go out on Tuesday evening." }
] }
```

- `total`: how many match, on all pages together.
- `start`: the first 200 characters of the text.
- `problem`: why the last try at embedding it went wrong, if it did. A restart forgets this, and tries again.

### GET /collections/:name/documents/:id

One document, with the chunks that searches look at. Add `?embeddings=true` for each chunk's `embedding`, as a list of numbers.

```json
{ "id": "bins", "state": "ready", "characters": 31, "labels": { "area": "home" }, "text": "Bins go out on Tuesday evening.",
  "model": "nomic-embed-text-v1.5", "dimensions": 768, "chunks": [ { "headings": [], "text": "Bins go out on Tuesday evening." } ] }
```

While new text is waiting, `chunks` can still be those of the old text, because searches use them until the new ones are ready.

### POST /collections/:name/similar

The documents closest in meaning to one chunk of a stored document. Chunks are counted from 0, which is the default.

```json
{ "id": "bins", "chunk": 0, "limit": 5 }
```

Answers as a search does, without `words`. The document itself is left out.

### GET /collections/:name/map

A flat picture of the embeddings, with documents of similar meaning usually close together. It has up to 2,000 documents, taken evenly from all of them if there are more.

```json
{ "complete": true, "kept": 0.16, "points": [ { "id": "bins", "x": 0.2113, "y": -0.0841, "labels": { "area": "home" } } ] }
```

`kept` is how much of the embeddings' differences the picture shows, from 0 to 1. It is often low, so use `similar` to find what is really close.

## Searching

### POST /collections/:name/search

```json
{ "query": "When do I put the rubbish out?", "filter": { "area": "home" }, "ids": ["bins", "boiler"], "contains": ["Tuesday"], "words_weight": 0.2, "limit": 5 }
```

- `filter` (optional): every label given must match. In lists, one item in common is enough.
- `ids` (optional): look only at these documents.
- `contains` (optional): up to 20 exact names or phrases. A document must have all of them, each within one chunk or one chunk's headings.
- `words_weight` (optional): how much matching words count, from 0 to 1. 0 goes by meaning alone. The default is the service's `SEARCH_WORDS_WEIGHT` setting, or 0.2 if that isn't set.
- `limit` (optional): 1 to 1,000. The default is 5.

```json
{ "complete": true, "results": [
  { "id": "bins", "headings": [], "chunk": "Bins go out on Tuesday evening.", "score": 0.7812, "words": 0.1034, "labels": { "area": "home", "tags": ["weekly"] } }
] }
```

- `headings`: the headings the chunk starts under, outermost first, such as `["Handbook", "Holidays"]`. Empty if the text wasn't [split at headings](#put-collectionsname).
- `score`: how close the meaning is.
- `words`: how much of the question's wording the chunk and its headings have, from 0 to 1. Words that few chunks have count for more.

Each document appears once, with its best chunk. Results are in order of `score + words_weight × words²`, so the first doesn't always have the highest `score`.

Matching ignores capitals and accents, and only finds whole words: `zoe` finds `Zoë`, but `bin` doesn't find `bins`. Punctuation separates words, so in `contains`, `87-AX2` means `87` followed by `AX2`. Chinese, Japanese and Thai are written without spaces, so words in them are rarely matched. Only the first 100 different words of a question count.

**`complete` says whether you have every match.** If it is `false`, `stopped_by` says what to do about first:

| `stopped_by` | Why some may be missing | What to do |
|---|---|---|
| `waiting` | The collection has text that is still being embedded | Ask again soon |
| `limit` | `limit` left some out | Raise `limit`, if you want them |
| `failed` | Some documents couldn't be embedded | See `failed_ids` in [the collection](#get-collectionsname) |

There is no minimum score, so without `filter`, `ids` or `contains`, every searchable document is a match. If you only want the best few, `"stopped_by": "limit"` is normal.

### POST /collections/:name/check

Finds entries that may already say the same thing as a new text.

```json
{ "text": "The bins are collected on Tuesdays", "filter": { "area": "home" }, "limit": 5, "shared_words_weight": 0.15 }
```

`filter`, `ids`, `limit`, `complete` and `stopped_by` work as for a search. The text must fit in one chunk.

```json
{ "complete": true, "matches": [
  { "id": "bins", "headings": [], "chunk": "Bins go out on Tuesday evening.", "exact": false, "score": 0.8421, "shared_words": 0.5, "labels": { "area": "home" } }
] }
```

- `exact`: the whole document has the same text, ignoring capitals and spacing. These come first, and are found even while waiting to be embedded.
- `score`: how close the meaning is.
- `shared_words`: how many words they have in common, from 0 to 1, leaving out common English words.

Other matches are in order of `score + shared_words_weight × shared_words`. `shared_words_weight` (optional) is 0 to 1. The default is the service's `SEARCH_SHARED_WORDS_WEIGHT` setting, or 0.15 if that isn't set. Use 0 to go by meaning alone, or more if the exact words matter in your text. It changes only the order, and so which matches fit within `limit`: the numbers returned stay the same. Only the 200 documents closest in meaning are considered, or just over `limit` if that is higher.

## Export and import

### GET /collections/:name/export

Downloads the collection as it is at that moment, with one line of JSON for each document. Add `?embeddings=false` for a much smaller file, which is embedded again when imported.

### POST /collections/:name/import

Send an exported file as the body. The name doesn't have to be the one it was exported from.

| Address | If the collection exists |
|---|---|
| `/collections/notes/import` | Refuse, with `409` |
| `/collections/notes/import?mode=merge` | Add the file's documents, replacing those with the same id. Keep the rest, and the collection's chunk settings |
| `/collections/notes/import?mode=replace` | Swap everything for what is in the file |

```json
{ "documents": 3, "embeddings": "reused", "waiting": 0 }
```

`embeddings` is `reused` if a sample of 10 chunks gave the same embeddings here, and `rebuilding` if everything in the file is being embedded again. Any document edited in the file is embedded again either way. A damaged or incomplete file is refused, and changes nothing.

## GET /access

```json
{ "access": "read_only" }
```

`read_only` if the request was sent with the `READ_API_KEY`, and `read_write` if it can also make changes, including when the service has no key.

With an app's key, `collections` says what it can use, and `access` is the most that it can do in any of them. A name that ends in `*` covers every name that starts that way:

```json
{ "access": "read_write", "collections": [ { "name": "recipes", "access": "read_write" }, { "name": "work-*", "access": "read_only" } ] }
```

## GET /health

```json
{ "status": "ok", "version": "0.11.0", "model_ready": true, "waiting": 0 }
```

`model_ready` says whether local-embed can be used. `waiting` counts documents to be embedded in all collections. `status` is `ok` either way.
