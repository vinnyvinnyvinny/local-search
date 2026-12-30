import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { Store } from '../src/store.js';

let dir: string;
let file: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'local-search-upgrade-'));
  file = join(dir, 'search.db');
  vi.spyOn(console, 'log').mockImplementation(() => {});
});
afterEach(() => {
  vi.restoreAllMocks();
  rmSync(dir, { recursive: true, force: true });
});

/** Data as 0.10 stored it: without headings. */
function makeOld(): void {
  new Store(file).close();
  const db = new DatabaseSync(file);
  for (const { name } of db.prepare("SELECT name FROM sqlite_master WHERE type = 'trigger'").all()) db.exec(`DROP TRIGGER "${name}"`);
  db.exec(`
    DROP TABLE chunk_words;
    ALTER TABLE collections DROP COLUMN split_at_headings;
    INSERT INTO collections (name, chunk_size, chunk_overlap) VALUES ('notes', 200, 20);
    PRAGMA user_version = 2;`);
  db.exec('ALTER TABLE chunks DROP COLUMN headings');
  db.close();
}

it('keeps a copy of the data before upgrading it, once', () => {
  makeOld();
  new Store(file).close();
  const copy = `${file}.before-upgrade-from-2`;
  const kept = new DatabaseSync(copy, { readOnly: true });
  expect(kept.prepare('PRAGMA user_version').get()).toEqual({ user_version: 2 });
  expect(kept.prepare('SELECT name FROM collections').all()).toEqual([{ name: 'notes' }]);
  kept.close();
  rmSync(copy);
  new Store(file).close();
  expect(existsSync(copy)).toBe(false);
});

it('makes no copy of data that is new', () => {
  new Store(file).close();
  expect(readdirSync(dir).filter(name => name.includes('before-upgrade'))).toEqual([]);
});

it('changes nothing if the copy cannot be saved', () => {
  makeOld();
  mkdirSync(`${file}.before-upgrade-from-2`);
  mkdirSync(join(`${file}.before-upgrade-from-2`, 'in the way'));
  expect(() => new Store(file)).toThrow(/copy of it couldn't be saved first, so nothing was changed/);
  const db = new DatabaseSync(file, { readOnly: true });
  expect(db.prepare('PRAGMA user_version').get()).toEqual({ user_version: 2 });
  db.close();
});
