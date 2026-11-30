// `tblock dashboard`: a local page with the overview (spend, sessions, PRs, health, roles) and a live
// agent view of one session. The overview comes from tblock's own `--json` commands; the agent view
// tails a session with the same reader and folding `tblock watch` uses, and streams each change to the
// page over server-sent events. Binds 127.0.0.1 only. Node built-ins only.
import { execFile } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { basename, join } from 'node:path';
import { allSessions, modelInfo, openSession, stepsOf, trouble } from './watch.mjs';

const LIVE_MS = 10 * 60 * 1000;
const RAIL_SIZE = 30;
const STEP_CAP = 160;
const OVERVIEW_TTL_MS = 20 * 1000;
const PAGES = { '/': 'overview.html', '/agents': 'agents.html' };
const LOCAL_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]']);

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

// Harness notices arrive as user messages wrapped in tags, so the first prompt a person typed names the session.
const isNotice = (p) => Boolean(p) && p.trimStart().startsWith('<');
const titleOf = (state) => (state.title || state.tasks.map((t) => t.prompt).find((p) => p && !isNotice(p))?.slice(0, 80) || state.id.slice(0, 8)).replace(/^\/tblock:/, '/');
const live = (state, now) => !state.ended && now - (state.last || 0) < LIVE_MS;

// Where the session stands, for a person deciding where to look: working, waiting on them, quiet, or ended.
// `since` is when that started, so the page can say "waiting 4m".
export function standing(state, now = Date.now()) {
  if (state.ended) return { phase: 'ended', since: state.endedAt || state.last };
  if (!live(state, now)) return { phase: 'quiet', since: state.last };
  if (state.busy) return { phase: 'working', since: state.tasks.at(-1)?.at || state.started };
  return { phase: 'waiting', since: state.idleSince || state.last };
}

const contextOf = (state) => {
  if (!state.context) return null;
  const { window } = modelInfo(state.model);
  return { used: state.context, window: window && state.context <= window ? window : null, compactions: state.compactions };
};

// One row of the session rail: enough to tell sessions apart and see which one needs you.
export function card(state, now = Date.now()) {
  const doing = [...state.running.values()].filter((r) => r.agent === 'main' && r.kind !== 'agent').at(-1);
  const agents = [...state.agents.values()];
  return {
    id: state.id, harness: state.harness, title: titleOf(state), repo: state.cwd ? basename(state.cwd) : null, branch: state.branch,
    live: live(state, now), ...standing(state, now), trouble: trouble(state, now), last: state.last, started: state.started,
    doing: doing ? `${doing.name} ${doing.target}` : null, says: state.says?.text.replace(/\s+/g, ' ').slice(0, 200) || null,
    cost: state.cost, context: contextOf(state), agents: { running: live(state, now) ? agents.filter((a) => a.status === 'running').length : 0, total: agents.length },
    files: state.files.size, tools: state.tools,
  };
}

// One turn's steps for the story: what the main agent said, and runs of one tool folded into one step.
const stepOut = (x) => ({
  key: x.key, kind: x.kind, tool: x.tool, agent: x.agent, at: x.at, end: x.latest.end || null, times: x.times,
  text: String(x.kind === 'say' ? x.full || x.text : x.text || '').slice(0, x.kind === 'say' ? 2400 : 240),
  calls: x.times > 1 ? x.calls.slice(-40).map((c) => ({ at: c.at, end: c.end || null, text: String(c.text || '').slice(0, 240), fail: c.kind === 'fail' })) : null,
});

