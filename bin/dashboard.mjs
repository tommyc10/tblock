// `tblock dashboard`: a local page with the overview (spend, sessions, PRs, health, roles) and a live
// agent view of one session. The overview comes from tblock's own `--json` commands; the agent view
// tails a session with the same reader and folding `tblock watch` uses, and streams each change to the
// page over server-sent events. Binds 127.0.0.1 only. Node built-ins only.
import { execFile } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { basename, join } from 'node:path';
import { allSessions, openSession } from './watch.mjs';

const LIVE_MS = 10 * 60 * 1000;
const OVERVIEW_TTL_MS = 20 * 1000;
const PAGES = { '/': 'overview.html', '/agents': 'agents.html' };

const run = (file, args, opts = {}) => new Promise((resolve) => {
  execFile(file, args, { timeout: 30000, maxBuffer: 32 * 1024 * 1024, ...opts }, (error, stdout) => resolve(error ? null : stdout));
});
const json = async (promise) => { try { return JSON.parse(await promise); } catch { return null; } };

// The shape the overview page draws, from the same commands a user can run by hand.
export async function buildOverview({ plugin, cwd, env = process.env, now = Date.now() }) {
  const cli = (...args) => json(run(process.execPath, [join(plugin, 'bin', 'tblock.mjs'), ...args, '--json'], { cwd, env }));
  const [usage, byModel, log, doctor, roles, prs] = await Promise.all([
    cli('usage', '--since=14d'), cli('usage', '--since=14d', '--by=model'), cli('log', '--since=today'), cli('doctor'), cli('roles'),
    json(run('gh', ['pr', 'list', '--state', 'all', '--limit', '8', '--json', 'number,title,state,mergedAt,headRefName,additions,deletions,url'], { cwd, env })),
  ]);
  const runs = (log?.runs || []).map((x) => ({
    id: x.id, title: x.title || x.prompt?.slice(0, 80) || 'Untitled', harness: x.harness, repo: x.cwd ? basename(x.cwd) : '', branch: x.branch,
    live: Boolean(x.live), started: x.started, last: x.last, cost: x.cost || 0, files: (x.files || []).length, agents: (x.agents || []).length,
  })).sort((a, b) => b.last - a.last);
  const rolesBy = {};
  for (const [h, v] of Object.entries(roles?.harnesses || {})) rolesBy[h] = Object.entries(v.roles || {}).map(([role, e]) => ({ role, entries: e.map((x) => x.model + (x.effort ? ` @ ${x.effort}` : '')) }));
  return {
    generated: now, version: doctor?.version || null,
    spend: (usage?.rows || []).map((x) => ({ day: x.key, cost: x.cost || 0, tokens: x.tokens, sessions: x.sessions, cacheHit: x.cacheHit })),
    total: { cost: usage?.total?.cost || 0, tokens: usage?.total?.tokens || 0, cacheHit: usage?.total?.cacheHit || 0, sessions: usage?.total?.sessions || 0 },
    models: (byModel?.rows || []).map((x) => ({ model: x.key, cost: x.cost ?? null, tokens: x.tokens })),
    today: { totals: log?.totals || { sessions: 0, live: 0, cost: 0 }, runs },
    checks: doctor?.checks || [], roles: rolesBy, preset: roles?.preset || null,
    prs: (prs || []).map((p) => ({ n: p.number, title: p.title, state: p.state, merged: p.mergedAt, add: p.additions, del: p.deletions, url: p.url, branch: p.headRefName })),
  };
}

// Recent sessions from both harnesses, newest first, with whether each is still going.
export function listRecent({ copilotHome, claudeHome, now = Date.now(), limit = 30 }) {
  return allSessions(copilotHome, claudeHome).slice(0, limit).map((s) => ({ id: s.id, harness: s.harness, mtime: s.mtime, live: now - s.mtime < LIVE_MS }));
}

