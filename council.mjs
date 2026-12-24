import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { setTimeout as wait } from 'node:timers/promises';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { commands } from './commands.mjs';
import { command, request } from './engine.mjs';
import { devin } from './providers.mjs';

const base = `http://127.0.0.1:${Number(process.env.QUORUM_PORT || 4381)}`;
async function api(path, data) {
  const res = await fetch(`${base}/api/${path}`, {
    method: data ? 'POST' : 'GET', headers: { 'X-Quorum': 'local', 'Content-Type': 'application/json' },
    body: JSON.stringify(data), redirect: 'error',
  }).catch(() => { throw new Error('Start the local Quorum server with npm start first.'); });
  const result = await res.json();
  if (!res.ok) throw new Error(result.error);
  return result;
}

function summary(s, transcript = false) {
  const { id, status, round, rounds, error, calls, limit } = s;
  return { id, parentId: s.parentId, url: `${base}/#${id}`, status, round, rounds, calls, limit, error,
    members: s.members, judge: s.judge, mode: s.mode, promptOnly: !!s.promptOnly,
    rankings: s.rankings, sources: s.sources, sourceWarning: s.sourceWarning,
    usage: s.turns.map(({ id, round, final, model, usage }) => ({ id, round, final, model, usage })),
    errors: s.turns.filter(t => t.error), result: s.turns.find(t => t.final)?.answer,
    transcript: transcript ? s.turns : undefined };
}

async function serve() {
  const server = new McpServer({ name: 'quorum', version: '1.0.0' });
  const text = value => ({ content: [{ type: 'text', text: JSON.stringify(value) }] });
  for (const { name, label, example } of commands) {
    server.registerPrompt(name, {
      description: `${label}. Example: /${name} ${example}`,
      argsSchema: { question: z.string().min(1) },
    }, ({ question }) => ({ messages: [{ role: 'user', content: { type: 'text',
      text: `Use Quorum council_start with topic ${JSON.stringify(`/${name} ${question}`)}. Send only this question. Poll council_status and report the verdict and any dissent.` } }] }));
  }
  server.registerTool('council_history', {
    description: 'Find local Quorum sessions by title or mode. Returns summaries, not full transcripts.',
    inputSchema: { query: z.string().max(200).default(''), limit: z.number().int().min(1).max(100).default(20) },
  }, async ({ query, limit }) => text((await api('debates')).filter(s =>
    `${s.topic} ${s.mode}`.toLowerCase().includes(query.toLowerCase())).slice(0, limit)));
  server.registerTool('council_models', {
    description: 'Check model connections. Auto prefers Claude Code, Codex and Antigravity, then Devin and configured APIs.',
    inputSchema: {},
  }, async () => {
    const { models, modes, maxCalls, clients } = await api('config');
    return text({ models, modes, maxCalls, clients, commands });
  });
  server.registerTool('council_start', {
    description: 'Start a debate only on user request. Sends topic, supplied context and replies to selected providers; may incur charges. Pass only approved context. Poll council_status for the verdict.',
    inputSchema: request,
  }, async args => text(summary(await api('debates', args))));
  server.registerTool('council_status', {
    description: 'Read progress and final verdict. Optionally wait up to 15 seconds or include the full transcript.',
    inputSchema: { id: z.uuid(), transcript: z.boolean().optional(), waitSeconds: z.number().int().min(0).max(15).optional() },
  }, async ({ id, transcript, waitSeconds = 0 }) => {
    const end = Date.now() + waitSeconds * 1000;
    let state = await api(`debates/${id}`);
    while (Date.now() < end && ['running', 'synthesizing'].includes(state.status)) {
      await wait(1000);
      state = await api(`debates/${id}`);
    }
    return text(summary(state, transcript));
  });
  server.registerTool('council_control', {
    description: 'Add a note for subsequent rounds, pause after this round, resume, finish after this round or stop.',
    inputSchema: { id: z.uuid(), ...command.shape },
  }, async ({ id, ...args }) => text(summary(await api(`debates/${id}`, args))));
  await server.connect(new StdioServerTransport());
}

async function main([op, ...args]) {
  if (op === 'commands' || op === '/help') {
    return console.log(commands.map(c => `/${c.name}  ${c.label}\n  node council.mjs /${c.name} "${c.example}"`).join('\n'));
  }
  if (op?.startsWith('/')) {
    args.unshift(op);
    op = 'ask';
  }
  if (op === 'mcp') return serve();
  if (op === 'login') {
    const result = spawnSync(devin, ['auth', 'login'], { stdio: 'inherit' });
    if (result.error) throw result.error;
    process.exitCode = result.status ?? 1;
    return;
  }
  if (op === 'models') return console.log((await api('config', { refresh: true })).models);
  if (op === 'mcp-config') return console.log(JSON.stringify((await api('config')).mcp, null, 2));
  if (op === 'list') return console.table(await api('debates'));
  if (op === 'show' || op === 'control') {
    const [id, action, ...message] = args;
    if (!z.uuid().safeParse(id).success) throw new Error('Expected debate ID.');
    const data = op === 'control' ? { action, text: message.join(' ') || undefined } : undefined;
    return console.log(JSON.stringify(summary(await api(`debates/${id}`, data), true), null, 2));
  }
  if (op !== 'ask') return console.log(`node council.mjs ask "Question" [--mode brainstorm] [--rounds 3] [--members claude,gpt] [--context file] [--guided] [--prompt-only] [--peer-review] [--judge-only] [--criteria "criteria"] [--papers "public search phrase"] [--detach]
Or: node council.mjs /quick "Question" | commands | models | list | show ID | control ID pause|resume|finish|stop|note [text] | mcp-config | mcp | login`);
  const { positionals, values } = parseArgs({ args, allowPositionals: true, options: {
    mode: { type: 'string' }, rounds: { type: 'string' }, members: { type: 'string' }, judge: { type: 'string' },
    guided: { type: 'boolean' }, detach: { type: 'boolean' }, context: { type: 'string' },
    'prompt-only': { type: 'boolean' },
    'peer-review': { type: 'boolean' }, 'judge-only': { type: 'boolean' },
    criteria: { type: 'string' }, papers: { type: 'string' },
  } });
  let state = await api('debates', {
    topic: positionals.join(' '), mode: values.mode, judge: values.judge, guided: values.guided, promptOnly: values['prompt-only'],
    peerReview: values['peer-review'], judgeOnly: values['judge-only'], criteria: values.criteria, searchQuery: values.papers,
    context: values.context ? readFileSync(values.context, 'utf8') : undefined,
    rounds: values.rounds ? Number(values.rounds) : undefined,
    members: values.members?.split(',').map(id => ({ id })),
  });
  console.error(summary(state).url);
  if (values.detach) return;
  while (['running', 'synthesizing'].includes(state.status)) {
    await wait(1000);
    state = await api(`debates/${state.id}`);
  }
  if (state.error) throw new Error(state.error);
  if (state.sourceWarning) console.error(state.sourceWarning);
  for (const source of state.sources ?? []) console.error(`[${source.id}] ${source.title} ${source.url}`);
  console.log(summary(state).result || `Status: ${state.status}. Continue in the browser.`);
}

main(process.argv.slice(2)).catch(e => { console.error(e.message); process.exitCode = 1; });
