# Changelog

## 0.12.0

- Before a new version changes how the data is stored, it now saves a copy next to it, in the same volume. If it can't, it changes nothing and doesn't start. The log says where the copy is, so that you can delete it.
- In local-ai-kit, the kit's keys are only sent to its own local-embed. If you use another with a key, set `SEARCH_EMBED_API_KEY`.
- **If other devices can connect, the service now needs a key to start.** That is with `BIND_ADDRESS=0.0.0.0`, and the new `docker-compose.yml`. To let anyone who can connect do everything, as before, set `API_KEY=open`.
- Without a key, the log now says so if other devices may be able to connect.
- In [local-ai-kit](https://github.com/vinnyvinnyvinny/local-ai-kit), a main key that was left empty no longer turns off the shared one. Only `open` does.

## 0.11.0

**Export your collections before updating if you may want to go back: earlier versions can't open the data afterwards.**

- Long text with Markdown headings is now split at them, in new collections. Each chunk keeps the headings above it, which count when searching. In [a test on 40 questions](DESIGN-headings.md#results-29-december-2026), the right text came first for 27, up from 15. It makes more chunks, so embedding takes longer: about a quarter more in that test.
- Text without headings, or whose headings don't look like real ones, is split by length as before.
- **Collections you already have don't change,** and nothing is embedded again by updating. To split one at its headings, send `{ "split_at_headings": true }` to `PUT /collections/NAME`. To go back, send `false`.
- Answers have a new field, `headings`, for each chunk.
- Files exported by earlier versions import as before, and stay split by length.
- **`APP_KEYS`, the old name of `COLLECTION_KEYS`, no longer works.** If you still use it, the service doesn't start, and the log says what to rename. Only 0.9.0 ever used that name on its own.

## 0.10.0

- `APP_KEYS` is now called `COLLECTION_KEYS`, as it says what the keys open. The old name still works. With Docker, download the new `docker-compose.yml` before using the new name: older ones don't pass it on, which can leave the service open.
- A list that local-graph and local-search share can now give an app different access in each: `graph/recipes:read` only counts in local-graph, and `search/recipes:write` only in local-search. Without either, it counts in both, as before.

## 0.9.0

- Keys that only open some collections. `APP_KEYS` lists your apps, each with its own key and the collections it can read or change: see [Keys for some collections](README.md#keys-for-some-collections). With Docker, download the new `docker-compose.yml`: older ones don't pass it on.
- With such a key, `GET /collections` lists only what it can read, `GET /access` says what it can use, and anything else answers `403`, with the new code `collection_not_allowed`. The other keys work as before.
- The log names the app whose request was slow or refused.

## 0.8.0

- In [local-ai-kit](https://github.com/vinnyvinnyvinny/local-ai-kit), the keys that all the tools share now work here even if this tool has its own. Before, its own replaced them. Outside the kit, nothing changes.

## 0.7.0

- `READ_API_KEY` now works without `API_KEY`. Every request then needs it, and nobody can make changes. Before, the service refused to start.
- `EMBED_READ_API_KEY` is local-embed's read-only key, for when that is the only one it has.

## 0.6.0

- An optional read-only key. Set `READ_API_KEY` as well as `API_KEY`, and give it to apps that should only read. With Docker, download the new `docker-compose.yml`: older ones don't pass it on. `GET /access` says which kind of key was sent.
- The browser page shows what is stored: a list of documents with their state, each one's chunks and embeddings, and a map of them all. It also says where a document comes for a question, and why embedding one failed.
- New requests for the same: `documents/list`, `documents/:id`, `similar` and `map`. See [API.md](API.md#looking-at-what-is-stored).

## 0.5.0

**Check your app before updating: `complete` has a new meaning, and `more` is gone.**

- `complete` is now `true` only if an answer has every match, as in local-graph. Before, it was also `true` when `limit` had left some out.
- When it is `false`, the new `stopped_by` says why: `waiting`, `limit` or `failed`. **If your app waits until `complete` is `true`, wait while `stopped_by` is `waiting` instead.** Otherwise it could wait for ever.
- `more` is removed. Use `stopped_by`, which is `limit` instead.
- Errors have a fixed `code` as well as a message.
- Requests that say they are JSON but are empty, such as deletes from some HTTP helpers, are no longer refused for that.

Stored text isn't embedded again.

## 0.4.0

- `limit` can be up to 1,000 in searches and checks, instead of 100. The default is still 5.
- Searches and checks answer with `more`, which is `true` if `limit` left out other documents.

## 0.3.0

- An optional API key. Set `API_KEY`, and every request except `GET /health` and the browser page must send it, as `Authorization: Bearer YOUR_KEY`. The page asks for it. With Docker, download the new `docker-compose.yml`: older ones don't pass the key on, so the service would stay open.
- `EMBED_API_KEY` is the key for local-embed, if it has one.
- `docker-compose.yml` now starts local-embed 1.3.0, which makes the same embeddings.

## 0.2.0

- Searches count matching words as well as meaning, so names, codes and part numbers are found far more often. **This changes the order of results.** `score` means the same as before, but the first result no longer always has the highest. For the old order, set `SEARCH_WORDS_WEIGHT=0`, or `words_weight` in a request.
- `contains` limits a search to documents with an exact name or phrase.
- Results have a new number, `words`.

Stored text isn't embedded again. **Data opened by this version can't be opened by 0.1,** so export your collections first if you may want to go back.

## 0.1.1

- With Docker, it can use a local-embed you already have, instead of starting its own: set `EMBED_URL` and `EMBED_COPIES=0`. Download the new `docker-compose.yml` to use this.

The service itself is unchanged.

## 0.1.0

First version.

- Store text and find it by meaning, with filters by label.
- Check whether something is already recorded.
- Chunk settings for each collection.
- Export and import, with embeddings.
- A page to try it in your browser.
