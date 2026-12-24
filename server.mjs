import { createServer } from 'node:http';
import { mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ZodError } from 'zod';
import { Debate, modes, prepare } from './engine.mjs';
import { discover, generate } from './providers.mjs';
import { estimateOutput } from './usage.mjs';

const port = Number(process.env.QUORUM_PORT || 4381);
const maxCalls = Number(process.env.QUORUM_MAX_CALLS || 25);
if (!Number.isInteger(maxCalls) || maxCalls < 0) throw new Error('Invalid QUORUM_MAX_CALLS');
const dir = process.env.QUORUM_HOME || join(homedir(), '.quorum');
const file = id => join(dir, `${id}.json`);
const active = new Map();
const history = new Map();
let desktopClosed = false;
const mcp = { mcpServers: { quorum: {
  command: process.execPath, args: [fileURLToPath(new URL('council.mjs', import.meta.url)), 'mcp'],
  env: { QUORUM_PORT: String(port) },
} } };

function indexSession({ id, topic, created, status, mode, parentId }) {
  history.set(id, { id, topic: topic.slice(0, 120), created, status, mode, parentId });
}

function save(s) {
  const { id } = s;
  writeFileSync(file(id) + '.tmp', JSON.stringify(s), { mode: 0o600 });
  renameSync(file(id) + '.tmp', file(id));
  indexSession(s);
}

function launch(debate) {
  if (active.size >= 4) throw new Error('Finish a debate before starting another (four active).');
  const { id } = debate.state;
  active.set(id, debate);
  debate.run().finally(() => {
    active.delete(id);
    if (desktopClosed && !active.size) server.close();
  });
  return debate.state;
}

function restore() {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  for (const name of readdirSync(dir).filter(n => /^[\da-f-]{36}\.json$/.test(n))) {
    const s = JSON.parse(readFileSync(join(dir, name), 'utf8'));
    if (name !== `${s.id}.json`) continue;
    // Old clients queued copy/paste prompts without dispatching anything. Preserve
    // their original files until the owner explicitly starts the saved question.
    if (s.status === 'running' && s.round === 1 && s.calls === 0 &&
        s.members.every(m => m.route === 'manual') && s.turns.every(t => t.prompt && !t.answer)) {
      s.status = 'draft';
    }
    if (['paused', 'synthesizing', 'running'].includes(s.status)) {
      save({ ...s, status: 'stopped', error: 'Server restarted. No requests were retried.' });
    } else {
      indexSession(s);
    }
  }
}

let catalog = await discover();

function readSession(id) {
  const saved = JSON.parse(readFileSync(file(id), 'utf8'));
  if (history.get(id).status !== 'draft') {
    for (const turn of saved.turns) {
      if (turn.answer && !turn.usage) turn.usage = estimateOutput(turn.answer);
    }
    return saved;
  }
  const members = saved.members.flatMap(({ id, role }) => {
    const model = catalog.models.find(m => m.id === id);
    return model?.preferred ? [{ id, role, route: model.preferred }] : [];
  });
  const judge = members.find(m => m.id === saved.judge)?.id ?? members[0]?.id;
  return { ...saved, status: 'draft', turns: [], round: 0, members, judge,
    limit: members.length * saved.rounds + 1 };
}

async function api(path, body) {
  if (path === '/api/config' && (!body || body.refresh)) {
    if (body?.refresh) catalog = await discover();
    return { ...catalog, modes, mcp, maxCalls };
  }
  if (path === '/api/debates') {
    if (!body) return [...history.values()].sort((a, b) => b.created - a.created);
    if (body.parentId && history.get(body.parentId)?.status !== 'complete')
      throw new Error('Open a completed debate to ask a follow-up.');
    if (Array.isArray(body.members) && body.members.some(m => m?.route === 'manual')) {
      throw new Error('This tab is using an older Quorum version. Refresh it to use connected models.');
    }
    return launch(new Debate(prepare(body, catalog.models, maxCalls), generate, save));
  }
  const id = path.match(/^\/api\/debates\/([a-f0-9-]{36})$/)?.[1];
  if (!id || !history.has(id)) throw new Error('Unknown debate.');
  const debate = active.get(id);
  if (body?.action === 'start' && history.get(id).status === 'draft') {
    const { topic, context, mode, rounds, members, judge, created, notes } = readSession(id);
    const spec = prepare({ topic, context, mode, rounds, members, judge }, catalog.models, maxCalls);
    const run = new Debate(spec, generate, save);
    Object.assign(run.state, { id, created, notes });
    return launch(run);
  }
  if (body) {
    if (!debate) throw new Error('Debate has ended.');
    debate.control(body);
  }
  return debate?.state ?? readSession(id);
}

const types = { js: 'text/javascript', css: 'text/css', woff2: 'font/woff2', svg: 'image/svg+xml', webp: 'image/webp' };
const server = createServer(async (req, res) => {
  const path = req.url;
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Security-Policy', "default-src 'self'; base-uri 'none'; frame-ancestors 'none'; object-src 'none'; form-action 'none'");
  if (![ `127.0.0.1:${port}`, `localhost:${port}` ].includes(req.headers.host) ||
      (req.headers.origin && req.headers.origin !== `http://${req.headers.host}`) ||
      !['GET', 'POST'].includes(req.method)) return res.writeHead(403).end();
  if (path === '/favicon.ico') return res.writeHead(204).end();
  if (!path.startsWith('/api/')) {
    const index = path === '/';
    const type = index ? 'text/html' : types[path.split('.').at(-1)];
    if (!index && (!type || !/^\/[\w-]+\.\w+$/.test(path))) return res.writeHead(404).end();
    try {
      const data = readFileSync(new URL(index ? './web/index.html' : `./dist${path}`, import.meta.url));
      return res.writeHead(200, { 'Content-Type': type }).end(data);
    } catch { return res.writeHead(404).end(); }
  }
  if (req.headers['x-quorum'] !== 'local') return res.writeHead(403).end();
  res.setHeader('Content-Type', 'application/json');
  try {
    let body;
    if (req.method === 'POST') {
      let raw = '';
      req.setEncoding('utf8');
      for await (const part of req) {
        raw += part;
        if (raw.length > 100000) throw new Error('Request too large.');
      }
      body = JSON.parse(raw);
      if (!body || typeof body !== 'object') throw new Error('Expected JSON object.');
    }
    res.end(JSON.stringify(await api(path, body)));
  } catch (e) {
    res.writeHead(400).end(JSON.stringify({ error: e instanceof ZodError ? e.issues[0].message : e.message }));
  }
});

server.listen(port, '127.0.0.1', () => {
  restore();
  // Only the app-owned process receives this pipe. Never stop a separate CLI server.
  if (process.argv.includes('--desktop')) {
    process.stdin.on('end', () => {
      desktopClosed = true;
      if (!active.size) server.close();
    });
    process.stdin.resume();
  }
  console.log(`Quorum: http://127.0.0.1:${port} | Devin: ${catalog.status} | transcripts: ${dir}`);
});