// One session's state as plain data for the page.
export function serialise(state, now = Date.now()) {
  const agents = [...state.agents.values()].map((a) => ({
    key: a.key, name: a.name, display: a.display, model: a.model, effort: a.effort, status: a.status, started: a.started,
    duration: a.duration, tools: a.tools, says: a.says?.text || null,
  }));
  const running = [...state.running.values()].map((r) => ({ agent: r.agent, name: r.name, target: r.target, at: r.at }));
  const lastBy = {};
  for (const row of state.activity) if (row.tool && row.kind !== 'say' && row.kind !== 'you') lastBy[row.agent] = { tool: row.tool, text: row.text, at: row.at };
  const last = state.tasks.length - 1;
  // Each earlier turn closes on what the main agent last said in it: usually the answer.
  const answers = {};
  for (const row of state.activity) if (row.kind === 'say' && row.agent === 'main') answers[row.task] = row.full || row.text;
  const turns = state.tasks.map((t, i) => ({
    prompt: t.prompt, notice: isNotice(t.prompt), at: t.at, endAt: t.endAt, tools: t.tools, agents: t.agents, files: t.files.size, errors: t.errors,
    broke: Boolean(t.broke), answer: i === last ? null : String(answers[i] || '').slice(0, 1200) || null,
  }));
  return {
    id: state.id, harness: state.harness, title: titleOf(state), cwd: state.cwd, repo: state.cwd ? basename(state.cwd) : null,
    branch: state.branch, started: state.started, last: state.last, ended: state.ended, busy: state.busy, live: live(state, now),
    ...standing(state, now), trouble: trouble(state, now), context: contextOf(state),
    model: state.model, effort: state.effort, says: state.says?.text || null, prompt: state.prompt, tokens: state.tokens, cost: state.cost, tools: state.tools, errors: state.errors,
    agents, running, lastBy, turns, steps: last < 0 ? [] : stepsOf(state, last).slice(-STEP_CAP).map(stepOut),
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
  // One reader per session, shared by the rail and every stream, so each log is read once and then tailed.
  const views = new Map();
  const viewOf = (s) => {
    let v = views.get(s.id);
    if (!v) { v = { view: openSession(s), mtime: -1 }; views.set(s.id, v); }
    if (v.mtime !== s.mtime) { v.view.pull(); v.mtime = s.mtime; }
    return v.view;
  };

  return createServer(async (req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    try {
      // Binding to 127.0.0.1 is not enough: a site can point its own hostname here (DNS rebinding) and
      // read these transcripts from the browser. Only answer requests addressed to this machine by name.
      if (!LOCAL_HOSTS.has((req.headers.host || '').replace(/:\d+$/, ''))) return send(res, 403, 'text/plain', 'Open the dashboard at 127.0.0.1');
      if (req.method !== 'GET') return send(res, 405, 'text/plain', 'GET only');
      if (PAGES[url.pathname]) return send(res, 200, 'text/html; charset=utf-8', readFileSync(join(plugin, 'dashboard', PAGES[url.pathname])));
      if (url.pathname === '/api/overview') return send(res, 200, 'application/json', JSON.stringify(await overview()));
      if (url.pathname === '/api/sessions') {
        const now = Date.now();
        const rows = allSessions(copilotHome, claudeHome).slice(0, RAIL_SIZE).map((s) => ({ ...card(viewOf(s).state, now), mtime: s.mtime }));
        return send(res, 200, 'application/json', JSON.stringify(rows));
      }
      if (url.pathname === '/api/stream') {
        const id = url.searchParams.get('id');
        const all = allSessions(copilotHome, claudeHome);
        const s = (id && all.find((x) => x.id === id || x.id.startsWith(id))) || all[0];
        if (!s) return send(res, 404, 'text/plain', 'no sessions yet');
        res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', connection: 'keep-alive' });
        const view = viewOf(s);
        const push = () => res.write(`data: ${JSON.stringify(serialise(view.state))}\n\n`);
        push();
        // Push only when something the page shows changed; it ticks its own timers from the timestamps.
        // The trouble text is in the mark so "no output for 3m" appears without a new event.
        const mark = (st) => `${st.seq}|${st.busy}|${st.running.size}|${[...st.agents.values()].map((a) => a.status).join()}|${st.tokens}|${st.ended}|${trouble(st)?.level}|${live(st, Date.now())}`;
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
