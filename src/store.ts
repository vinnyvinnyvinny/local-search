import { createHash } from 'node:crypto';
import { mkdirSync, renameSync, rmSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { DEFAULT_CHUNKS, sameSettings, type ChunkSettings } from './chunker.js';
import { fromBytes, similarity, toBytes } from './embed-client.js';
import { RequestError } from './errors.js';
import { textToEmbed, type Piece } from './headings.js';
import { indexWords } from './words.js';

export type LabelValue = string | number | boolean;
export type Labels = Record<string, LabelValue | LabelValue[]>;

export interface DocumentInput {
  id: string;
  text: string;
  labels: Labels;
}

/** Which documents a search looks at. */
export interface Scope {
  filter?: Labels;
  ids?: string[];
  /** Names or phrases that must all appear, each within one chunk. */
  contains?: string[];
}

export interface Collection extends ChunkSettings {
  id: number;
  name: string;
}

export interface Hit {
  id: string;
  labels: Labels;
  chunkId: number;
  score: number;
  /** How much of the question's wording the chunk has, from 0 to 1. */
  words: number;
}

export type DocumentState = 'ready' | 'waiting' | 'failed';

/** Which stored documents to list. */
export interface Listing {
  /** Part of an id or of the text. */
  match: string | null;
  state: DocumentState | null;
  filter: Labels | null;
  after: string | null;
  limit: number;
}

/** A stored document, as it is listed. */
export interface Listed {
  id: string;
  state: DocumentState;
  characters: number;
  chunks: number;
  labels: Labels;
  /** Why the last try at embedding it went wrong. */
  problem?: string;
}

export interface StoredChunk extends Piece {
  vector: Float32Array;
}

/** What a stored embedding was made with. The epoch goes up each time embeddings change. */
export interface Identity {
  epoch: number;
  version: string;
  model: string;
  probes: string[];
}

/** One document waiting to be split and embedded, as it was when it was picked up. */
export interface Job extends ChunkSettings {
  row: number;
  version: number;
  text: string;
  state: number;
  epoch: number;
}

export type EmbeddedChunk = StoredChunk;

// A document's place in the queue. New text goes ahead of rebuilds.
export const READY = 0;
export const NEW = 1;
export const REBUILD = 2;
export const FAILED = 3;

const STATES: Record<DocumentState, number[]> = { ready: [READY], waiting: [NEW, REBUILD], failed: [FAILED] };
const stateName = (state: number): DocumentState => (state === READY ? 'ready' : state === FAILED ? 'failed' : 'waiting');

const START_LENGTH = 200;
const MAX_ATTEMPTS = 3;
const MAX_QUERY_WORDS = 100;

const SCHEMA = `
  CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
  -- An import is built up in a collection without a name, then named in one step.
  CREATE TABLE IF NOT EXISTS collections (
    id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT UNIQUE,
    chunk_size INTEGER NOT NULL, chunk_overlap INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS documents (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    collection_id INTEGER NOT NULL REFERENCES collections(id) ON DELETE CASCADE,
    doc_id TEXT NOT NULL, text TEXT NOT NULL, match_key TEXT NOT NULL, labels TEXT NOT NULL,
    version INTEGER NOT NULL DEFAULT 1, state INTEGER NOT NULL, attempts INTEGER NOT NULL DEFAULT 0,
    UNIQUE (collection_id, doc_id)
  );
  CREATE INDEX IF NOT EXISTS documents_queue ON documents(state, id);
  CREATE INDEX IF NOT EXISTS documents_match ON documents(collection_id, match_key);
  CREATE TABLE IF NOT EXISTS chunks (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    document_id INTEGER NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
    position INTEGER NOT NULL, text TEXT NOT NULL, embedding BLOB NOT NULL, epoch INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS chunks_document ON chunks(document_id, position);
  -- Chunks of a long document finished so far, so a restart doesn't lose them.
  CREATE TABLE IF NOT EXISTS staged (
    document_id INTEGER NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
    text_key TEXT NOT NULL, embedding BLOB NOT NULL, epoch INTEGER NOT NULL,
    PRIMARY KEY (document_id, text_key)
  );
`;

// `headings` is a JSON list. Collections from before there was a choice are split by length, as they were.
const HEADINGS = `
  ALTER TABLE collections ADD COLUMN split_at_headings INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE chunks ADD COLUMN headings TEXT NOT NULL DEFAULT '[]';
  DROP TRIGGER IF EXISTS chunk_words_add;
  DROP TRIGGER IF EXISTS chunk_words_remove;
  DROP TABLE IF EXISTS chunk_words;
`;

// Which words each chunk and its headings have. The text itself stays in `chunks`, and the triggers keep
// the two in step, including when a document or collection is deleted.
const WORD_INDEX = `
  CREATE VIRTUAL TABLE chunk_words USING fts5(
    text, headings, content='chunks', content_rowid='id', columnsize=0, tokenize="unicode61 remove_diacritics 2"
  );
  CREATE TRIGGER chunk_words_add AFTER INSERT ON chunks BEGIN
    INSERT INTO chunk_words(rowid, text, headings) VALUES (new.id, new.text, new.headings);
  END;
  CREATE TRIGGER chunk_words_remove AFTER DELETE ON chunks BEGIN
    INSERT INTO chunk_words(chunk_words, rowid, text, headings) VALUES ('delete', old.id, old.text, old.headings);
  END;
  INSERT INTO chunk_words(chunk_words) VALUES ('rebuild');
`;

const hash = (text: string): string => createHash('sha256').update(text).digest('hex');

/** The same for texts that differ only in capitals and spacing. */
export const matchKey = (text: string): string => hash(text.normalize('NFC').toLowerCase().replace(/\s+/g, ' ').trim());

interface HeldDocument {
  id: string;
  labels: Labels;
  chunks: { id: number; vector: Float32Array }[];
}

interface DocumentRow {
  id: number;
  doc_id: string;
  state: number;
  labels: string;
  characters: number;
}

/** SQLite has no true and false. */
const readSwitch = <T extends { split_at_headings: unknown }>(row: T): T & { split_at_headings: boolean } => ({ ...row, split_at_headings: Boolean(row.split_at_headings) });

const asList = <T>(value: T | T[]): T[] => (Array.isArray(value) ? value : [value]);

/** Every label in the filter must match. In lists, one item in common is enough. */
export function matchesFilter(labels: Labels, filter: Labels): boolean {
  return Object.entries(filter).every(([name, wanted]) => {
    if (!Object.hasOwn(labels, name)) return false;
    const has = asList(labels[name]!);
    return asList(wanted).some(value => has.includes(value));
  });
}

export class Store {
  private readonly db: DatabaseSync;
  /** Embeddings of every searchable document, by collection and then by row. */
  private readonly held = new Map<number, Map<number, HeldDocument>>();
  /** Why embedding a document last went wrong, by row. A restart tries them all again, so this needn't be kept. */
  private readonly problems = new Map<number, string>();

  constructor(private readonly file: string) {
    if (file !== ':memory:') mkdirSync(dirname(file), { recursive: true });
    this.db = new DatabaseSync(file);
    this.db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');
    this.db.function('labels_match', { deterministic: true }, (labels, filter) =>
      Number(matchesFilter(JSON.parse(String(labels)) as Labels, JSON.parse(String(filter)) as Labels)));
    const { user_version: version } = this.db.prepare('PRAGMA user_version').get() as { user_version: number };
    if (version > 3) throw new Error('The data was made by a newer version of local-search');
    // A new file has no tables yet.
    if (version < 3 && this.db.prepare("SELECT 1 FROM sqlite_master WHERE name = 'documents'").get()) this.copyBefore(version);
    this.db.exec(SCHEMA);
    if (version < 3) {
      this.transaction(() => {
        this.db.exec(HEADINGS);
        this.db.exec(WORD_INDEX);
        this.db.exec('PRAGMA user_version = 3');
      });
    }
    // Left by an import that was interrupted.
    this.db.exec('DELETE FROM collections WHERE name IS NULL');
    this.db.prepare('UPDATE documents SET state = ?, attempts = 0 WHERE state = ?').run(NEW, FAILED);
    for (const { id } of this.db.prepare('SELECT id FROM collections').all() as { id: number }[]) this.load(id);
  }

  /**
   * Saves a copy of the data next to it before an upgrade, as older versions can't open it afterwards. Throws
   * if that fails, such as when the disk is full, so that nothing is upgraded without a copy.
   */
  private copyBefore(version: number): void {
    const copy = `${this.file}.before-upgrade-from-${version}`;
    try {
      // Written under another name first, so that half a copy is never taken for a whole one.
      rmSync(`${copy}.part`, { force: true });
      this.db.prepare('VACUUM INTO ?').run(`${copy}.part`);
      renameSync(`${copy}.part`, copy);
    } catch (err) {
      rmSync(`${copy}.part`, { force: true });
      throw new Error(`The data needs upgrading, but a copy of it couldn't be saved first, so nothing was changed. Is the disk full? ${err instanceof Error ? err.message : err}`);
    }
    console.log(`[search] Upgrading the data. A copy from before is in ${copy}. Delete it once you are happy with the new version`);
  }

  close(): void {
    this.db.close();
  }

  private transaction<T>(work: () => T): T {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const result = work();
      this.db.exec('COMMIT');
      return result;
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
  }

  // ── What embeddings were made with ─────────────────────────────────────────

  identity(): Identity | null {
    const row = this.db.prepare("SELECT value FROM meta WHERE key = 'embedding'").get() as { value: string } | undefined;
    return row ? (JSON.parse(row.value) as Identity) : null;
  }

  get epoch(): number {
    return this.identity()?.epoch ?? 0;
  }

  /** Records what embeddings are made with. If they changed, everything has to be embedded again. */
  setIdentity(identity: Omit<Identity, 'epoch'>, changed: boolean): void {
    const epoch = this.epoch + (changed ? 1 : 0);
    this.transaction(() => {
      this.db.prepare("INSERT OR REPLACE INTO meta (key, value) VALUES ('embedding', ?)").run(JSON.stringify({ epoch, ...identity }));
      if (!changed) return;
      this.db.prepare('UPDATE documents SET state = ?, attempts = 0 WHERE state IN (?, ?)').run(REBUILD, READY, FAILED);
      this.db.exec('DELETE FROM staged');
    });
    if (changed) for (const documents of this.held.values()) documents.clear();
  }

  // ── Collections ────────────────────────────────────────────────────────────

  collections(): Collection[] {
    const rows = this.db.prepare('SELECT id, name, chunk_size, chunk_overlap, split_at_headings FROM collections WHERE name IS NOT NULL ORDER BY name').all();
    return (rows as unknown as Collection[]).map(readSwitch);
  }

  find(name: string): Collection | null {
    const row = this.db.prepare('SELECT id, name, chunk_size, chunk_overlap, split_at_headings FROM collections WHERE name = ?').get(name);
    return row ? readSwitch(row as unknown as Collection) : null;
  }

  get(name: string): Collection {
    const collection = this.find(name);
    if (!collection) throw new RequestError(404, 'unknown_collection', `No collection named ${name}`);
    return collection;
  }

  private create(name: string | null, settings: ChunkSettings): number {
    const { lastInsertRowid } = this.db
      .prepare('INSERT INTO collections (name, chunk_size, chunk_overlap, split_at_headings) VALUES (?, ?, ?, ?)')
      .run(name, settings.chunk_size, settings.chunk_overlap, Number(settings.split_at_headings));
    const id = Number(lastInsertRowid);
    this.held.set(id, new Map());
    return id;
  }

  /** Creates a collection, or changes how it is split. A change puts all its documents back in the queue. */
  configure(name: string, settings: ChunkSettings): Collection {
    const existing = this.find(name);
    if (!existing) this.create(name, settings);
    else if (!sameSettings(existing, settings)) {
      this.transaction(() => {
        this.db
          .prepare('UPDATE collections SET chunk_size = ?, chunk_overlap = ?, split_at_headings = ? WHERE id = ?')
          .run(settings.chunk_size, settings.chunk_overlap, Number(settings.split_at_headings), existing.id);
        this.db
          .prepare('UPDATE documents SET state = ?, attempts = 0 WHERE collection_id = ? AND state IN (?, ?)')
          .run(REBUILD, existing.id, READY, FAILED);
      });
    }
    return this.get(name);
  }

  remove(name: string): void {
    const { id } = this.get(name);
    this.db.prepare('DELETE FROM collections WHERE id = ?').run(id);
    this.held.delete(id);
  }

  counts(collection: number): { documents: number; chunks: number; waiting: number; failed: number } {
    const row = this.db
      .prepare('SELECT count(*) AS documents, coalesce(sum(state IN (1, 2)), 0) AS waiting, coalesce(sum(state = 3), 0) AS failed FROM documents WHERE collection_id = ?')
      .get(collection) as { documents: number; waiting: number; failed: number };
    let chunks = 0;
    for (const document of this.held.get(collection)?.values() ?? []) chunks += document.chunks.length;
    return { documents: row.documents, chunks, waiting: row.waiting, failed: row.failed };
  }

  failedIds(collection: number, limit = 20): string[] {
    const rows = this.db.prepare('SELECT doc_id FROM documents WHERE collection_id = ? AND state = ? ORDER BY id LIMIT ?').all(collection, FAILED, limit);
    return (rows as { doc_id: string }[]).map(row => row.doc_id);
  }

  waiting(): number {
    const row = this.db
      .prepare('SELECT count(*) AS n FROM documents d JOIN collections c ON c.id = d.collection_id WHERE d.state IN (1, 2) AND c.name IS NOT NULL')
      .get() as { n: number };
    return row.n;
  }

  // ── Documents ──────────────────────────────────────────────────────────────

  /** Saves documents, and queues the ones whose text is new. Returns how many that was. */
  put(name: string, documents: DocumentInput[]): number {
    const collection = this.find(name);
    const relabelled: [number, Labels][] = [];
    let queued = 0;
    const id = this.transaction(() => {
      const target = collection?.id ?? this.create(name, DEFAULT_CHUNKS);
      const existing = this.db.prepare('SELECT id, text, state FROM documents WHERE collection_id = ? AND doc_id = ?');
      const insert = this.db.prepare('INSERT INTO documents (collection_id, doc_id, text, match_key, labels, state) VALUES (?, ?, ?, ?, ?, ?)');
      const relabel = this.db.prepare('UPDATE documents SET labels = ? WHERE id = ?');
      for (const { id: docId, text, labels } of documents) {
        const old = existing.get(target, docId) as { id: number; text: string; state: number } | undefined;
        if (!old) insert.run(target, docId, text, matchKey(text), JSON.stringify(labels), NEW);
        else {
          relabel.run(JSON.stringify(labels), old.id);
          relabelled.push([old.id, labels]);
          if (old.text === text && old.state !== FAILED) continue;
          this.replaceText(old.id, text);
        }
        queued++;
      }
      return target;
    });
    const held = this.held.get(id)!;
    for (const [row, labels] of relabelled) {
      const document = held.get(row);
      if (document) document.labels = labels;
    }
    return queued;
  }

  private replaceText(row: number, text: string): void {
    this.problems.delete(row);
    this.db
      .prepare('UPDATE documents SET text = ?, match_key = ?, version = version + 1, state = ?, attempts = 0 WHERE id = ?')
      .run(text, matchKey(text), NEW, row);
  }

  removeDocument(name: string, docId: string): void {
    const { id } = this.get(name);
    const row = this.db.prepare('SELECT id FROM documents WHERE collection_id = ? AND doc_id = ?').get(id, docId) as { id: number } | undefined;
    if (!row) throw new RequestError(404, 'unknown_document', 'No document with that id');
    this.db.prepare('DELETE FROM documents WHERE id = ?').run(row.id);
    this.held.get(id)!.delete(row.id);
  }

  /** Whether any of these documents are still waiting. */
  anyWaiting(name: string, ids: string[]): boolean {
    const collection = this.find(name);
    if (!collection) return false;
    const state = this.db.prepare('SELECT state FROM documents WHERE collection_id = ? AND doc_id = ?');
    return ids.some(id => {
      const row = state.get(collection.id, id) as { state: number } | undefined;
      return row !== undefined && (row.state === NEW || row.state === REBUILD);
    });
  }

  // ── Looking at what is stored ──────────────────────────────────────────────

  /** Documents in order of id, whether or not they can be searched yet. */
  list(collection: number, { match, state, filter, after, limit }: Listing): { total: number; documents: (Listed & { start: string })[]; more: boolean } {
    const where = ['collection_id = ?'];
    const values: (string | number)[] = [collection];
    if (state) where.push(`state IN (${STATES[state].join(', ')})`);
    if (match) {
      const pattern = `%${match.replace(/[\\%_]/g, '\\$&')}%`;
      where.push("(doc_id LIKE ? ESCAPE '\\' OR text LIKE ? ESCAPE '\\')");
      values.push(pattern, pattern);
    }
    if (filter) {
      where.push('labels_match(labels, ?)');
      values.push(JSON.stringify(filter));
    }
    const { total } = this.db.prepare(`SELECT count(*) AS total FROM documents WHERE ${where.join(' AND ')}`).get(...values) as { total: number };
    if (after !== null) {
      where.push('doc_id > ?');
      values.push(after);
    }
    // One extra shows whether there are more.
    const rows = this.db
      .prepare(
        `SELECT id, doc_id, state, labels, length(text) AS characters, substr(text, 1, ${START_LENGTH}) AS start
         FROM documents WHERE ${where.join(' AND ')} ORDER BY doc_id LIMIT ?`,
      )
      .all(...values, limit + 1) as unknown as (DocumentRow & { start: string })[];
    return { total, documents: rows.slice(0, limit).map(row => ({ ...this.describe(collection, row), start: row.start })), more: rows.length > limit };
  }

  private describe(collection: number, { id, doc_id, state, labels, characters }: DocumentRow): Listed {
    const problem = state === READY ? undefined : this.problems.get(id);
    return {
      id: doc_id,
      state: stateName(state),
      characters,
      chunks: this.held.get(collection)?.get(id)?.chunks.length ?? 0,
      labels: JSON.parse(labels) as Labels,
      ...(problem !== undefined && { problem }),
    };
  }

  /** One document, with the chunks that searches look at. While new text waits, those are of the old text. */
  document(collection: number, docId: string): Listed & { text: string; stored: StoredChunk[] } {
    const row = this.db
      .prepare('SELECT id, doc_id, state, labels, length(text) AS characters, text FROM documents WHERE collection_id = ? AND doc_id = ?')
      .get(collection, docId) as unknown as (DocumentRow & { text: string }) | undefined;
    if (!row) throw new RequestError(404, 'unknown_document', 'No document with that id');
    const chunks = this.held.get(collection)?.get(row.id)?.chunks ?? [];
    return { ...this.describe(collection, row), text: row.text, stored: chunks.map(({ id, vector }) => ({ ...this.chunk(id), vector })) };
  }

  /** The average embedding of each searchable document. If there are over `limit`, takes them evenly from all. */
  averages(collection: number, limit: number): { documents: { id: string; labels: Labels; vector: Float32Array }[]; more: boolean } {
    const all = [...(this.held.get(collection)?.values() ?? [])];
    const chosen = all.length <= limit ? all : Array.from({ length: limit }, (_, i) => all[Math.floor((i * all.length) / limit)]!);
    const documents = chosen.map(({ id, labels, chunks }) => {
      const vector = new Float32Array(chunks[0]!.vector.length);
      for (const chunk of chunks) for (let i = 0; i < vector.length; i++) vector[i]! += chunk.vector[i]! / chunks.length;
      return { id, labels, vector };
    });
    return { documents, more: all.length > limit };
  }

  // ── The queue ──────────────────────────────────────────────────────────────

  nextJob(): Job | null {
    const row = this.db
      .prepare(
        `SELECT d.id AS row, d.version, d.text, d.state, c.chunk_size, c.chunk_overlap, c.split_at_headings
         FROM documents d JOIN collections c ON c.id = d.collection_id
         WHERE d.state IN (1, 2) AND c.name IS NOT NULL ORDER BY d.state, d.id LIMIT 1`,
      )
      .get() as Omit<Job, 'epoch'> | undefined;
    return row ? { ...readSwitch(row), epoch: this.epoch } : null;
  }

  /** Whether new text arrived that should go ahead of a rebuild. */
  hasNew(): boolean {
    return this.db.prepare('SELECT 1 FROM documents d JOIN collections c ON c.id = d.collection_id WHERE d.state = 1 AND c.name IS NOT NULL LIMIT 1').get() !== undefined;
  }

  /** An embedding this document already has for the same text, under the same headings. */
  reusable(job: Job, piece: Piece): Float32Array | null {
    const row =
      this.db.prepare('SELECT embedding FROM chunks WHERE document_id = ? AND epoch = ? AND text = ? AND headings = ?').get(job.row, job.epoch, piece.text, JSON.stringify(piece.headings)) ??
      this.db.prepare('SELECT embedding FROM staged WHERE document_id = ? AND epoch = ? AND text_key = ?').get(job.row, job.epoch, hash(textToEmbed(piece)));
    return row ? fromBytes((row as { embedding: Uint8Array }).embedding) : null;
  }

  /** Whether the job is still worth doing: its text, settings and embeddings are all current. */
  isCurrent(job: Job): boolean {
    const row = this.db
      .prepare('SELECT d.version, c.chunk_size, c.chunk_overlap, c.split_at_headings FROM documents d JOIN collections c ON c.id = d.collection_id WHERE d.id = ?')
      .get(job.row) as (Pick<Job, 'version'> & ChunkSettings) | undefined;
    return row !== undefined && row.version === job.version && sameSettings(readSwitch(row), job) && this.epoch === job.epoch;
  }

  stage(job: Job, piece: Piece, vector: Float32Array): void {
    if (!this.isCurrent(job)) return;
    this.db
      .prepare('INSERT OR REPLACE INTO staged (document_id, text_key, embedding, epoch) VALUES (?, ?, ?, ?)')
      .run(job.row, hash(textToEmbed(piece)), toBytes(vector), job.epoch);
  }

  /** Replaces a document's old chunks with its new ones, in one step. */
  finish(job: Job, chunks: EmbeddedChunk[]): boolean {
    const done = this.transaction(() => {
      if (!this.isCurrent(job)) return false;
      this.db.prepare('DELETE FROM chunks WHERE document_id = ?').run(job.row);
      this.insertChunks(job.row, chunks, job.epoch);
      this.db.prepare('DELETE FROM staged WHERE document_id = ?').run(job.row);
      this.db.prepare('UPDATE documents SET state = ?, attempts = 0 WHERE id = ?').run(READY, job.row);
      return true;
    });
    if (done) {
      this.problems.delete(job.row);
      this.loadDocument(job.row);
    }
    return done;
  }

  private insertChunks(row: number, chunks: EmbeddedChunk[], epoch: number): void {
    const insert = this.db.prepare('INSERT INTO chunks (document_id, position, text, headings, embedding, epoch) VALUES (?, ?, ?, ?, ?, ?)');
    chunks.forEach((chunk, position) => insert.run(row, position, chunk.text, JSON.stringify(chunk.headings), toBytes(chunk.vector), epoch));
  }

  /** Gives up on a document after a few tries, so it can't hold up the rest. */
  fail(job: Job, problem: string): void {
    if (this.isCurrent(job)) this.problems.set(job.row, problem);
    this.db
      .prepare('UPDATE documents SET attempts = attempts + 1, state = CASE WHEN attempts + 1 >= ? THEN ? ELSE state END WHERE id = ? AND version = ?')
      .run(MAX_ATTEMPTS, FAILED, job.row, job.version);
  }

  // ── Searching ──────────────────────────────────────────────────────────────

  private load(collection: number): void {
    const documents = new Map<number, HeldDocument>();
    const rows = this.db
      .prepare(
        `SELECT d.id AS row, d.doc_id, d.labels, k.id, k.embedding FROM chunks k JOIN documents d ON d.id = k.document_id
         WHERE d.collection_id = ? AND k.epoch = ? ORDER BY d.id, k.position`,
      )
      .iterate(collection, this.epoch) as Iterable<unknown> as Iterable<{ row: number; doc_id: string; labels: string; id: number; embedding: Uint8Array }>;
    for (const { row, doc_id, labels, id, embedding } of rows) {
      let document = documents.get(row);
      if (!document) documents.set(row, (document = { id: doc_id, labels: JSON.parse(labels) as Labels, chunks: [] }));
      document.chunks.push({ id, vector: fromBytes(embedding) });
    }
    this.held.set(collection, documents);
  }

  private loadDocument(row: number): void {
    const document = this.db.prepare('SELECT collection_id, doc_id, labels FROM documents WHERE id = ?').get(row) as { collection_id: number; doc_id: string; labels: string };
    const chunks = this.db.prepare('SELECT id, embedding FROM chunks WHERE document_id = ? ORDER BY position').all(row) as { id: number; embedding: Uint8Array }[];
    this.held.get(document.collection_id)!.set(row, {
      id: document.doc_id,
      labels: JSON.parse(document.labels) as Labels,
      chunks: chunks.map(({ id, embedding }) => ({ id, vector: fromBytes(embedding) })),
    });
  }

  /** The chunks with this phrase in their text or headings, in every collection. */
  private chunksWith(phrase: string): Set<number> {
    const rows = this.db.prepare('SELECT rowid AS id FROM chunk_words WHERE chunk_words MATCH ?').all(`"${indexWords(phrase).join(' ')}"`);
    return new Set((rows as { id: number }[]).map(row => row.id));
  }

  /** Says how much of a text's wording a chunk has, from 0 to 1. Words that few chunks have count for more. */
  private wordShare(collection: number, text: string): (chunkId: number) => number {
    const unique = [...new Set(indexWords(text))].slice(0, MAX_QUERY_WORDS);
    if (unique.length === 0) return () => 0;
    const found = unique.map(word => ({ chunks: this.chunksWith(word), uses: 0, value: 0 }));
    let total = 0;
    for (const document of this.held.get(collection)?.values() ?? []) {
      total += document.chunks.length;
      for (const { id } of document.chunks) for (const word of found) if (word.chunks.has(id)) word.uses++;
    }
    for (const word of found) word.value = Math.log(1 + (total - word.uses + 0.5) / (word.uses + 0.5));
    const most = found.reduce((sum, word) => sum + word.value, 0);
    return chunkId => found.reduce((sum, word) => (word.chunks.has(chunkId) ? sum + word.value : sum), 0) / most;
  }

  /**
   * The best chunk of each document in scope, best first. That is by meaning, plus a bonus for words from
   * `wording`. The bonus is squared, so that a few shared words don't outweigh meaning.
   */
  nearest(collection: number, vector: Float32Array, limit: number, { filter, ids, contains }: Scope, wording?: { text: string; weight: number }): Hit[] {
    const wanted = ids && new Set(ids);
    const phrases = contains?.map(phrase => this.chunksWith(phrase));
    const share = wording ? this.wordShare(collection, wording.text) : () => 0;
    const weight = wording?.weight ?? 0;
    const order = (hit: Hit): number => hit.score + weight * hit.words ** 2;
    const hits: Hit[] = [];
    for (const document of this.held.get(collection)?.values() ?? []) {
      if (wanted && !wanted.has(document.id)) continue;
      if (filter && !matchesFilter(document.labels, filter)) continue;
      if (phrases && !phrases.every(having => document.chunks.some(chunk => having.has(chunk.id)))) continue;
      let best: Hit | null = null;
      for (const chunk of document.chunks) {
        const hit: Hit = { id: document.id, labels: document.labels, chunkId: chunk.id, score: similarity(vector, chunk.vector), words: share(chunk.id) };
        if (!best || order(hit) > order(best)) best = hit;
      }
      if (best) hits.push(best);
    }
    return hits.sort((a, b) => order(b) - order(a)).slice(0, limit);
  }

  chunk(id: number): Piece {
    const { text, headings } = this.db.prepare('SELECT text, headings FROM chunks WHERE id = ?').get(id) as { text: string; headings: string };
    return { text, headings: JSON.parse(headings) as string[] };
  }

  /** Documents with the same text, ignoring capitals and spacing. Finds ones still waiting too. */
  identical(collection: number, text: string, { filter, ids }: Scope): DocumentInput[] {
    const rows = this.db.prepare('SELECT doc_id, text, labels FROM documents WHERE collection_id = ? AND match_key = ? ORDER BY id').all(collection, matchKey(text));
    return (rows as { doc_id: string; text: string; labels: string }[])
      .map(row => ({ id: row.doc_id, text: row.text, labels: JSON.parse(row.labels) as Labels }))
      .filter(row => (!ids || ids.includes(row.id)) && (!filter || matchesFilter(row.labels, filter)));
  }

  // ── Export and import ──────────────────────────────────────────────────────

  /** A read-only view of the data as it is now, however long the export takes. */
  snapshot(): DatabaseSync {
    if (this.file === ':memory:') throw new Error('Exports need a data file');
    const db = new DatabaseSync(this.file, { readOnly: true });
    db.exec('BEGIN');
    db.prepare('SELECT count(*) FROM documents').get(); // SQLite fixes the view at the first read.
    return db;
  }

  /** Starts an import, which nothing can see until `finishImport`. */
  startImport(settings: ChunkSettings): number {
    return this.create(null, settings);
  }

  addImported(collection: number, documents: (DocumentInput & { chunks: EmbeddedChunk[] | null })[], epoch: number): void {
    this.transaction(() => {
      const insert = this.db.prepare('INSERT INTO documents (collection_id, doc_id, text, match_key, labels, state) VALUES (?, ?, ?, ?, ?, ?)');
      for (const { id, text, labels, chunks } of documents) {
        const { lastInsertRowid } = insert.run(collection, id, text, matchKey(text), JSON.stringify(labels), chunks ? READY : NEW);
        if (chunks) this.insertChunks(Number(lastInsertRowid), chunks, epoch);
      }
    });
  }

  cancelImport(collection: number): void {
    this.db.prepare('DELETE FROM collections WHERE id = ? AND name IS NULL').run(collection);
    this.held.delete(collection);
  }

  /** Makes an import visible, in one step. */
  finishImport(imported: number, name: string, mode: 'merge' | 'replace' | null, epoch: number): void {
    const target = this.find(name);
    if (target && !mode) throw new RequestError(409, 'collection_exists', `Collection ${name} already exists. To import into it, add ?mode=merge or ?mode=replace`);
    const final = this.transaction(() => {
      // local-embed, or the chunk settings, may have changed while the file was being read.
      const settings = readSwitch(this.db.prepare('SELECT chunk_size, chunk_overlap, split_at_headings FROM collections WHERE id = ?').get(imported) as unknown as ChunkSettings);
      const merging = target && mode === 'merge';
      const outdated = merging && !sameSettings(settings, target);
      if (outdated || epoch !== this.epoch) {
        this.db.prepare('UPDATE documents SET state = ? WHERE collection_id = ? AND state = ?').run(REBUILD, imported, READY);
      }
      if (merging) {
        this.merge(imported, target.id);
        this.db.prepare('DELETE FROM collections WHERE id = ?').run(imported);
        return target.id;
      }
      if (target) this.db.prepare('DELETE FROM collections WHERE id = ?').run(target.id);
      this.db.prepare('UPDATE collections SET name = ? WHERE id = ?').run(name, imported);
      return imported;
    });
    this.held.delete(imported);
    if (target) this.held.delete(target.id);
    this.load(final);
  }

  private merge(imported: number, target: number): void {
    const rows = this.db
      .prepare(
        `SELECT n.id AS row, n.text, n.labels, n.state, o.id AS old, o.text AS oldText, o.state AS oldState FROM documents n
         JOIN documents o ON o.collection_id = ? AND o.doc_id = n.doc_id WHERE n.collection_id = ?`,
      )
      .all(target, imported) as { row: number; text: string; labels: string; state: number; old: number; oldText: string; oldState: number }[];
    const drop = this.db.prepare('DELETE FROM documents WHERE id = ?');
    const relabel = this.db.prepare('UPDATE documents SET labels = ? WHERE id = ?');
    for (const { row, text, labels, state, old, oldText, oldState } of rows) {
      const same = text === oldText;
      if (state === READY && !(same && oldState === READY)) {
        drop.run(old); // The file's version is ready to use.
        continue;
      }
      // Keep the old version searchable until the new text has been embedded.
      relabel.run(labels, old);
      if (!same) this.replaceText(old, text);
      drop.run(row);
    }
    this.db.prepare('UPDATE documents SET collection_id = ? WHERE collection_id = ?').run(target, imported);
  }
}
