import { execFile, spawn } from 'node:child_process';
import { accessSync, constants, globSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { delimiter, isAbsolute, join } from 'node:path';
import { createInterface } from 'node:readline';
import { stripVTControlCharacters, promisify } from 'node:util';
import { claudeResult, codexResult, tokens } from './usage.mjs';

const run = promisify(execFile);
const env = process.env;
const home = homedir();
const clients = {
  claude: {
    name: 'Claude Code', seat: 'claude', status: ['auth', 'status'],
    paths: [
      'Library/Application Support/Claude/claude-code/*/*/claude.app/Contents/MacOS/claude',
      '.vscode/extensions/anthropic.claude-code-*/resources/native-binary/claude',
    ],
  },
  codex: {
    name: 'Codex', seat: 'gpt', status: ['login', 'status'],
    paths: [
      '/Applications/Codex.app/Contents/Resources/codex',
      `.vscode/extensions/openai.chatgpt-*/bin/macos-${process.arch === 'arm64' ? 'aarch64' : 'x86_64'}/codex`,
    ],
  },
  agy: {
    name: 'Antigravity', seat: 'gemini', status: ['login', '--status'],
    paths: ['.gemini/bin/agy', '/Applications/Gemini.app/Contents/Helpers/agy'],
  },
};

function locate(route) {
  const override = env[`${route.toUpperCase()}_BIN`];
  if (override) return override;
  const dirs = (env.PATH || '').split(delimiter).filter(isAbsolute);
  const paths = [...dirs.map(d => join(d, route)), join(home, '.local/bin', route)];
  for (const pattern of clients[route].paths) {
    if (isAbsolute(pattern)) paths.push(pattern);
    else paths.push(...globSync(pattern, { cwd: home })
      .sort((a, b) => b.localeCompare(a, 'en', { numeric: true })).map(p => join(home, p)));
  }
  return paths.find(path => {
    try { accessSync(path, constants.X_OK); return true; }
    catch { return false; }
  });
}

// Keep direct API billing separate from the CLI accounts the user signed into.
export function cliEnvironment() {
  const clean = { ...env };
  for (const key of ['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'OPENAI_API_KEY', 'CODEX_API_KEY',
    'GEMINI_API_KEY', 'GOOGLE_API_KEY', 'OPENROUTER_API_KEY', 'CLAUDE_CODE_OAUTH_TOKEN']) {
    delete clean[key];
  }
  return clean;
}

// Only send discovery messages, never a user turn. Claude advertises its
// model aliases in the initialisation response; Codex uses model/list.
async function modelCatalog(bin, route, opts) {
  const claude = route === 'claude';
  const args = claude ? ['--print', '--input-format', 'stream-json', '--output-format', 'stream-json',
    '--verbose', '--no-session-persistence', '--strict-mcp-config', '--disable-slash-commands', '--tools', ''] : ['app-server'];
  const child = spawn(bin, args, { ...opts, stdio: ['pipe', 'pipe', 'ignore'] });
  child.on('error', () => {});
  child.stdin.on('error', () => {});
  const send = message => child.stdin.write(JSON.stringify(message) + '\n');
  try {
    if (claude) send({ type: 'control_request', request_id: 'catalog', request: { subtype: 'initialize' } });
    else send({ method: 'initialize', id: 1, params: { clientInfo: { name: 'quorum', version: '1.0.0' } } });
    for await (const line of createInterface({ input: child.stdout })) {
      const message = JSON.parse(line);
      if (message.error) break;
      if (claude) {
        if (message.type === 'control_response' && message.response?.request_id === 'catalog')
          return message.response.response?.models?.map(m => ({ model: m.value, displayName: m.displayName }));
        continue;
      }
      if (message.id === 1) {
        send({ method: 'initialized' });
        send({ method: 'model/list', id: 2, params: { limit: 100 } });
      }
      if (message.id === 2) return message.result?.data?.filter(m => !m.hidden);
    }
  } catch { /* Older clients can still use the implicit CLI default. */ }
  finally { child.kill(); }
}

async function probe(route) {
  const { name, seat, status } = clients[route];
  const bin = locate(route);
  const cli = { route, name, seat, status: 'missing' };
  if (!bin) return cli;
  const opts = { cwd: tmpdir(), env: cliEnvironment(), timeout: 12000 };
  try {
    const { stdout, stderr } = await run(bin, status, opts);
    const model = env[`${route.toUpperCase()}_CLI_MODEL`];
    if (route === 'claude') {
      const auth = JSON.parse(stdout);
      if (!auth.loggedIn || auth.authMethod !== 'claude.ai') return { ...cli, status: 'login' };
    }
    if (route === 'codex' && !/logged in (using|with) chatgpt/i.test(stdout + stderr)) {
      return { ...cli, status: 'login' };
    }
    let options, defaultId;
    if (route === 'agy') {
      const listed = await run(bin, ['models'], opts).catch(() => ({ stdout: '' }));
      // Antigravity can list other providers too. Keep this seat on Gemini.
      const rows = stripVTControlCharacters(listed.stdout).split(/\r?\n/).map(line => line.trim().split(/\s+(.+)/))
        .filter(([id]) => /^gemini-[\w.-]+$/.test(id));
      options = Object.fromEntries(rows.map(([id, label]) => [id, label || id]));
      defaultId = Object.keys(options).find(id => id.endsWith('-medium')) || rows[0]?.[0];
      if (!model && !defaultId) return { ...cli, status: 'unknown' };
    } else {
      const rows = await modelCatalog(bin, route, opts) ?? [];
      options = Object.fromEntries(rows.filter(m => typeof m.model === 'string' && /^[\w][\w.:[\]/-]*$/.test(m.model))
        .map(m => [m.model, m.displayName || m.model]));
      defaultId = rows.find(m => m.isDefault)?.model ?? 'default';
    }
    return { ...cli, status: 'ready', model: model || defaultId, options, pinned: !!model };
  } catch (error) {
    return { ...cli, status: error.code === 1 ? 'login' : error.code === 'ENOENT' ? 'missing' : 'unknown' };
  }
}

export async function nativeClients() {
  if (env.QUORUM_NATIVE === '0') return [];
  return Promise.all(Object.keys(clients).map(probe));
}

export function isNative(route) {
  return Object.hasOwn(clients, route);
}

export async function askNative({ route, model }, prompt, signal) {
  const bin = locate(route);
  const cwd = mkdtempSync(join(tmpdir(), 'quorum-'));
  const output = join(cwd, 'answer.txt');
  const chooseModel = model === 'default' ? [] : ['--model', model];
  const args = {
    claude: ['--print', '--output-format', 'json', '--no-session-persistence',
      '--strict-mcp-config', '--disable-slash-commands', '--tools', '', ...chooseModel],
    codex: ['exec', '--json', '--skip-git-repo-check', '--ephemeral', '--ignore-user-config',
      '--sandbox', 'read-only', '--disable', 'shell_tool', '--disable', 'hooks', '--disable', 'plugins',
      '--no-subagents', '--no-read-memories', '--web-search', 'disabled', '--color', 'never',
      '--output-last-message', output, ...chooseModel, '-'],
    agy: ['--input-format', 'stream-json', '--output-format', 'stream-json', '--disable-slash-commands',
      '--settings', '{"toolPermission":"strict","allowNonWorkspaceAccess":false}', ...chooseModel],
  };
  try {
    const child = run(bin, args[route], { cwd, env: cliEnvironment(), signal, maxBuffer: 4 * 1024 * 1024 });
    // A CLI can close stdin early (e.g. expired login). Handle failure via the process result.
    child.child.stdin.on('error', () => {});
    child.child.stdin.end(route === 'agy'
      ? JSON.stringify({ event: 'user', message: { content: prompt } }) + '\n' : prompt);
    const { stdout, stderr } = await child;
    if (route === 'codex') return codexResult(readFileSync(output, 'utf8'), stdout, stderr);
    if (route === 'claude') {
      const response = JSON.parse(stdout);
      if (!response.is_error && typeof response.result === 'string') return claudeResult(response);
    } else {
      let initModel;
      for (const line of stdout.trim().split('\n')) {
        const { event, result, init } = JSON.parse(line);
        if (event === 'init') initModel = init?.model;
        if (event === 'result' && result?.status === 'SUCCESS') {
          const u = result.usage;
          return { text: result.response, model: result.model ?? initModel,
            usage: tokens(u?.input_tokens, u?.output_tokens, u?.total_tokens) };
        }
      }
    }
    throw new Error('No successful final response.');
  } catch {
    throw new Error(`${clients[route].name} could not answer. Refresh connections and check login, model access and quota.`);
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}
