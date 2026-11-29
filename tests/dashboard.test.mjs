// tblock dashboard: the local server, its session list, its live stream, and the state it sends.
import { mkdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createDashboard, serialise } from '../bin/dashboard.mjs';
import { applyEvent, createState } from '../bin/watch.mjs';
import { CLAUDE_DEMO_ID, claudeSessionRecords, writeClaudeSession } from './fixtures/watch-claude-session.mjs';

const PLUGIN = join(dirname(fileURLToPath(import.meta.url)), '..');

function homes() {
  const home = mkdtempSync(join(tmpdir(), 'tblock-dash-'));
  const claudeHome = join(home, '.claude');
  const copilotHome = join(home, '.copilot');
  mkdirSync(copilotHome, { recursive: true });
  writeClaudeSession(claudeHome, claudeSessionRecords({ start: Date.now() - 60_000, finished: false }));
  return { home, claudeHome, copilotHome };
}

async function serve(opts) {
  const server = createDashboard({ plugin: PLUGIN, pollMs: 50, ...opts });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return { server, base: `http://127.0.0.1:${server.address().port}` };
}

// The first `data:` message of a server-sent event stream.
async function firstEvent(url) {
  const ctrl = new AbortController();
  const res = await fetch(url, { signal: ctrl.signal });
  const reader = res.body.getReader();
  let text = '';
  while (!text.includes('\n\n')) text += new TextDecoder().decode((await reader.read()).value);
  ctrl.abort();
  return JSON.parse(text.split('\n\n')[0].replace(/^data: /, ''));
}

test('the session state names it by the prompt a person typed, not a harness notice', () => {
  const state = createState('abc12345', null);
  const at = (s) => new Date(Date.parse('2026-11-29T10:00:00Z') + s * 1000).toISOString();
  applyEvent(state, { type: 'session.start', timestamp: at(0), data: { startTime: at(0), context: { cwd: '/w/shop', branch: 'feat' } } });
  applyEvent(state, { type: 'user.message', timestamp: at(1), data: { content: 'add a CSV export' } });
  applyEvent(state, { type: 'user.message', timestamp: at(9), data: { content: '<task-notification>agent finished</task-notification>' } });
  applyEvent(state, { type: 'subagent.started', timestamp: at(2), data: { toolCallId: 't1', agentName: 'Build export', agentDisplayName: 'tblock:delegate', model: 'sonnet' } });
  applyEvent(state, { type: 'tool.execution_start', timestamp: at(3), agentId: 't1', data: { toolCallId: 'c1', toolName: 'Bash', arguments: { command: 'npm test' } } });
  const s = serialise(state, Date.parse(at(10)));
  assert.equal(s.title, 'add a CSV export');
  assert.equal(s.repo, 'shop');
  assert.deepEqual(s.agents.map((a) => [a.name, a.model, a.status]), [['Build export', 'sonnet', 'running']]);
  assert.deepEqual(s.running.map((r) => [r.agent, r.target]), [['Build export', 'npm test']]);
  assert.equal(s.lastBy['Build export'].text, 'npm test');
});

test('the server serves both pages, lists sessions, and streams a session with its agents', async () => {
  const { claudeHome, copilotHome } = homes();
  const { server, base } = await serve({ claudeHome, copilotHome });
  try {
    for (const [path, mark] of [['/', '<title>tblock</title>'], ['/agents', '<title>tblock agents</title>']]) {
      const res = await fetch(base + path);
      assert.equal(res.status, 200, path);
      assert.match(await res.text(), new RegExp(mark));
    }
    const sessions = await (await fetch(base + '/api/sessions')).json();
    assert.deepEqual(sessions.map((s) => [s.id, s.harness, s.live]), [[CLAUDE_DEMO_ID, 'claude-code', true]]);
    const snap = await firstEvent(`${base}/api/stream?id=${CLAUDE_DEMO_ID.slice(0, 8)}`);
    assert.equal(snap.id, CLAUDE_DEMO_ID);
    assert.equal(snap.harness, 'claude-code');
    assert.match(snap.title, /add a severity filter/);
    assert.deepEqual(snap.agents.map((a) => a.name).sort(), ['Add the filter', 'Review the filter']);
    assert.ok(snap.files.some((f) => f.path.endsWith('AlertsPage.tsx')), 'a subagent edit counts as a changed file');
    assert.equal((await fetch(base + '/nope')).status, 404);
    assert.equal((await fetch(base + '/api/sessions', { method: 'POST' })).status, 405);
  } finally {
    server.close();
  }
});

test('the overview is built from tblock\'s own commands, and still answers with nothing to read', async () => {
  const { home, claudeHome, copilotHome } = homes();
  const env = { HOME: home, USERPROFILE: home, PATH: dirname(process.execPath), NO_COLOR: '1' };
  const { server, base } = await serve({ claudeHome, copilotHome, cwd: home, env });
  try {
    const o = await (await fetch(base + '/api/overview')).json();
    assert.ok(o.version, 'doctor gave the version');
    assert.ok(Array.isArray(o.spend) && Array.isArray(o.checks) && Array.isArray(o.prs));
    assert.ok(o.checks.some((c) => c.check === 'Roles'), 'doctor checks come through');
    assert.deepEqual(o.prs, [], 'no gh on PATH means no PRs, not an error');
  } finally {
    server.close();
  }
});

test('the server only listens on this machine', async () => {
  const { claudeHome, copilotHome } = homes();
  const { startDashboard } = await import('../bin/dashboard.mjs');
  const { server, url } = await startDashboard({ plugin: PLUGIN, claudeHome, copilotHome }, 0);
  try {
    assert.equal(server.address().address, '127.0.0.1');
    assert.match(url, /^http:\/\/127\.0\.0\.1:\d+$/);
  } finally {
    server.close();
  }
});
