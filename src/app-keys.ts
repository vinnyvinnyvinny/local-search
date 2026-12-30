import type { FastifyRequest } from 'fastify';
import { accessOf, checkAccess, type Keys } from './access-level.js';
import { RequestError } from './errors.js';
import { isOpen, keyRefusal, readKey } from './key.js';

// Optional keys that can only use some collections. This file is the same in local-graph and local-search.

declare module 'fastify' {
  interface FastifyContextConfig {
    /** For a route with no collection in its address: whether apps' keys may use it. It must then only show what the key covers. */
    apps?: boolean;
  }
}

/** For the options of a route that has no collection in its address, changes nothing, and only shows an app what its key covers. */
export const APPS_READ = { config: { reads: true, apps: true } };

type Access = 'read_only' | 'read_write';

export interface AppKey {
  /** Only for people, and the log. An app can have several keys, such as while changing from one to another. */
  app: string;
  key: string;
  /** Names of collections. One that ends in * covers every name that starts that way. Empty if the app can only use the other service. */
  grants: { collection: string; access: Access }[];
}

export interface AllKeys extends Keys {
  appKeys?: AppKey[];
}

const NAME = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,99}$/;
const GRANT = /^(?:(graph|search)\/)?(\*|[A-Za-z0-9][A-Za-z0-9_.-]{0,99}\*?):(read|write)$/;

/** Which service this is. One list can be for both, and "graph/notes:read" is only for local-graph. */
export type Tool = 'graph' | 'search';

/** Reads one list of apps. The messages must not repeat any part of a line, as it could be a key. */
export function parseAppKeys(setting: string, value: string | undefined, tool: Tool): AppKey[] {
  if (!value) return [];
  const apps: AppKey[] = [];
  for (const [i, line] of value.split(/\r?\n/).entries()) {
    const [app, key, ...collections] = line.trim().split(/\s+/);
    if (!app || app.startsWith('#')) continue;
    const wrong = (reason: string) => new Error(`${setting}, line ${i + 1}: ${reason}. A line is a name, a key, then collections, such as "recipes KEY recipes:write notes:read"`);
    if (!NAME.test(app)) throw wrong("the app's name can have up to 100 letters, numbers, dots, dashes and underscores, and starts with a letter or number");
    // Without this, forgetting the key would make the first collection the key.
    if (!key || GRANT.test(key)) throw wrong('the key is missing');
    readKey(`${setting}, line ${i + 1}: the key`, key);
    if (collections.length === 0) throw wrong('it needs at least one collection');
    const grants = collections.flatMap(text => {
      const [, only, collection, access] = GRANT.exec(text) ?? [];
      if (!collection) throw wrong('each collection must be a name, then :read or :write. A name can end in *, and start with graph/ or search/');
      if (only && only !== tool) return [];
      return [{ collection, access: access === 'write' ? 'read_write' as const : 'read_only' as const }];
    });
    apps.push({ app, key, grants });
  }
  // Someone who removed the last app may not expect the service to be open to everyone.
  if (apps.length === 0) throw new Error(`${setting} has no apps in it. Add one, or leave it empty`);
  return apps;
}

/** Throws if two keys are the same, as it wouldn't be clear what they allow. The message must not repeat them. */
export function checkAppKeys({ appKeys = [], apiKey, readApiKey, sharedApiKey, sharedReadApiKey }: AllKeys): void {
  const seen = new Set([apiKey, readApiKey, sharedApiKey, sharedReadApiKey]);
  for (const { app, key } of appKeys) {
    if (seen.has(key)) throw new Error(`The key of ${app} in COLLECTION_KEYS must be different from every other key. The same goes for keys shared with other services`);
    seen.add(key);
  }
}

/** Reads the apps' keys from the settings, and throws if they can't be used. */
export function readAppKeys(env: NodeJS.ProcessEnv, tool: Tool): AppKey[] {
  // What they were called at first. Ignoring these could leave the service open.
  for (const old of ['APP_KEYS', 'SHARED_APP_KEYS']) {
    if (env[old]) throw new Error(`${old} is now called ${old.replace('APP', 'COLLECTION')}. Rename it, then start again`);
  }
  const [name, shared] = ['COLLECTION_KEYS', 'SHARED_COLLECTION_KEYS'];
  const own = parseAppKeys(name, env[name], tool);
  if (own.length > 0 && isOpen(env['API_KEY'])) throw new Error(`API_KEY is "open", but ${name} has keys for some collections. Remove one of the two`);
  // As with the other keys, the kit passes on the shared list as the service's own, unless that was set.
  if (own.length === 0 || env[shared] === env[name]) return own;
  return [...own, ...parseAppKeys(shared, env[shared], tool)];
}

/** The app whose key was sent, if any. */
export const appOf = ({ appKeys = [] }: AllKeys, request: FastifyRequest): AppKey | undefined =>
  appKeys.find(({ key }) => keyRefusal(key, undefined, request.headers.authorization) === null);

const covers = (pattern: string, name: string): boolean => (pattern.endsWith('*') ? name.startsWith(pattern.slice(0, -1)) : name === pattern);

/** What an app can do with a collection, or null for nothing. */
function accessTo({ grants }: AppKey, name: string): Access | null {
  const found = grants.filter(({ collection }) => covers(collection, name));
  if (found.length === 0) return null;
  return found.some(({ access }) => access === 'read_write') ? 'read_write' : 'read_only';
}

/** Throws if the request's key, or lack of one, doesn't allow it. */
export function checkRequest(keys: AllKeys, request: FastifyRequest): void {
  const { url, config } = request.routeOptions;
  if (!keys.appKeys?.length || url === '/' || url === '/health') return checkAccess(keys, request);
  const app = appOf(keys, request);
  if (!app) {
    // The apps' keys close the service, even if it has no other key.
    if (keys.apiKey === null && keys.readApiKey === null) throw new RequestError(401, 'invalid_api_key', keyRefusal(keys.appKeys[0]!.key, url, request.headers.authorization)!);
    return checkAccess(keys, request);
  }
  // An address that doesn't exist has no route, and gets the usual 404.
  if (url === undefined || config.apps === true) return;
  const name = /^\/collections\/:name(\/|$)/.test(url) ? (request.params as { name: string }).name : null;
  const access = name === null ? null : accessTo(app, name);
  // The same whether or not the collection exists, so that a key can't be used to find out.
  if (access === null) throw new RequestError(403, 'collection_not_allowed', "This API key can't use that. GET /access says which collections it can use");
  if (access === 'read_only' && config.reads !== true) throw new RequestError(403, 'read_only_key', 'This API key can only read that collection');
}

/** Whether the request's key can read a collection, for lists of them. */
export function canRead(keys: AllKeys, request: FastifyRequest): (name: string) => boolean {
  const app = appOf(keys, request);
  return name => !app || accessTo(app, name) !== null;
}

/** What the request's key allows. For an app's, "access" is the most that it can do anywhere. */
export function describeAccess(keys: AllKeys, request: FastifyRequest): { access: Access; collections?: { name: string; access: Access }[] } {
  const app = appOf(keys, request);
  if (!app) return { access: accessOf(keys, request) };
  return {
    access: app.grants.some(({ access }) => access === 'read_write') ? 'read_write' : 'read_only',
    collections: app.grants.map(({ collection, access }) => ({ name: collection, access })),
  };
}