// One session's state as plain data for the page.
export function serialise(state, now = Date.now()) {
  const agents = [...state.agents.values()].map((a) => ({
    key: a.key, name: a.name, display: a.display, model: a.model, effort: a.effort, status: a.status, started: a.started,
    duration: a.duration, tools: a.tools, says: a.says?.text || null,
  }));
  const running = [...state.running.values()].map((r) => ({ agent: r.agent, name: r.name, target: r.target, at: r.at }));
  const lastBy = {};
  for (const row of state.activity) if (row.tool && row.kind !== 'say' && row.kind !== 'you') lastBy[row.agent] = { tool: row.tool, text: row.text, at: row.at };
  // Harness notices arrive as user messages wrapped in tags, so the first prompt a person typed names the session.
  const typed = state.tasks.map((t) => t.prompt).find((p) => p && !p.trimStart().startsWith('<'));
  return {
    id: state.id, harness: state.harness, title: state.title || typed?.slice(0, 80) || state.id.slice(0, 8), cwd: state.cwd, repo: state.cwd ? basename(state.cwd) : null,
    branch: state.branch, started: state.started, last: state.last, ended: state.ended, busy: state.busy, live: !state.ended && now - (state.last || 0) < LIVE_MS,
    model: state.model, effort: state.effort, says: state.says?.text || null, prompt: state.prompt, tokens: state.tokens, cost: state.cost, tools: state.tools, errors: state.errors,
    agents, running, lastBy,
    activity: state.activity.filter((r) => r.kind !== 'you').slice(-40).map((r) => ({ seq: r.seq, at: r.at, agent: r.agent, kind: r.kind, tool: r.tool, text: String(r.text || '').slice(0, 240), end: r.end || null })),
    files: [...state.files.entries()].map(([path, f]) => ({ path, kind: f.kind, added: f.added, removed: f.removed })),
  };
}

export function createDashboard({ plugin, copilotHome, claudeHome, cwd = process.cwd(), env = process.env, pollMs = 600 }) {
  let cached = null;
  const overview = async () => {
    if (cached && Date.now() - cached.at < OVERVIEW_TTL_MS) return cached.data;
    const data = await buildOverview({ plugin, cwd, env });
    cached = { at: Date.now(), data };
    return data;
  };
  const send = (res, status, type, body) => { res.writeHead(status, { 'content-type': type, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' }); res.end(body); };

  return createServer(async (req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    try {
      if (req.method !== 'GET') return send(res, 405, 'text/plain', 'GET only');
      if (PAGES[url.pathname]) return send(res, 200, 'text/html; charset=utf-8', readFileSync(join(plugin, 'dashboard', PAGES[url.pathname])));
      if (url.pathname === '/api/overview') return send(res, 200, 'application/json', JSON.stringify(await overview()));
      if (url.pathname === '/api/sessions') return send(res, 200, 'application/json', JSON.stringify(listRecent({ copilotHome, claudeHome })));
      if (url.pathname === '/api/stream') {
        const id = url.searchParams.get('id');
        const all = allSessions(copilotHome, claudeHome);
        const s = (id && all.find((x) => x.id === id || x.id.startsWith(id))) || all[0];
        if (!s) return send(res, 404, 'text/plain', 'no sessions yet');
        res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', connection: 'keep-alive' });
        const view = openSession(s);
        view.pull();
        const push = () => res.write(`data: ${JSON.stringify(serialise(view.state))}\n\n`);
        push();
        // Push only when something the page shows changed; it ticks its own timers from the timestamps.
        const mark = (st) => `${st.seq}|${st.busy}|${st.running.size}|${[...st.agents.values()].map((a) => a.status).join()}|${st.tokens}|${st.ended}`;
        let seen = mark(view.state);
        const timer = setInterval(() => {
          view.pull();
          const now = mark(view.state);
          if (now !== seen) { seen = now; push(); } else res.write(': idle\n\n');
        }, pollMs);
        req.on('close', () => clearInterval(timer));
        return undefined;
      }
      return send(res, 404, 'text/plain', 'not found');
    } catch (error) {
      return send(res, 500, 'text/plain', String(error?.message || error));
    }
  });
}

// Starts the server on 127.0.0.1 and resolves with its address.
export function startDashboard(options, port = 4848) {
  const server = createDashboard(options);
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => resolve({ server, url: `http://127.0.0.1:${server.address().port}` }));
  });
}
