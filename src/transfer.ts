import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { createInterface } from 'node:readline';
import { sameSettings, type ChunkSettings } from './chunker.js';
import { fromBase64, similarity, toBytes, type Embedder } from './embed-client.js';
import { RequestError } from './errors.js';
import { textToEmbed } from './headings.js';
import { invalid, readDocument, readFields, readSettings } from './input.js';
import { READY, type Collection, type DocumentInput, type EmbeddedChunk, type Store } from './store.js';
import { SAME_EMBEDDING, type Worker } from './worker.js';

const FORMAT = 'local-search-export';
const FORMAT_VERSION = 1;
const SAMPLE_SIZE = 10;
const BATCH = 200;

interface StoredChunk {
  text: string;
  /** Left out if there are none, as in files from before 0.11. */
  headings?: string[];
  embedding: string;
}

/** Covers everything in a line that embeddings depend on, so an edited line is noticed. */
function checksum(text: string, chunks: StoredChunk[]): string {
  const hash = createHash('sha256');
  const parts = chunks.flatMap(chunk => [chunk.text, ...(chunk.headings ? [JSON.stringify(chunk.headings)] : []), chunk.embedding]);
  for (const part of [text, ...parts]) hash.update(`${Buffer.byteLength(part)}:`).update(part);
  return hash.digest('hex');
}

/** A collection as lines of JSON: one about the collection, then one for each document. */
export function* exportLines(store: Store, collection: Collection, withEmbeddings: boolean): Generator<string> {
  const identity = store.identity();
  const db = store.snapshot();
  try {
    const { n } = db.prepare('SELECT count(*) AS n FROM documents WHERE collection_id = ?').get(collection.id) as { n: number };
    yield JSON.stringify({
      format: FORMAT,
      version: FORMAT_VERSION,
      collection: collection.name,
      exported_at: new Date().toISOString(),
      chunk_size: collection.chunk_size,
      chunk_overlap: collection.chunk_overlap,
      split_at_headings: collection.split_at_headings,
      model: identity?.model ?? null,
      documents: n,
    }) + '\n';

    const chunksOf = db.prepare('SELECT text, headings, embedding FROM chunks WHERE document_id = ? AND epoch = ? ORDER BY position');
    const documents = db.prepare('SELECT id, doc_id, text, labels, state FROM documents WHERE collection_id = ? ORDER BY id').iterate(collection.id);
    for (const row of documents as Iterable<unknown> as Iterable<{ id: number; doc_id: string; text: string; labels: string; state: number }>) {
      const line: Record<string, unknown> = { id: row.doc_id, text: row.text, labels: JSON.parse(row.labels) };
      if (withEmbeddings && row.state === READY) {
        const chunks = (chunksOf.all(row.id, identity?.epoch ?? 0) as { text: string; headings: string; embedding: Uint8Array }[]).map(chunk => ({
          text: chunk.text,
          ...(chunk.headings !== '[]' && { headings: JSON.parse(chunk.headings) as string[] }),
          embedding: Buffer.from(chunk.embedding).toString('base64'),
        }));
        if (chunks.length > 0) Object.assign(line, { chunks, checksum: checksum(row.text, chunks) });
      }
      yield JSON.stringify(line) + '\n';
    }
  } finally {
    db.close();
  }
}

interface Entry {
  document: DocumentInput;
  /** Null if there are none, or they can't be trusted. */
  chunks: EmbeddedChunk[] | null;
}

function readChunks(fields: Record<string, unknown>, text: string): EmbeddedChunk[] | null {
  const { chunks, checksum: expected } = fields;
  if (!Array.isArray(chunks) || chunks.length === 0) return null;
  if (!chunks.every((c): c is StoredChunk => typeof c?.text === 'string' && c.text !== '' && typeof c?.embedding === 'string')) return null;
  if (!chunks.every(({ headings }) => headings === undefined || (Array.isArray(headings) && headings.every(title => typeof title === 'string')))) return null;
  if (checksum(text, chunks) !== expected) return null;
  try {
    const read = chunks.map(chunk => ({ text: chunk.text, headings: chunk.headings ?? [], vector: fromBase64(chunk.embedding) }));
    const usable = read.every(({ vector }) => Math.abs(similarity(vector, vector) - 1) < 0.001);
    return usable ? read : null;
  } catch {
    return null;
  }
}

