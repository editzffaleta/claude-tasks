// O chat do painel não lê nem grava arquivos do computador: attach_file, import_tasks (csv e
// trello_file) e export_tasks com path só funcionam nas sessões locais do Claude.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';

const MCP = fileURLToPath(new URL('../src/mcp.js', import.meta.url));
const dir = mkdtempSync(join(tmpdir(), 'claude-tasks-chat-arq-'));
// context.js abre o banco ao ser importado: o caminho precisa estar definido antes.
process.env.CLAUDE_TASKS_DB = join(dir, 't.db');
const ctx = await import('../src/mcp/context.js');
const { TOOLS } = await import('../src/mcp/tools.js');

const BLOQUEADO = /só funciona nas sessões locais/;
let ana, task, file, csv, child, nextId = 1;
const pending = new Map();

before(() => {
  ana = ctx.store.createUser({ name: 'Ana Lima', email: 'ana@ex.test', password: 'senha-forte-1', role: 'admin' });
  const p = ctx.store.createProject('Site', null, { key: 'WEB' });
  task = ctx.store.addTask(p.id, { title: 'Com anexo' }, 'claude').task;
  file = join(dir, 'segredo.txt');
  writeFileSync(file, 'conteúdo que não pode sair');
  csv = join(dir, 'tarefas.csv');
  writeFileSync(csv, 'Title\nLinha do arquivo\n');
});

after(() => {
  child?.kill();
  rmSync(dir, { recursive: true, force: true });
});

test('chat com provedor de API (ferramentas no servidor): arquivos bloqueados', async () => {
  ctx.setCurrentUser(ana);
  try {
    assert.throws(() => TOOLS.attach_file.run({ id: task.id, path: file }), BLOQUEADO);
    assert.throws(() => TOOLS.export_tasks.run({ project: 'Site', path: join(dir, 'saida.csv') }), BLOQUEADO);
    assert.equal(existsSync(join(dir, 'saida.csv')), false);
    await assert.rejects(TOOLS.import_tasks.run({ project: 'Site', source: 'csv', path: csv }), BLOQUEADO);
    await assert.rejects(TOOLS.import_tasks.run({ project: 'Site', source: 'trello_file', path: csv }), BLOQUEADO);
    // Sem path, exportar devolve o texto e continua permitido.
    assert.match(TOOLS.export_tasks.run({ project: 'Site' }), /Com anexo/);
  } finally {
    ctx.setCurrentUser(null);
  }
  assert.equal(ctx.store.listTasks({ status: 'all' }).some((t) => t.title === 'Linha do arquivo'), false);
});

test('sessão local (sem usuário do chat): arquivos continuam liberados', () => {
  assert.match(TOOLS.attach_file.run({ id: task.id, path: file }), /Anexado em/);
});

function rpc(method, params = {}) {
  const id = nextId++;
  child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
  return new Promise((resolve) => pending.set(id, resolve));
}
const call = async (name, args) => {
  const res = await rpc('tools/call', { name, arguments: args });
  return { text: res.result.content[0].text, isError: !!res.result.isError };
};

test('chat com claude-cli (MCP com CLAUDE_TASKS_ENFORCE=1): arquivos bloqueados', async () => {
  child = spawn(process.execPath, ['--no-warnings', MCP], {
    env: { ...process.env, CLAUDE_TASKS_DB: join(dir, 't.db'), CLAUDE_TASKS_USER: 'ana@ex.test', CLAUDE_TASKS_ENFORCE: '1' },
  });
  createInterface({ input: child.stdout }).on('line', (line) => {
    const msg = JSON.parse(line);
    pending.get(msg.id)?.(msg);
  });
  await rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '1' } });
  for (const [name, args] of [
    ['attach_file', { id: task.id, path: file }],
    ['export_tasks', { project: 'Site', path: join(dir, 'saida2.csv') }],
    ['import_tasks', { project: 'Site', source: 'csv', path: csv }],
  ]) {
    const r = await call(name, args);
    assert.equal(r.isError, true, `${name} deveria falhar: ${r.text}`);
    assert.match(r.text, BLOQUEADO);
  }
  assert.equal(existsSync(join(dir, 'saida2.csv')), false);
  // O resto do MCP continua funcionando para quem conversa.
  assert.equal((await call('get_task', { id: task.id })).isError, false);
});
