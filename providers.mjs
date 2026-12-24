import { execFile } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { askNative, cliEnvironment, isNative, nativeClients } from './native.mjs';
import { apiResult, tokens } from './usage.mjs';

const run = promisify(execFile);
const bundled = '/Applications/Devin.app/Contents/Resources/app/extensions/windsurf/devin/bin/devin';
export const devin = process.env.DEVIN_BIN || (existsSync(bundled) ? bundled : 'devin');
const env = process.env;
const definitions = [
  ['claude', 'Claude', 'Strategist', 'opus', 'ANTHROPIC_API_KEY', 'claude-sonnet-4-6'],
  ['gpt', 'GPT', 'Critic', 'codex', 'OPENAI_API_KEY', 'gpt-5.4-mini'],
  ['gemini', 'Gemini', 'Researcher', 'gemini', 'GEMINI_API_KEY', 'gemini-3.5-flash-lite'],
  ['swe', 'Devin SWE', 'Engineer', 'swe'],
  ['deepseek', 'DeepSeek', 'Analyst'],
  ['grok', 'Grok', 'Challenger'],
  ['local', 'Ollama', 'Reviewer'],
];

export async function discover() {
  const native = nativeClients();
  let status = 'missing';
  try {
    const { stdout, stderr } = await run(devin, ['auth', 'status'], { timeout: 8000 });
    const text = stdout + stderr;
    status = /not logged in|not authenticated/i.test(text) ? 'login'
      : /logged in|authenticated|signed in/i.test(text) ? 'ready' : 'unknown';
  } catch (e) {
    if (e.code !== 'ENOENT') status = 'unknown';
  }
  const clients = await native;
  const models = definitions.map(([id, name, role, alias, key, fallback]) => {
    const prefix = id.toUpperCase();
    const routes = {};
    const client = clients.find(c => c.seat === id);
    if (client?.status === 'ready') routes[client.route] = client.model;
    if (status === 'ready' && alias) routes.devin = env[`DEVIN_${prefix}_MODEL`] || alias;
    if (id === 'local' && env.OLLAMA_MODEL) routes.ollama = env.OLLAMA_MODEL;
    if (key && env[key]) routes.api = env[`${prefix}_MODEL`] || fallback;
    if (id !== 'local' && env.OPENROUTER_API_KEY && env[`ROUTER_${prefix}_MODEL`]) {
      routes.router = env[`ROUTER_${prefix}_MODEL`];
    }
    const options = {};
    for (const [route, model] of Object.entries(routes)) {
      options[route] = { [model]: model === 'default' ? 'Client default' : model,
        ...(route === client?.route && client.options) };
    }
    return { id, name, role, routes, options, pinned: client?.pinned ? client.route : undefined,
      preferred: Object.keys(routes)[0] ?? null };
  }).filter(m => m.preferred || !['deepseek', 'grok', 'local'].includes(m.id));
  return { status, models, clients };
}

async function askDevin(model, prompt, signal) {
  // Never run the agent in the user's repo or load project-scoped tools from it.
  const cwd = mkdtempSync(join(tmpdir(), 'quorum-'));
  const config = join(cwd, 'config.json');
  const input = join(cwd, 'question.txt');
  const report = join(cwd, 'usage.json');
  try {
    writeFileSync(config, JSON.stringify({
      permissions: { deny: ['read', 'edit', 'grep', 'glob', 'exec', 'mcp__*', 'Fetch(*)'] },
      read_config_from: { claude: false, cursor: false, windsurf: false, opencode: false, cloud: false },
    }));
    writeFileSync(input, prompt, { mode: 0o600 });
    const { stdout } = await run(devin, [
      '--process-model', 'in-process', '--permission-mode', 'normal', '--config', config,
      '--respect-workspace-trust', 'false', '--model', model, '--verbosity', '0',
      '--prompt-file', input, '--export', report, '--print',
    ], { cwd, env: cliEnvironment(), signal, maxBuffer: 1024 * 1024 });
    const result = { text: stdout };
    if (existsSync(report)) {
      try {
        const trace = JSON.parse(readFileSync(report, 'utf8'));
        const u = trace.final_metrics;
        result.model = trace.agent?.model_name;
        result.usage = tokens(u?.total_input_tokens ?? u?.total_prompt_tokens,
          u?.total_output_tokens ?? u?.total_completion_tokens);
      } catch { /* Older CLI versions may not include a JSON usage report. */ }
    }
    return result;
  } catch {
    throw new Error(`Devin could not run ${model}. Check CLI login, model access and quota.`);
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}

async function askApi({ id, route, model }, prompt, signal) {
  let url, body, read;
  const headers = { 'Content-Type': 'application/json' };
  const messages = [{ role: 'user', content: prompt }];
  if (route === 'ollama') {
    url = 'http://127.0.0.1:11434/api/chat';
    body = { model, messages, stream: false };
    read = r => r.message?.content;
  } else if (route === 'router' || id === 'gpt') {
    const router = route === 'router';
    url = router ? 'https://openrouter.ai/api/v1/chat/completions' : 'https://api.openai.com/v1/chat/completions';
    headers.Authorization = `Bearer ${router ? env.OPENROUTER_API_KEY : env.OPENAI_API_KEY}`;
    body = router ? { model, messages, max_tokens: 3000 } : { model, messages, max_completion_tokens: 4000 };
    read = r => r.choices?.[0]?.message?.content;
  } else if (id === 'claude') {
    url = 'https://api.anthropic.com/v1/messages';
    headers['x-api-key'] = env.ANTHROPIC_API_KEY;
    headers['anthropic-version'] = '2023-06-01';
    body = { model, messages, max_tokens: 3000 };
    read = r => r.content?.map(block => block.text).join('\n');
  } else {
    url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;
    headers['x-goog-api-key'] = env.GEMINI_API_KEY;
    body = { contents: [{ parts: [{ text: prompt }] }], generationConfig: { maxOutputTokens: 4000 } };
    read = r => r.candidates?.[0]?.content?.parts?.filter(p => !p.thought).map(p => p.text).join('\n');
  }
  const response = await fetch(url, { method: 'POST', headers, body: JSON.stringify(body), signal, redirect: 'error' });
  if (!response.ok) throw new Error(`${model}: HTTP ${response.status}. Check the API key, model ID and quota.`);
  const data = await response.json();
  if (route === 'ollama') return { text: read(data), model: data.model, usage: tokens(data.prompt_eval_count, data.eval_count) };
  return apiResult(read(data), data, route === 'api' && id === 'claude');
}

export async function generate(member, prompt, cancel) {
  const signal = AbortSignal.any([cancel, AbortSignal.timeout(180000)]);
  try {
    let answer;
    if (isNative(member.route)) answer = await askNative(member, prompt, signal);
    else if (member.route === 'devin') answer = await askDevin(member.model, prompt, signal);
    else if (['api', 'router', 'ollama'].includes(member.route)) answer = await askApi(member, prompt, signal);
    else throw new Error(`No supported provider for ${member.name}.`);
    if (!answer.text?.trim()) throw new Error('No text returned. Verify the model and output limit.');
    return answer;
  } catch (e) {
    if (signal.aborted) throw new Error('Request cancelled or timed out after 180 seconds.');
    throw e;
  }
}
