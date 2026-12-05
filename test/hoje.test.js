// "Hoje" do painel segue o fuso do servidor, como o resto do sistema (prazos, atrasos, sprints),
// e não o UTC. Num fuso escolhido para que a data local seja diferente da data em UTC agora.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';

const SERVER = fileURLToPath(new URL('../src/server.js', import.meta.url));
// Etc/GMT-14 é UTC+14 e Etc/GMT+12 é UTC-12: um dos dois sempre está em outro dia em relação ao UTC.
const TZ = new Date().getUTCHours() >= 12 ? 'Etc/GMT-14' : 'Etc/GMT+12';
const localDay = () => new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(new Date());
let dir, child, base, cookie;

const freePort = () => new Promise((resolve) => {
  const s = createServer().listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)); });
});

before(async () => {
  dir = mkdtempSync(join(tmpdir(), 'claude-tasks-hoje-'));
  const port = await freePort();
  base = `http://localhost:${port}`;
  child = spawn(process.execPath, ['--no-warnings', SERVER], {
    env: { ...process.env, TZ, CLAUDE_TASKS_DB: join(dir, 't.db'), CLAUDE_TASKS_PORT: String(port), CLAUDE_TASKS_NO_OS_NOTIFY: '1' },
  });
  for (let i = 0; i < 50; i++) {
    try { await fetch(`${base}/api/auth/me`); break; } catch { await new Promise((r) => setTimeout(r, 100)); }
  }
  const res = await fetch(`${base}/api/auth/setup`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: base },
    body: JSON.stringify({ name: 'Bruno', email: 'bruno@ex.test', password: 'senha-forte' }),
  });
  cookie = res.headers.get('set-cookie').split(';')[0];
});

after(() => {
  child.kill();
  rmSync(dir, { recursive: true, force: true });
});

test('/api/state manda o dia de hoje no fuso do servidor', async () => {
  assert.notEqual(localDay(), new Date().toISOString().slice(0, 10), 'o fuso do teste deveria estar em outro dia');
  const state = await (await fetch(`${base}/api/state`, { headers: { cookie } })).json();
  assert.equal(state.today, localDay());
});

test('o nome do CSV exportado usa o dia de hoje no fuso do servidor', async () => {
  const res = await fetch(`${base}/api/export.csv`, { headers: { cookie } });
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-disposition'), new RegExp(`tarefas-todas-${localDay()}\\.csv`));
});
