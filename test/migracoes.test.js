// Migrações: um banco de uma versão mais nova que o código (aberto antes por outra branch ou por
// uma versão mais nova do sistema) não é aberto por este código, que não conhece o esquema dele.
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { after, before, test } from 'node:test';
import { Store } from '../src/db.js';

let dir;
const backups = () => readdirSync(dir).filter((f) => f.startsWith('backup-v'));

before(() => { dir = mkdtempSync(join(tmpdir(), 'claude-tasks-migr-')); });
after(() => rmSync(dir, { recursive: true, force: true }));

test('banco na versão do código abre de novo sem migrar nem fazer backup', () => {
  const path = join(dir, 'igual.db');
  const a = new Store(path);
  a.createProject('Site', null, { key: 'WEB' });
  a.db.close();
  const b = new Store(path);
  assert.equal(b.listProjects().some((p) => p.name === 'Site'), true);
  b.db.close();
  assert.deepEqual(backups(), []);
});

test('recusa abrir um banco de versão mais nova, sem mexer nele', () => {
  const path = join(dir, 'novo.db');
  const s = new Store(path);
  s.createProject('Site', null, { key: 'WEB' });
  const atual = s.db.prepare('PRAGMA user_version').get().user_version;
  s.db.exec(`PRAGMA user_version = ${atual + 1}`);
  s.db.close();

  assert.throws(() => new Store(path), (e) => {
    assert.match(e.message, /mais nova/);
    assert.match(e.message, new RegExp(`versão ${atual + 1}\\b`));
    assert.match(e.message, new RegExp(`\\(${atual}\\)`));
    return true;
  });
  const raw = new DatabaseSync(path);
  assert.equal(raw.prepare('PRAGMA user_version').get().user_version, atual + 1);
  raw.close();
  assert.deepEqual(backups(), []);
});
