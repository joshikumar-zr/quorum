import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { promisify } from 'node:util';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

test('CLI and MCP share server-side dispatch, guided rounds and persisted verdicts', { timeout: 18000 }, async t => {
  const dir = mkdtempSync(join(import.meta.dirname, 'quorum-test-'));
  const env = { PATH: process.env.PATH, QUORUM_PORT: '19481', QUORUM_HOME: dir, QUORUM_NATIVE: '0', DEVIN_BIN: join(dir, 'stub.cjs') };
  writeFileSync(env.DEVIN_BIN, `#!/usr/bin/env node
    const fs = require('node:fs');
    const a = process.argv;
    if (a.includes('auth')) console.log('Logged in');
    else {
      const prompt = fs.readFileSync(a[a.indexOf('--prompt-file')+1], 'utf8');
      console.log(prompt.includes('final editor') ? 'Verdict: '+JSON.parse(prompt.split('\\n').at(-1)).history.length : 'Review: '+a[a.indexOf('--model')+1]);
    }`, { mode: 0o700 });
  const server = spawn(process.execPath, ['server.mjs'], { env, stdio: ['ignore', 'pipe', 'inherit'] });
  const client = new Client({ name: 'test', version: '1' });
  t.after(async () => {
    await client.close();
    server.kill();
    rmSync(dir, { recursive: true, force: true });
  });
  await once(server.stdout, 'data');
  const cli = async (...args) => (await promisify(execFile)(process.execPath, ['council.mjs', ...args], { env })).stdout;
  const config = JSON.parse(await cli('mcp-config')).mcpServers.quorum;
  await client.connect(new StdioClientTransport(config));
  const call = async (name, args) => {
    const response = await client.callTool({ name, arguments: args });
    assert.ok(!response.isError, response.content[0].text);
    return JSON.parse(response.content[0].text);
  };
  assert.equal((await client.listPrompts()).prompts.length, 11);
  const prompt = await client.getPrompt({ name: 'review', arguments: { question: 'Check my draft' } });
  assert.match(prompt.messages[0].content.text, /\/review Check my draft/);
  assert.match(await cli('/quick', '/challenge What next?', '--members', 'gpt,claude'), /Verdict: 2/);
  const history = await call('council_history', { query: 'What next' });
  assert.equal(history[0].mode, 'challenge');
  assert.equal(history[0].topic, 'What next?');
  const members = ['gpt','gemini'].map(id => ({ id }));
  const { id, mode } = await call('council_start', { members, topic: '/decide Trade-offs?', rounds: 2, guided: true });
  assert.equal(mode, 'decide');
  const pending = await call('council_status', { id, transcript: true, waitSeconds: 5 });
  assert.equal(pending.status, 'paused');
  assert.deepEqual(pending.transcript.map(t => t.answer), ['Review: codex', 'Review: gemini']);
  await call('council_control', { id, action: 'note', text: 'Only two weeks' });
  await call('council_control', { id, action: 'resume' });
  const complete = await call('council_status', { id, waitSeconds: 5 });
  assert.equal(complete.result, 'Verdict: 4');
  assert.equal(JSON.parse(await cli('show', id)).result, complete.result);
  const url = `http://127.0.0.1:${env.QUORUM_PORT}/api/debates`;
  assert.equal((await fetch(url)).status, 403);
  assert.equal((await fetch(url, { headers: { 'X-Quorum': 'local', Origin: 'https://example.org' } })).status, 403);
  const stale = await fetch(url, { method: 'POST', headers: { 'X-Quorum': 'local' },
    body: JSON.stringify({ topic: 'Old tab', members: members.map(m => ({ ...m, route: 'manual' })) }) });
  assert.equal(stale.status, 400);
  assert.match((await stale.json()).error, /Refresh/);
});
