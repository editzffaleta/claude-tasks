// A chave externa de uma tarefa importada (Jira, Trello, CSV com ID) vale dentro do projeto:
// importar a mesma origem em outro projeto cria cópias lá e nunca mexe nas tarefas do primeiro.
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { Store } from '../src/db.js';
import { importCsv, importJiraIssues, importTrelloBoard } from '../src/importers.js';

let dir, store;
const ME = { author: 'user', user_id: 1 };
const titles = (project_id) => store.listTasks({ project_id, status: 'all' }).map((t) => t.title).sort();

before(() => {
  dir = mkdtempSync(join(tmpdir(), 'claude-tasks-import-'));
  store = new Store(join(dir, 't.db'));
  store.createUser({ name: 'Bruno Teste', email: 'bruno@ex.test', password: 'senha-forte-1', role: 'admin' });
});

after(() => rmSync(dir, { recursive: true, force: true }));

test('o índice da chave externa inclui o projeto', () => {
  const { sql } = store.db.prepare("SELECT sql FROM sqlite_master WHERE name = 'tasks_external'").get();
  assert.match(sql, /\(project_id, external_source, external_id\)/);
});

test('banco na versão 5 ganha o índice novo na migração 6, com backup e sem perder dados', () => {
  const path = join(dir, 'v5.db');
  const old = new Store(path);
  const P = old.createProject('Antigo', null, {});
  old.addTask(P.id, { title: 'Importada', external_source: 'jira', external_id: 'OLD-1' }, 'claude');
  // Volta o banco ao estado da versão 5: índice antigo, global.
  old.db.exec(`
    DROP INDEX tasks_external;
    CREATE UNIQUE INDEX tasks_external ON tasks(external_source, external_id) WHERE external_id IS NOT NULL;
    PRAGMA user_version = 5;
  `);
  old.db.close();
  const migrated = new Store(path);
  const { sql } = migrated.db.prepare("SELECT sql FROM sqlite_master WHERE name = 'tasks_external'").get();
  assert.match(sql, /\(project_id, external_source, external_id\)/);
  assert.equal(migrated.db.prepare('PRAGMA user_version').get().user_version, 6);
  assert.deepEqual(migrated.listTasks({ project_id: P.id, status: 'all' }).map((t) => t.title), ['Importada']);
  assert.ok(readdirSync(dir).some((f) => f.startsWith('backup-v5-')), 'backup antes de migrar');
  migrated.db.close();
});

test('o mesmo quadro do Trello em dois projetos: cada um com suas tarefas', () => {
  const A = store.createProject('Trello A', null, {});
  const B = store.createProject('Trello B', null, {});
  const board = {
    lists: [{ id: 'l1', name: 'A fazer' }],
    cards: [{ id: 'c1', name: 'Cartão', idList: 'l1', idMembers: [] }],
    checklists: [{ idCard: 'c1', checkItems: [{ id: 'i1', name: 'Passo 1', state: 'incomplete' }] }],
  };
  assert.equal(importTrelloBoard(store, A.id, board, { actor: ME }).created, 1);
  const cardA = store.listTasks({ project_id: A.id, status: 'all' }).find((t) => t.title === 'Cartão');
  store.updateTask(cardA.id, { title: 'Cartão (editado em A)' }, ME);

  board.cards[0].name = 'Cartão vindo para B';
  assert.equal(importTrelloBoard(store, B.id, board, { actor: ME }).created, 1);
  assert.deepEqual(titles(A.id), ['Cartão (editado em A)', 'Passo 1']);
  assert.deepEqual(titles(B.id), ['Cartão vindo para B', 'Passo 1']);

  // Reimportar no próprio projeto continua atualizando, sem duplicar.
  board.cards[0].name = 'Cartão de novo em B';
  assert.equal(importTrelloBoard(store, B.id, board, { actor: ME }).updated, 1);
  assert.deepEqual(titles(B.id), ['Cartão de novo em B', 'Passo 1']);
});

test('a mesma issue do Jira em dois projetos: a segunda importação cria, não sobrescreve', () => {
  const A = store.createProject('Jira A', null, {});
  const B = store.createProject('Jira B', null, {});
  const issues = [{ key: 'ABC-1', fields: { summary: 'Bug no carrinho' } }];
  assert.equal(importJiraIssues(store, A.id, issues, { actor: ME }).created, 1);
  issues[0].fields.summary = 'Bug no carrinho (versão de B)';
  assert.equal(importJiraIssues(store, B.id, issues, { actor: ME }).created, 1);
  assert.deepEqual(titles(A.id), ['Bug no carrinho']);
  assert.deepEqual(titles(B.id), ['Bug no carrinho (versão de B)']);
});

test('CSV do Jira (Issue key) em dois projetos', () => {
  const A = store.createProject('CSV A', null, {});
  const B = store.createProject('CSV B', null, {});
  assert.equal(importCsv(store, A.id, 'Issue key,Summary\nXYZ-9,Primeira\n', { actor: ME }).created, 1);
  assert.equal(importCsv(store, B.id, 'Issue key,Summary\nXYZ-9,Segunda\n', { actor: ME }).created, 1);
  assert.deepEqual(titles(A.id), ['Primeira']);
  assert.deepEqual(titles(B.id), ['Segunda']);
});

test('mover para um projeto que já tem a mesma tarefa importada dá erro claro', () => {
  const A = store.createProject('Mover A', null, {});
  const B = store.createProject('Mover B', null, {});
  importJiraIssues(store, A.id, [{ key: 'MOV-1', fields: { summary: 'Em A' } }], { actor: ME });
  importJiraIssues(store, B.id, [{ key: 'MOV-1', fields: { summary: 'Em B' } }], { actor: ME });
  const emB = store.listTasks({ project_id: B.id, status: 'all' })[0];
  assert.throws(() => store.updateTask(emB.id, { project_id: A.id }, ME), /já tem a tarefa importada jira MOV-1/);
  assert.equal(store.task(emB.id).project_id, B.id);
  // Sem conflito, mover continua funcionando.
  const C = store.createProject('Mover C', null, {});
  store.updateTask(emB.id, { project_id: C.id }, ME);
  assert.equal(store.task(emB.id).project_id, C.id);
});
