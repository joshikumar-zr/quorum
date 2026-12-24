import assert from 'node:assert/strict';
import test from 'node:test';
import { generate } from '../providers.mjs';
import { apiResult, claudeResult, codexResult, estimateOutput } from '../usage.mjs';

test('direct API adapters normalize text and exclude non-answer blocks without network access', async t => {
  const pending = [
    ['claude', 'api', 'api.anthropic.com', { content: [{ type: 'text', text: 'Claude answer' }] }, 'Claude answer'],
    ['gpt', 'api', 'api.openai.com', { choices: [{ message: { content: 'GPT answer' } }] }, 'GPT answer'],
    ['gemini', 'api', 'generativelanguage.googleapis.com', { candidates: [{ content: { parts: [
      { thought: true, text: 'Not part of the response' }, { text: 'Gemini answer' },
    ] } }] }, 'Gemini answer'],
    ['gpt', 'router', 'openrouter.ai', { choices: [{ message: { content: 'Routed answer' } }] }, 'Routed answer'],
    ['local', 'ollama', '127.0.0.1', { message: { content: 'Local answer' }, prompt_eval_count: 8, eval_count: 4 }, 'Local answer'],
  ];
  const signal = new AbortController().signal;
  const mock = t.mock.method(globalThis, 'fetch', async (url, { body }) => {
    const [, , host, result] = pending[0];
    assert.equal(new URL(url).hostname, host);
    assert.match(body, /shared brief/);
    return Response.json(result);
  });
  while (pending.length) {
    const [id, route, , , answer] = pending[0];
    assert.equal((await generate({ id, route, model: 'test' }, 'shared brief', signal)).text, answer);
    pending.shift();
  }
  mock.mock.mockImplementation(async () => new Response('Provider details', { status: 429 }));
  await assert.rejects(generate({ id: 'gpt', route: 'api', model: 'test' }, 'prompt', signal), /HTTP 429/);
  assert.equal(mock.mock.callCount(), 6);
});

test('counts Anthropic cache tokens once and respects inclusive usage from Codex and Gemini', () => {
  const expected = { input: 110, output: 28, total: 138 };
  const claude = claudeResult({ result: 'Hello', modelUsage: { 'claude-test': {
    inputTokens: 10, cacheReadInputTokens: 95, cacheCreationInputTokens: 5, outputTokens: 28,
  } } });
  assert.equal(claude.model, 'claude-test');
  assert.deepEqual(claude.usage, expected);
  const codex = codexResult('Hello', JSON.stringify({ type: 'turn.completed', usage: {
    input_tokens: 110, cached_input_tokens: 95, output_tokens: 28, reasoning_output_tokens: 15,
  } }), 'model: gpt-test\n');
  assert.deepEqual(codex.usage, expected);
  assert.equal(codex.model, 'gpt-test');
  const gemini = apiResult('Hello', { modelVersion: 'gemini-test', usageMetadata: {
    promptTokenCount: 110, candidatesTokenCount: 13, thoughtsTokenCount: 15, totalTokenCount: 138,
  } });
  assert.equal(gemini.model, 'gemini-test');
  assert.deepEqual(gemini.usage, expected);
  assert.deepEqual(apiResult('Test', { usage: { prompt_tokens: 110, completion_tokens: 28 } }).usage, expected);
  assert.equal(apiResult('Test', {}).usage, undefined);
  const estimate = estimateOutput('Hi <|endoftext|>');
  assert.equal(estimate.estimated, true);
  assert.ok(estimate.output > 0 && !('total' in estimate));
});