/** Reads an exported file. Throws if any of it is damaged or missing. */
async function* readEntries(file: string): AsyncGenerator<ChunkSettings | Entry> {
  let line = 0;
  let expected = -1;
  const seen = new Set<string>();
  for await (const content of createInterface({ input: createReadStream(file), crlfDelay: Infinity })) {
    line++;
    let value: unknown;
    try {
      value = JSON.parse(content);
    } catch {
      throw invalid(`Line ${line} of the file is damaged. Nothing was imported`);
    }
    const fields = readFields(value, `Line ${line}`);
    if (line === 1) {
      if (fields['format'] !== FORMAT) throw invalid('This is not a file exported by local-search');
      if (fields['version'] !== FORMAT_VERSION) throw invalid(`The file has format version ${String(fields['version'])}, and this copy of local-search reads version ${FORMAT_VERSION}`);
      if (!Number.isInteger(fields['documents'])) throw invalid('Line 1 of the file has no number of documents');
      expected = fields['documents'] as number;
      // Files from before 0.11 don't say, and were split by length.
      yield readSettings({ chunk_size: fields['chunk_size'], chunk_overlap: fields['chunk_overlap'], split_at_headings: fields['split_at_headings'] ?? false });
      continue;
    }
    const document = readDocument(fields, `Line ${line}`);
    if (seen.has(document.id)) throw invalid(`Line ${line} repeats the id of an earlier document. Nothing was imported`);
    seen.add(document.id);
    yield { document, chunks: readChunks(fields, document.text) };
  }
  if (line === 0) throw invalid('The file is empty');
  if (seen.size !== expected) throw invalid(`The file is incomplete: it has ${seen.size} of ${expected} documents. Nothing was imported`);
}

export interface ImportResult {
  documents: number;
  embeddings: 'reused' | 'rebuilding';
  waiting: number;
}

export async function importFile(
  { store, worker, embedder }: { store: Store; worker: Worker; embedder: Embedder },
  file: string,
  name: string,
  mode: 'merge' | 'replace' | null,
): Promise<ImportResult> {
  // First, read all of it, and pick chunks at random to test.
  let settings: ChunkSettings | null = null;
  let documents = 0;
  let chunkCount = 0;
  const sample: EmbeddedChunk[] = [];
  for await (const entry of readEntries(file)) {
    if (!('document' in entry)) {
      settings = entry;
      continue;
    }
    documents++;
    for (const chunk of entry.chunks ?? []) {
      chunkCount++;
      const place = chunkCount <= SAMPLE_SIZE ? chunkCount - 1 : Math.floor(Math.random() * chunkCount);
      if (place < SAMPLE_SIZE) sample[place] = chunk;
    }
  }

  // Then see whether local-embed makes the same embeddings here.
  let reuse = sample.length > 0;
  if (reuse) {
    await worker.check();
    for (const chunk of sample) {
      if (similarity((await embedder.embed(textToEmbed(chunk), 'search_document')).vector, chunk.vector) < SAME_EMBEDDING) {
        reuse = false;
        break;
      }
    }
  }

  const target = store.find(name);
  if (target && !mode) throw new RequestError(409, 'collection_exists', `Collection ${name} already exists. To import into it, add ?mode=merge or ?mode=replace`);
  if (target && mode === 'merge') {
    if (!sameSettings(target, settings!)) reuse = false;
    settings = target;
  }

  const epoch = store.epoch;
  const imported = store.startImport(settings!);
  try {
    let batch: (DocumentInput & { chunks: EmbeddedChunk[] | null })[] = [];
    for await (const entry of readEntries(file)) {
      if (!('document' in entry)) continue;
      batch.push({ ...entry.document, chunks: reuse ? entry.chunks : null });
      if (batch.length < BATCH) continue;
      store.addImported(imported, batch, epoch);
      batch = [];
    }
    store.addImported(imported, batch, epoch);
    store.finishImport(imported, name, mode, epoch);
  } catch (err) {
    store.cancelImport(imported);
    throw err;
  }
  worker.wake();
  return { documents, embeddings: reuse ? 'reused' : 'rebuilding', waiting: store.counts(store.get(name).id).waiting };
}
