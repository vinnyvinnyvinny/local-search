import { DEFAULT_CHUNKS, MAX_CHUNK_SIZE, MIN_CHUNK_SIZE, type ChunkSettings } from './chunker.js';
import { RequestError } from './errors.js';
import type { DocumentInput, DocumentState, Labels, LabelValue, Listing, Scope } from './store.js';
import { indexWords } from './words.js';

const MAX_ID_LENGTH = 512;
const MAX_LIMIT = 1000;
const DEFAULT_LIMIT = 5;
const DEFAULT_LISTED = 100;
const MAX_PHRASES = 20;

type Fields = Record<string, unknown>;

export const invalid = (message: string): RequestError => new RequestError(400, 'invalid_request', message);

export function readFields(value: unknown, name: string): Fields {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw invalid(`${name} must be a JSON object`);
  return value as Fields;
}

/** Refuses names it doesn't know, so that a typing mistake isn't silently ignored. */
function onlyKnown(fields: Fields, known: string[], where: string): void {
  const unknown = Object.keys(fields).find(name => !known.includes(name));
  if (unknown !== undefined) throw invalid(`Unknown field in ${where}: ${unknown}. Expected: ${known.join(', ')}`);
}

export function readName(name: string): string {
  if (!/^[A-Za-z0-9][A-Za-z0-9_.-]{0,99}$/.test(name)) {
    throw invalid('A collection name can have up to 100 letters, numbers, dots, dashes and underscores, and starts with a letter or number');
  }
  return name;
}

function readText(value: unknown, name: string): string {
  if (typeof value !== 'string' || value.trim() === '') throw invalid(`${name} must be text, and not empty`);
  return value;
}

const isLabelValue = (value: unknown): value is LabelValue =>
  typeof value === 'string' || typeof value === 'boolean' || (typeof value === 'number' && Number.isFinite(value));

function readLabels(value: unknown, name: string): Labels {
  if (value === undefined) return {};
  const labels = readFields(value, name);
  for (const [key, label] of Object.entries(labels)) {
    if (!isLabelValue(label) && !(Array.isArray(label) && label.every(isLabelValue))) {
      throw invalid(`${name}.${key} must be text, a number, true or false, or a list of those`);
    }
  }
  return labels as Labels;
}

function readId(value: unknown, name: string): string {
  if (typeof value !== 'string' || value === '' || value.length > MAX_ID_LENGTH) {
    throw invalid(`${name} must be text of 1 to ${MAX_ID_LENGTH} characters`);
  }
  return value;
}

export function readDocument(value: unknown, name: string): DocumentInput {
  const fields = readFields(value, name);
  return { id: readId(fields['id'], `${name}.id`), text: readText(fields['text'], `${name}.text`), labels: readLabels(fields['labels'], `${name}.labels`) };
}

export function readDocuments(body: unknown): { documents: DocumentInput[]; wait: boolean } {
  const fields = readFields(body, 'The request');
  onlyKnown(fields, ['documents', 'wait'], 'the request');
  const { documents, wait = false } = fields;
  if (!Array.isArray(documents) || documents.length === 0) throw invalid('documents must be a list with at least one document');
  if (typeof wait !== 'boolean') throw invalid('wait must be true or false');
  const seen = new Set<string>();
  const read = documents.map((document, i) => {
    const name = `documents[${i}]`;
    onlyKnown(readFields(document, name), ['id', 'text', 'labels'], name);
    const result = readDocument(document, name);
    if (seen.has(result.id)) throw invalid(`${name}.id is used twice in this request`);
    seen.add(result.id);
    return result;
  });
  return { documents: read, wait };
}

export interface Query {
  text: string;
  limit: number;
  scope: Scope;
}

function readLimit(limit: unknown): number {
  if (!Number.isInteger(limit) || (limit as number) < 1 || (limit as number) > MAX_LIMIT) throw invalid(`limit must be a whole number from 1 to ${MAX_LIMIT}`);
  return limit as number;
}

