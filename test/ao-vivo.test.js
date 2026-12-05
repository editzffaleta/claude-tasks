// Tempo real (/api/events): toda gravação de outro processo (o MCP) chega às abas como "change",
// e consumir um comando de tela ("abra a tarefa 12") não conta como mudança do quadro.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { Store } from '../src/db.js';

const SERVER = fileURLToPath(new URL('../src/server.js', import.meta.url));
const sleep = (ms) => new Promise((r) => setTimeout(r, Math.max(0, ms)));
let dir, child, base, cookie, adminId;

const freePort = () => new Promise((resolve) => {
  const s = createServer().listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)); });
});

before(async () => {
  dir = mkdtempSync(join(tmpdir(), 'claude-tasks-aovivo-'));
  const port = await freePort();
  base = `http://localhost:${port}`;
  child = spawn(process.execPath, ['--no-warnings', SERVER], {
    env: { ...process.env, CLAUDE_TASKS_DB: join(dir, 't.db'), CLAUDE_TASKS_PORT: String(port), CLAUDE_TASKS_NO_OS_NOTIFY: '1' },
  });
  for (let i = 0; i < 50; i++) {
    try { await fetch(`${base}/api/auth/me`); break; } catch { await sleep(100); }
  }
  const res = await fetch(`${base}/api/auth/setup`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: base },
    body: JSON.stringify({ name: 'Bruno', email: 'bruno@ex.test', password: 'senha-forte' }),
  });
  cookie = res.headers.get('set-cookie').split(';')[0];
  adminId = (await res.json()).user.id;
});

after(() => {
  child.kill();
  rmSync(dir, { recursive: true, force: true });
});

test('consumir comandos de tela não muda a versão do quadro', () => {
  const store = new Store(join(dir, 'separado.db'));
  const u = store.createUser({ name: 'Ana', email: 'ana@ex.test', password: 'senha-forte-1', role: 'admin' });
  store.pushUiCommand(u.id, { type: 'open_task', id: 1 });
  const v = store.version();
  assert.equal(store.takeUiCommands(u.id).length, 1);
  assert.equal(store.version(), v);
});

test('gravação de outro processo vira "change"; comando de tela consumido não gera outro', async () => {
  const controller = new AbortController();
  const res = await fetch(`${base}/api/events`, { headers: { cookie }, signal: controller.signal });
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let text = '';
  let pendingRead = null;
  const until = async (re, ms = 5000) => {
    const deadline = Date.now() + ms;
    while (!re.test(text) && Date.now() < deadline) {
      pendingRead ??= reader.read();
      const r = await Promise.race([pendingRead, sleep(deadline - Date.now()).then(() => null)]);
      if (r) { pendingRead = null; text += decoder.decode(r.value || new Uint8Array(), { stream: true }); }
    }
    return re.test(text);
  };
  assert.ok(await until(/event: hello/));

  // Outra conexão com o mesmo banco, como o processo do MCP.
  const other = new Store(join(dir, 't.db'));
  other.createProject('Site', null, { key: 'WEB' });
  assert.ok(await until(/event: change/), 'a gravação de outro processo não chegou');

  text = '';
  other.pushUiCommand(adminId, { type: 'open_task', id: 1 });
  assert.ok(await until(/event: ui/), 'o comando de tela não chegou');
  // Depois do "ui", duas voltas do laço (700 ms cada) sem nenhum "change" novo.
  const afterUi = text.length;
  assert.equal(await until(/event: ui[\s\S]*event: change/, 1600), false, `change sobrando: ${text.slice(afterUi)}`);
  controller.abort();
});
