// A versão do quadro (store.version()) só muda quando alguma linha muda de fato. Cada mudança
// dela faz todas as abas abertas do painel recarregarem o quadro inteiro.
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { Store } from '../src/db.js';
import { tick } from '../src/engine.js';

let dir, store, P;

before(() => {
  dir = mkdtempSync(join(tmpdir(), 'claude-tasks-versao-'));
  store = new Store(join(dir, 't.db'));
  store.createUser({ name: 'Bruno Teste', email: 'bruno@ex.test', password: 'senha-forte-1', role: 'admin' });
  P = store.createProject('Site', null, { key: 'WEB' });
});

after(() => rmSync(dir, { recursive: true, force: true }));

test('transação que só lê não muda a versão; a que grava, muda', () => {
  const v = store.version();
  store.transaction(() => store.db.prepare('SELECT COUNT(*) AS n FROM tasks').get());
  assert.equal(store.version(), v);
  store.addTask(P.id, { title: 'Nova' }, 'claude');
  assert.notEqual(store.version(), v);
});

test('transação que falha não muda a versão', () => {
  const v = store.version();
  assert.throws(() => store.transaction(() => {
    store.db.prepare("UPDATE tasks SET title = 'mudou' WHERE title = 'Nova'").run();
    throw new Error('falhou de propósito');
  }), /de propósito/);
  assert.equal(store.version(), v);
  assert.equal(store.listTasks({ status: 'all' }).some((t) => t.title === 'mudou'), false);
});

test('o aviso de prazo repetido a cada minuto não muda a versão', () => {
  store.addTask(P.id, { title: 'Atrasada', due_date: '2020-01-01' }, 'claude');
  const antes = store.version();
  tick(store); // primeira volta: cria o aviso de atraso
  assert.notEqual(store.version(), antes);
  const v = store.version();
  tick(store); // voltas seguintes: o aviso já existe
  tick(store);
  assert.equal(store.version(), v);
});