export function readListing(body: unknown): Listing {
  const fields = readFields(body ?? {}, 'The request');
  onlyKnown(fields, ['match', 'state', 'filter', 'after', 'limit'], 'the request');
  const { match, state, filter, after, limit = DEFAULT_LISTED } = fields;
  if (state !== undefined && state !== 'ready' && state !== 'waiting' && state !== 'failed') throw invalid('state must be "ready", "waiting" or "failed"');
  return {
    match: match === undefined ? null : readText(match, 'match'),
    state: (state as DocumentState | undefined) ?? null,
    filter: filter === undefined ? null : readLabels(filter, 'filter'),
    after: after === undefined ? null : readId(after, 'after'),
    limit: readLimit(limit),
  };
}

export function readSimilar(body: unknown): { id: string; chunk: number; limit: number } {
  const fields = readFields(body, 'The request');
  onlyKnown(fields, ['id', 'chunk', 'limit'], 'the request');
  const { chunk = 0, limit = DEFAULT_LIMIT } = fields;
  if (!Number.isInteger(chunk) || (chunk as number) < 0) throw invalid('chunk must be a whole number, where 0 is the first chunk');
  return { id: readId(fields['id'], 'id'), chunk: chunk as number, limit: readLimit(limit) };
}

function readWeight(weight: unknown, name: string): number {
  if (typeof weight !== 'number' || !(weight >= 0 && weight <= 1)) throw invalid(`${name} must be a number from 0 to 1`);
  return weight;
}

export function readSearch(body: unknown, defaultWeight: number): Query & { weight: number } {
  const { words_weight = defaultWeight, contains, ...fields } = readFields(body, 'The request');
  const weight = readWeight(words_weight, 'words_weight');
  const query = readQuery(fields, 'query', ['words_weight', 'contains']);
  if (contains === undefined) return { ...query, weight };
  if (!Array.isArray(contains) || contains.length === 0 || contains.length > MAX_PHRASES) {
    throw invalid(`contains must be a list of 1 to ${MAX_PHRASES} names or phrases`);
  }
  if (!contains.every(phrase => typeof phrase === 'string' && indexWords(phrase).length > 0)) {
    throw invalid('Everything in contains must be text with at least one letter or number');
  }
  return { ...query, weight, scope: { ...query.scope, contains: contains as string[] } };
}

export function readCheck(body: unknown, defaultWeight: number): Query & { weight: number } {
  const { shared_words_weight: weight = defaultWeight, ...fields } = readFields(body, 'The request');
  return { ...readQuery(fields, 'text', ['shared_words_weight']), weight: readWeight(weight, 'shared_words_weight') };
}

function readQuery(fields: Fields, textField: 'query' | 'text', others: string[] = []): Query {
  onlyKnown(fields, [textField, 'filter', 'ids', 'limit', ...others], 'the request');
  const { filter, ids, limit = DEFAULT_LIMIT } = fields;
  if (ids !== undefined && !(Array.isArray(ids) && ids.every(id => typeof id === 'string'))) throw invalid('ids must be a list of document ids');
  return {
    text: readText(fields[textField], textField),
    limit: readLimit(limit),
    scope: { ...(filter !== undefined && { filter: readLabels(filter, 'filter') }), ...(ids !== undefined && { ids: ids as string[] }) },
  };
}

export function readSettings(value: unknown, current: ChunkSettings = DEFAULT_CHUNKS): ChunkSettings {
  const fields = readFields(value, 'The request');
  onlyKnown(fields, ['chunk_size', 'chunk_overlap', 'split_at_headings'], 'the request');
  const size = fields['chunk_size'] ?? current.chunk_size;
  const overlap = fields['chunk_overlap'] ?? current.chunk_overlap;
  const headings = fields['split_at_headings'] ?? current.split_at_headings;
  if (!Number.isInteger(size) || (size as number) < MIN_CHUNK_SIZE || (size as number) > MAX_CHUNK_SIZE) {
    throw invalid(`chunk_size must be a whole number from ${MIN_CHUNK_SIZE} to ${MAX_CHUNK_SIZE}`);
  }
  if (!Number.isInteger(overlap) || (overlap as number) < 0 || (overlap as number) > (size as number) / 2) {
    throw invalid(`chunk_overlap must be a whole number from 0 to half of chunk_size (${Math.floor((size as number) / 2)})`);
  }
  if (typeof headings !== 'boolean') throw invalid('split_at_headings must be true or false');
  return { chunk_size: size as number, chunk_overlap: overlap as number, split_at_headings: headings };
}
