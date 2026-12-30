# local-search

Search by meaning, and by exact names and words, for your app. It runs on your own computer. Send it text, then ask questions in plain language. It uses [local-embed](https://github.com/vinnyvinnyvinny/local-embed) to understand meaning, and keeps everything in one file.

**Port:** 9878
**Requires:** Docker

## Quick start

In a new folder:

```bash
curl -fO https://raw.githubusercontent.com/vinnyvinnyvinny/local-search/v0.12.0/docker-compose.yml
docker compose up -d
```

This also starts a local-embed, which downloads its model (about 138 MB) the first time. Until `curl http://localhost:9878/health` says `"model_ready": true`, searches answer with error 503.

To try it in your browser, or see what is stored, open [http://localhost:9878](http://localhost:9878). To use it from code, carry on below.

If your app runs in Docker Compose, [local-ai-kit](https://github.com/vinnyvinnyvinny/local-ai-kit) can put this inside it.

Add some documents:

```bash
curl -X PUT http://localhost:9878/collections/notes/documents -H 'Content-Type: application/json' -d '{
  "wait": true,
  "documents": [
    { "id": "bins", "text": "Bins go out on Tuesday evening.", "labels": { "area": "home" } },
    { "id": "boiler", "text": "The boiler was last serviced in March.", "labels": { "area": "heating" } }
  ]
}'
```

Then search:

```bash
curl http://localhost:9878/collections/notes/search -H 'Content-Type: application/json' \
  -d '{ "query": "When do I put the rubbish out?" }'
```

Every request is described in [API.md](API.md), along with [what stays the same](API.md#what-stays-the-same) between versions.

## What to know

- **Adding is quick, but embedding is not.** Text is saved at once, and becomes searchable when it has been embedded in the background. On a small laptop, allow one or two seconds for each 1,000 characters. Until then, answers say `"complete": false`, with `"stopped_by": "waiting"`.
- **Scores have no fixed meaning.** What counts as a good match depends on your text, so try some real questions before choosing a cut-off.
- **Matching words move results up,** which helps with names, codes and part numbers. To get only documents that have one, add `"contains": ["87-AX2"]` to a search. Spelling mistakes and parts of words don't match.
- **Long documents are searched in parts.** Text with Markdown headings is split at them, and each part keeps the headings above it. Otherwise, if a name is only at the start, later parts don't count as mentioning it. See [the settings](API.md#put-collectionsname).
- **Filters are not a security barrier,** and nor are collections. Anyone who can reach the service can read everything in it, unless you [set an API key](#api-key). Then anyone with the key can.

### "Do I already have this?"

`POST /collections/:name/check` finds entries that may already say the same thing. It suggests, and your app decides: "moved in 2019" and "moved in 2021" score as close. To choose a cut-off, check 20 or so texts you know are repeats, and as many you know are new, and see where their scores separate. For matches near the cut-off, ask a person or a language model.

## Your data

Documents are in the Docker volume `local-search_data`, unencrypted. **`docker compose down -v` deletes them.** `docker compose down` does not.

To back up a collection, or move it to another computer:

```bash
curl -f http://localhost:9878/collections/notes/export -o notes.jsonl
curl -f http://localhost:9878/collections/notes/import -H 'Content-Type: application/x-ndjson' --data-binary @notes.jsonl
```

Before a new version changes how the data is stored, it saves a copy in the same volume, called `local-search.db.before-upgrade-from-` and a number. **Deleting a document doesn't delete it from that copy,** so remove the copy once you are happy with the new version. The log says when there is one.

The file includes embeddings. An import tests a few of them, and uses them all if this computer makes the same ones. If not, it makes them again from the text.

## Settings

Download [.env.example](.env.example), save it as `.env`, edit it, then run `docker compose up -d`.

| Variable | Default | Description |
|---|---|---|
| `PORT` | `9878` | Service port (the host port with Docker) |
| `BIND_ADDRESS` | `127.0.0.1` | Host address to listen on, with Docker. Another one needs an [API key](#api-key) |
| `HOST` | `127.0.0.1` | The same, without Docker |
| `ALLOWED_HOSTS` | none | Extra host names to accept, comma-separated |
| `API_KEY` | none | A key that every request must send, or `open` for none. See [API key](#api-key) |
| `READ_API_KEY` | none | A second key that can only read. See [Read-only key](#read-only-key) |
| `COLLECTION_KEYS` | none | Keys that only open some collections. See [Keys for some collections](#keys-for-some-collections) |
| `EMBED_API_KEY` | none | The key for local-embed, if it has one |
| `EMBED_READ_API_KEY` | none | local-embed's read-only key. Only used without `EMBED_API_KEY` |
| `EMBED_URL` | the one that comes with it, or `http://localhost:9877` without Docker | Where local-embed is. It must be version 1.2.0 or newer |
| `EMBED_COPIES` | `1` | `0` leaves out the local-embed that comes with it, with Docker |
| `SEARCH_DATA_DIR` | `~/.local-search` | Where data is kept, without Docker |
| `SEARCH_WORDS_WEIGHT` | `0.2` | How much matching words count when a search puts results in order, from 0 (meaning alone) to 1. A request can set its own |
| `SEARCH_SHARED_WORDS_WEIGHT` | `0.15` | How much words in common count when a check puts matches in order, from 0 to 1. A request can set its own |
| `SEARCH_MAX_REQUEST_MB` | `10` | Largest ordinary request |
| `SEARCH_MAX_IMPORT_MB` | `1024` | Largest file to import |
| `SEARCH_MEMORY_LIMIT` | `1g` | Memory limit, with Docker |

Chunk size is set for each collection: see [API.md](API.md#put-collectionsname).

Logs never contain your text, questions or document ids.

## API key

By default only this computer can connect, and no key is needed. To let in only apps that know a key, make one:

```bash
openssl rand -hex 32
```

Put it in `.env` as `API_KEY=...` and run `docker compose up -d`. Then send it with every request:

```bash
curl http://localhost:9878/collections -H "Authorization: Bearer YOUR_KEY"
```

The browser page asks for it, and forgets it when you close the tab. To check that it is on, the same command without the header should answer `401`.

- `GET /health` and the page itself stay open, so that Docker and apps can see the service is running. Neither shows your data or the key.
- Whoever has this key can read, change and delete every collection. For apps that only need to read, there is a [read-only key](#read-only-key), and for those that only need some collections, [keys of their own](#keys-for-some-collections).
- **If other devices can connect, it needs a key.** With `BIND_ADDRESS=0.0.0.0` and no key at all, the service doesn't start. If you want to let anyone who can connect do everything, set `API_KEY=open`.
- **The key isn't encrypted on its way,** and nor is anything else. Beyond this computer, use a network you trust, or put a proxy with HTTPS in front.

### Read-only key

An app or AI agent that only looks things up can have a key that can't add, change or delete anything. Make another key, and put it in `.env` as `READ_API_KEY=...`, beside `API_KEY`. Then give that app this key instead.

- It can search, check, list and export. Anything else answers `403`, with the code `read_only_key`. The browser page hides what it can't do.
- **It can read every collection,** and copy it all with an export. It protects against damage, not against seeing things.
- It must be different from `API_KEY`, or the service refuses to start.
- **With only this key, and no `API_KEY`, the service is read-only for everyone.** Every request then needs it, and nobody can make changes until you set `API_KEY`.

### Keys for some collections

To keep apps or AI agents out of each other's collections, give each a key of its own. List them in `.env`, one on each line: a name, a key, then the collections it can use:

```text
COLLECTION_KEYS='
recipes    KEY_1  recipes:write
work       KEY_2  work-*:write
assistant  KEY_3  recipes:read work-notes:read
'
```

- **`read`** is what a read-only key can do, in that collection. **`write`** is everything, including creating and deleting it. `work-*` covers every name that starts with `work-`.
- Any other collection answers `403`, with the code `collection_not_allowed`, whether or not it exists. `GET /collections` leaves it out.
- `API_KEY` and `READ_API_KEY` still open every collection, so don't give those to an app that you want to limit. Every key must be different.
- **With any app's key, every request needs a key,** even if there is no `API_KEY`.
- In a list that local-graph and local-search share, `graph/recipes:read` is only for local-graph, and `search/recipes:read` only for local-search.
- To change a key without stopping the app, add a second line with the same name and a new key, move the app to it, then remove the old line. Changes count from the next `docker compose up -d`.
- **This separates apps, not the people who use them.** If an app has several users, it must still check who can see what.
- `/health` needs no key, and counts the documents waiting in all collections.

The local-embed that comes with this can only be reached from the `local-search` network. To give it a key too, set `EMBED_API_KEY`.

## Using a local-embed you already have

Before starting, put its address in `.env`, and leave out the one that comes with this:

```bash
EMBED_URL=http://host.docker.internal:9877
EMBED_COPIES=0
```

- The address must work from inside a container, so `localhost` won't. `host.docker.internal` means this computer. With Docker Engine on Linux, local-embed also has to [listen for other containers](https://github.com/vinnyvinnyvinny/local-embed#from-another-container).
- If you use another name for it, add that name to local-embed's `ALLOWED_HOSTS`.
- If it has an `API_KEY`, set `EMBED_API_KEY` to the same key. Until they match, text waits to be embedded, and the log says why.
- Everything that shares it waits its turn. While local-search embeds a lot of text, other apps' requests take longer.

To check, `curl http://localhost:9878/health` should say `"model_ready": true`.

## Reaching it from another container

Attach the other container to the `local-search` network, and use `http://local-search:9878`. With Docker Desktop, `http://host.docker.internal:9878` works as well.

## When local-embed is updated

A new version can make different embeddings, which can't be compared with old ones. local-search notices this by itself and embeds everything again. Searches meanwhile cover what is done so far, with `"complete": false`.

## Development

Its errors, field names and settings follow [the rules that all of local-ai-kit's tools share](https://github.com/vinnyvinnyvinny/local-ai-kit/blob/main/CONVENTIONS.md).

Needs Node.js 24 and pnpm 11.

```bash
pnpm install
pnpm test
```

The tests use a stand-in for local-embed. To test an image with a real one:

```bash
docker build -t local-search:dev .
scripts/smoke-test.sh local-search:dev
scripts/test-compose.sh local-search:dev
scripts/test-upgrade.sh local-search:dev
```

The last one stores data with every earlier release, and checks that the image opens it all.

To run your changes beside an installed copy, on port 9978:

```bash
docker compose -f docker-compose.yml -f docker-compose.dev.yml up --build
```

[DESIGN.md](DESIGN.md) explains how it works, and [DESIGN-words.md](DESIGN-words.md) how words are matched, and [DESIGN-headings.md](DESIGN-headings.md) how text is split at headings.

### Releasing

1. Set the new version in `package.json`, `docker-compose.yml` and the README's download link, and describe it in `CHANGELOG.md`.
2. Once that is on `main` and its checks pass, push a matching tag such as `v0.2.1`.

GitHub then tests the image on Intel/AMD and ARM, and publishes it only if both pass.

## Licence

[MIT](LICENSE). The Docker image also contains third-party packages under their own licences: see [the notices](THIRD-PARTY-NOTICES.txt).
