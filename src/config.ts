import { homedir } from 'node:os';
import { join } from 'node:path';
import { readKeys } from './access-level.js';
import { checkAppKeys, readAppKeys, type AppKey } from './app-keys.js';
import { isOpen, readKey } from './key.js';

export interface Config {
  port: number;
  host: string;
  dataDir: string;
  embedUrl: string;
  /** The key to send to local-embed, if it needs one. */
  embedApiKey: string | null;
  allowedHosts: string[];
  /** If set, every request except for the page and /health needs it. */
  apiKey: string | null;
  /** If set, this key can use only the requests that change nothing. */
  readApiKey: string | null;
  /** Keys that local-ai-kit shares between its services. They work beside the two above. */
  sharedApiKey?: string | null;
  sharedReadApiKey?: string | null;
  /** Keys that can only use some collections. With any, every request needs a key. */
  appKeys?: AppKey[];
  /** Largest ordinary request, in MB. */
  maxRequestMb: number;
  /** Largest file accepted by an import, in MB. */
  maxImportMb: number;
  /** How much words in common count when a check puts matches in order, from 0 to 1. */
  sharedWordsWeight: number;
  /** How much matching words count when a search puts results in order, from 0 to 1. */
  wordsWeight: number;
}

function wholeNumber(env: NodeJS.ProcessEnv, name: string, fallback: number, max = Number.MAX_SAFE_INTEGER): number {
  const value = env[name];
  if (value === undefined || value === '') return fallback;
  const n = Number(value);
  if (!Number.isInteger(n) || n < 1 || n > max) {
    const range = max === Number.MAX_SAFE_INTEGER ? 'above 0' : `from 1 to ${max}`;
    throw new Error(`${name} must be a whole number ${range}, not "${value}"`);
  }
  return n;
}

function fraction(env: NodeJS.ProcessEnv, name: string, fallback: number): number {
  const value = env[name];
  if (value === undefined || value === '') return fallback;
  const n = value.trim() === '' ? NaN : Number(value);
  if (!(n >= 0 && n <= 1)) throw new Error(`${name} must be a number from 0 to 1, not "${value}"`);
  return n;
}

function webAddress(env: NodeJS.ProcessEnv, name: string, fallback: string): string {
  const value = env[name] || fallback;
  if (!URL.canParse(value) || !/^https?:$/.test(new URL(value).protocol)) {
    throw new Error(`${name} must be a web address such as ${fallback}, not "${value}"`);
  }
  return value.replace(/\/+$/, '');
}

/**
 * The key for local-embed. Its read-only one is enough, and is all there is if it has no main one.
 * local-ai-kit passes its own keys under other names, which only go to its own local-embed: another one, at
 * another address, shouldn't be told them.
 */
function embedKey(env: NodeJS.ProcessEnv, embedUrl: string): string | null {
  const names = ['EMBED_API_KEY', 'EMBED_READ_API_KEY'];
  if (new URL(embedUrl).hostname === 'local-embed') names.push('KIT_EMBED_API_KEY', 'KIT_EMBED_READ_API_KEY');
  // "open" means that it needs none.
  return names.map(name => (isOpen(env[name]) ? null : readKey(name, env[name]))).find(key => key !== null) ?? null;
}

/** Throws if a setting is invalid, so a mistake stops the service instead of being ignored. */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const keys = { ...readKeys(env), appKeys: readAppKeys(env, 'search') };
  checkAppKeys(keys);
  const embedUrl = webAddress(env, 'EMBED_URL', 'http://localhost:9877');
  return {
    port: wholeNumber(env, 'PORT', 9878, 65535),
    host: env['HOST'] || '127.0.0.1',
    dataDir: env['SEARCH_DATA_DIR'] || join(homedir(), '.local-search'),
    embedUrl,
    embedApiKey: embedKey(env, embedUrl),
    ...keys,
    allowedHosts: (env['ALLOWED_HOSTS'] ?? '').split(',').map(h => h.trim()).filter(Boolean),
    maxRequestMb: wholeNumber(env, 'SEARCH_MAX_REQUEST_MB', 10, 1024),
    maxImportMb: wholeNumber(env, 'SEARCH_MAX_IMPORT_MB', 1024),
    sharedWordsWeight: fraction(env, 'SEARCH_SHARED_WORDS_WEIGHT', 0.15),
    wordsWeight: fraction(env, 'SEARCH_WORDS_WEIGHT', 0.2),
  };
}
