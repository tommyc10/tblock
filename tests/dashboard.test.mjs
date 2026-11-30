// tblock dashboard: the local server, its session list, its live stream, and the state it sends.
import { mkdirSync, mkdtempSync } from 'node:fs';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { card, createDashboard, serialise } from '../bin/dashboard.mjs';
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

test('a session says where it stands: working, then your turn with what it answered, then quiet', () => {
  const state = createState('abc12345', null);
  const t0 = Date.parse('2026-11-29T10:00:00Z');
  const at = (s) => new Date(t0 + s * 1000).toISOString();
  applyEvent(state, { type: 'session.start', timestamp: at(0), data: { startTime: at(0), context: { cwd: '/w/shop', branch: 'feat' } } });
  applyEvent(state, { type: 'user.message', timestamp: at(1), data: { content: '/tblock:tblock-mode add a CSV export' } });
  applyEvent(state, { type: 'assistant.turn_start', timestamp: at(1), data: {} });
  applyEvent(state, { type: 'assistant.message', timestamp: at(2), data: { content: 'Reading the export code first.' } });
  for (const [i, path] of ['a.ts', 'b.ts', 'c.ts'].entries()) {
    applyEvent(state, { type: 'tool.execution_start', timestamp: at(3 + i), data: { toolCallId: `r${i}`, toolName: 'Read', arguments: { file_path: path } } });
    applyEvent(state, { type: 'tool.execution_complete', timestamp: at(3 + i), data: { toolCallId: `r${i}`, success: true } });
  }
  applyEvent(state, { type: 'tool.execution_start', timestamp: at(7), data: { toolCallId: 'b1', toolName: 'Bash', arguments: { command: 'npm test' } } });
  const working = serialise(state, t0 + 8000);
  assert.equal(working.phase, 'working');
  assert.equal(working.since, t0 + 1000, 'working since the turn began');
  assert.equal(working.title, '/tblock-mode add a CSV export', 'the plugin prefix is dropped from a slash-command title');
  assert.deepEqual(working.steps.map((x) => [x.kind, x.tool, x.times]), [['say', 'says', 1], ['read', 'Read', 3], ['shell', 'Bash', 1]], 'three reads fold into one step');
  assert.deepEqual(working.steps[1].calls.map((c) => c.text), ['a.ts', 'b.ts', 'c.ts'], 'a folded step keeps each call');
  assert.equal(card(state, t0 + 8000).doing, 'Bash npm test', 'the rail says what the main agent is running');

  applyEvent(state, { type: 'tool.execution_complete', timestamp: at(9), data: { toolCallId: 'b1', success: true } });
  applyEvent(state, { type: 'assistant.message', timestamp: at(10), data: { content: 'Added the export and its test.' } });
  applyEvent(state, { type: 'assistant.turn_end', timestamp: at(10), data: {} });
  applyEvent(state, { type: 'user.message', timestamp: at(20), data: { content: 'now a JSON one' } });
  applyEvent(state, { type: 'assistant.turn_end', timestamp: at(21), data: {} });
  const waiting = serialise(state, t0 + 60_000);
  assert.equal(waiting.phase, 'waiting');
  assert.equal(waiting.since, t0 + 21_000, 'waiting since the turn ended');
  assert.deepEqual(waiting.turns.map((t) => [t.prompt, t.tools, t.answer]), [['/tblock:tblock-mode add a CSV export', 4, 'Added the export and its test.'], ['now a JSON one', 0, null]], 'an earlier turn closes on its answer');

  const quiet = card(state, t0 + 30 * 60_000);
  assert.deepEqual([quiet.phase, quiet.live, quiet.repo, quiet.branch], ['quiet', false, 'shop', 'feat'], 'no events for ten minutes reads as quiet');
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
    assert.match(sessions[0].title, /add a severity filter/, 'the rail names each session without opening it');
    assert.ok(['working', 'waiting'].includes(sessions[0].phase), sessions[0].phase);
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

test('the server refuses a request addressed to another host, so a rebound site cannot read sessions', async () => {
  const { claudeHome, copilotHome } = homes();
  const { server } = await serve({ claudeHome, copilotHome });
  const { port } = server.address();
  const status = (host) => new Promise((resolve, reject) => {
    request({ host: '127.0.0.1', port, path: '/api/sessions', headers: { host } }, (res) => { res.resume(); resolve(res.statusCode); }).on('error', reject).end();
  });
  try {
    assert.equal(await status(`evil.example:${port}`), 403, 'a foreign host name is refused');
    assert.equal(await status(`127.0.0.1:${port}`), 200, '127.0.0.1 is served');
    assert.equal(await status(`localhost:${port}`), 200, 'localhost is served');
  } finally {
    server.close();
  }
});
