import { countTokens } from 'gpt-tokenizer/encoding/o200k_base';

const valid = n => Number.isSafeInteger(n) && n >= 0;

export function tokens(input, output, total) {
  if (!valid(total) && valid(input) && valid(output)) total = input + output;
  if (!valid(total)) return undefined;
  return { input: valid(input) ? input : undefined, output: valid(output) ? output : undefined, total };
}

// Only Anthropic reports cache reads and writes separately from input tokens.
export function anthropicUsage(usage = {}) {
  const input = usage.input_tokens ?? usage.inputTokens;
  const read = usage.cache_read_input_tokens ?? usage.cacheReadInputTokens ?? 0;
  const write = usage.cache_creation_input_tokens ?? usage.cacheCreationInputTokens ?? 0;
  return tokens(input + read + write, usage.output_tokens ?? usage.outputTokens, usage.total_tokens);
}

export function claudeResult(response) {
  const models = Object.entries(response.modelUsage ?? {});
  const counts = models.map(([, usage]) => anthropicUsage(usage));
  let usage = anthropicUsage(response.usage ?? {});
  if (!usage && counts.length && counts.every(Boolean)) {
    usage = tokens(counts.reduce((n, u) => n + u.input, 0), counts.reduce((n, u) => n + u.output, 0));
  }
  return { text: response.result, model: response.model || models.map(([id]) => id).join(', '), usage };
}

export function codexResult(text, stdout, stderr) {
  let model = stderr.match(/^model:[ \t]*([\w./:-]+)[ \t]*$/mi)?.[1];
  let usage;
  for (const line of stdout.split('\n')) {
    if (!line.startsWith('{')) continue;
    let event;
    try { event = JSON.parse(line); } catch { continue; }
    const id = event.model ?? event.turn?.model;
    if (typeof id === 'string') model = id;
    if (event.type === 'turn.completed') {
      const u = event.usage ?? event.turn?.usage;
      usage = tokens(u?.input_tokens, u?.output_tokens, u?.total_tokens);
    }
  }
  return { text, model, usage };
}

export function apiResult(text, response, anthropic) {
  const u = response.usage ?? {};
  const gemini = response.usageMetadata;
  let usage;
  if (gemini) {
    const output = gemini.candidatesTokenCount + (gemini.thoughtsTokenCount ?? 0);
    usage = tokens(gemini.promptTokenCount, output, gemini.totalTokenCount);
  } else if (anthropic) usage = anthropicUsage(u);
  else usage = tokens(u.prompt_tokens, u.completion_tokens, u.total_tokens);
  return { text, model: response.modelVersion ?? response.model, usage };
}

// An estimate covers visible text only, never hidden prompts, cache or reasoning.
export function estimateOutput(text) {
  return { output: countTokens(text, { disallowedSpecial: new Set() }), estimated: true };
}
