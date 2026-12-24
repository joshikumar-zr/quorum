import assert from 'node:assert/strict';
import test from 'node:test';
import { commands } from '../commands.mjs';
import { Debate, prepare } from '../engine.mjs';

const catalog = ['claude', 'gpt', 'swe'].map(id => ({
  id, name: id, role: 'Expert', preferred: 'devin', routes: { devin: id, api: id },
}));
const spec = data => prepare({ topic: 'When to launch?', ...data }, catalog, 12);
const inputOf = prompt => JSON.parse(prompt.split('\n').at(-1));

test('slash commands select modes, quick caps calls, and prompt editing preserves literal text', () => {
  assert.equal(commands.length, 11);
  for (const c of commands) {
    const prepared = spec({ topic: `/${c.name} ${c.example}` });
    assert.equal(prepared.topic, c.example);
    assert.equal(prepared.mode, c.name === 'quick' ? 'general' : c.mode);
  }
  const quick = spec({ topic: '/quick /DEBATE\nCloud or local?', guided: true, peerReview: true });
  assert.equal(quick.mode, 'debate');
  assert.equal(quick.limit, 4);
  assert.equal(quick.guided, false);
  assert.equal(spec({ topic: '/quick help', promptOnly: true }).topic, '/quick help');
  assert.equal(spec({ topic: '/tmp/data is missing' }).topic, '/tmp/data is missing');
  assert.equal(spec({ topic: '//challenge text' }).topic, '/challenge text');
  assert.throws(() => spec({ topic: '/review' }), /question/);
  assert.throws(() => spec({ topic: '/typo question' }), /Unknown/);
  assert.throws(() => spec({ topic: '/decide /debate question' }), /one mode/);
});

test('peer scoring excludes self, validates ballots and keeps the separate judge out until synthesis', async () => {
  const prompts = [];
  const settings = { rounds: 1, peerReview: true, judgeOnly: true, judge: 'gpt', topic: '/decide Pick one', criteria: 'Cost 100%' };
  const debate = new Debate(spec(settings), async (member, prompt) => {
    const data = inputOf(prompt);
    prompts.push({ id: member.id, data });
    if (data.candidates) {
      assert.equal(data.candidates.length, 1);
      assert.notEqual(data.candidates[0].answer, member.id);
      assert.equal(data.criteria, 'Cost 100%');
      return { text: JSON.stringify([{ label: 'P1', score: member.id === 'swe' ? 8 : 99, reason: 'Good fit' }]) };
    }
    return { text: member.id };
  }, () => {});
  await debate.run();
  assert.equal(debate.state.status, 'complete');
  assert.equal(debate.state.limit, 5);
  assert.deepEqual(prompts.map(p => p.id), ['claude','swe','claude','swe','gpt']);
  assert.deepEqual(debate.state.rankings, [{ id: 'claude', mean: 8, votes: 1 }, { id: 'swe', mean: null, votes: 0 }]);
  const verdict = prompts.at(-1).data;
  assert.equal(verdict.history.length, 2);
  assert.equal(verdict.reviews.length, 1);
  assert.equal(verdict.rankings[0].seat, 'A');
  assert.throws(() => prepare(settings, catalog, 4), /5 calls/);
  assert.throws(() => prepare(settings, catalog.slice(0, 2), 10), /separate judge/);
});

test('Crossref sees only the opt-in search phrase and the panel receives bounded, labelled evidence', async t => {
  const lookup = t.mock.method(globalThis, 'fetch', async url => {
    assert.equal(url.hostname, 'api.crossref.org');
    assert.equal(url.searchParams.get('query.bibliographic'), 'public phrase');
    assert.ok(!url.href.includes('private'));
    return Response.json({ message: { items: [
      { DOI: '10.1234/example', title: ['Example'], abstract: '<p>Results</p>' },
      { DOI: 'not-a-doi', title: ['Ignored'] },
    ] } });
  });
  const inputs = [];
  const run = async searchQuery => {
    const debate = new Debate(spec({ topic: '/research private question', context: 'private', rounds: 1, searchQuery }),
      async (_, p) => { inputs.push(inputOf(p)); return { text: 'Answer' }; }, () => {});
    await debate.run();
    return debate.state;
  };
  await run();
  assert.equal(lookup.mock.callCount(), 0);
  const state = await run('public phrase');
  assert.equal(state.sources.length, 1);
  assert.equal(inputs.at(-1).sources[0].excerpt, 'Results');
  assert.equal(inputs.at(-1).sources[0].id, 'S1');
  lookup.mock.mockImplementation(async () => new Response(null, { status: 503 }));
  const failed = await run('public phrase');
  assert.ok(failed.sourceWarning);
  assert.equal(failed.status, 'complete');
});

test('Auto adapts to the brief, respects configured defaults and rejects stale or cross-route overrides', () => {
  const panel = [
    { id: 'claude', name: 'Claude', preferred: 'claude', routes: { claude: 'default', api: 'fixed' },
      options: { claude: { opus: 'Opus', sonnet: 'Sonnet' } } },
    { id: 'gemini', name: 'Gemini', preferred: 'agy', routes: { agy: 'gemini-test-medium' },
      options: { agy: { 'gemini-test-high': 'High', 'gemini-test-medium': 'Medium' } } },
  ];
  const resolve = data => prepare({ topic: 'Rewrite my invitation', ...data }, panel, 10).members.map(m => m.model);
  assert.deepEqual(resolve({}), ['sonnet', 'gemini-test-medium']);
  const technical = { promptOnly: true, topic: 'Compare trading strategies and backtest the results', members: [{ id: 'claude' }, { id: 'gemini' }] };
  assert.deepEqual(resolve(technical), ['opus', 'gemini-test-high']);
  assert.deepEqual(resolve({ ...technical, members: [{ id: 'claude', model: 'sonnet' }] }), ['sonnet']);
  for (const member of [{ id: 'claude', route: 'api', model: 'opus' }, { id: 'gemini', model: 'opus' },
    { id: 'claude', model: 'removed' }, { id: 'claude', model: 'constructor' }]) {
    assert.throws(() => resolve({ promptOnly: true, members: [member] }), /not available/);
  }
  panel[0].routes.claude = 'pinned';
  assert.deepEqual(resolve(technical), ['pinned', 'gemini-test-high']);
});

test('prefers CLI, refuses unconfigured routes, duplicate seats and excess calls', () => {
  assert.equal(spec().members[0].route, 'devin');
  assert.throws(() => spec({ rounds: 4 }), /13 calls/);
  assert.throws(() => spec({ members: [{ id: 'gpt' }, { id: 'gpt' }] }), /different models/);
  assert.throws(() => spec({ members: [{ id: 'claude', route: 'router' }, { id: 'swe' }] }), /Connect/);
});

test('freezes peer input per round, carries corrections, and uses the chosen judge', async () => {
  const prompts = [];
  const debate = new Debate(spec({ guided: true, judge: 'swe' }), async (m, prompt) => {
    prompts.push({ id: m.id, ...inputOf(prompt) });
    return { text: `Proposal ${prompts.length}` };
  }, s => {
    if (s.status === 'paused' && !s.notes.length) queueMicrotask(() => {
      debate.control({ action: 'note', text: 'Only two weeks left' });
      debate.control({ action: 'resume' });
    });
    if (s.status === 'paused' && s.round === 2) queueMicrotask(() => debate.control({ action: 'finish' }));
  });
  await debate.run();
  assert.equal(debate.state.status, 'complete');
  assert.equal(prompts.length, 7);
  for (const p of prompts.slice(0, 3)) assert.deepEqual(p.history, []);
  for (const p of prompts.slice(3, 6)) {
    assert.deepEqual(p.history.map(h => h.seat), ['A','B','C']);
    assert.equal(p.userNotes[0].text, 'Only two weeks left');
  }
  assert.equal(prompts[6].id, 'swe');
  assert.equal(prompts[6].history.length, 6);
});

test('stops early only on unanimous revision, never after independent answers', async () => {
  const debate = new Debate(spec(), async () => ({ text: 'Proceed\n[CONVERGED]' }), () => {});
  await debate.run();
  assert.equal(debate.state.round, 2);
  assert.equal(debate.state.calls, 7);
  assert.equal(debate.state.converged, true);
});

test('a failed participant is not retried; a lone answer is not a debate', async () => {
  const debate = new Debate(spec(), async m => {
    if (m.id === 'swe' || (m.id === 'gpt' && debate.state.round === 2)) throw new Error('Unavailable');
    return { text: 'Response' };
  }, () => {});
  await debate.run();
  assert.equal(debate.state.status, 'failed');
  assert.equal(debate.state.calls, 5);
  assert.match(debate.state.error, /Fewer than two/);
});

test('stopping cancels in-flight requests without advancing the round', async () => {
  const s = spec({ members: [{ id: 'gpt' }, { id: 'swe' }] });
  const debate = new Debate(s, (_, __, signal) => new Promise(resolve =>
    signal.addEventListener('abort', () => resolve('late result'))), () => {});
  const run = debate.run();
  debate.control({ action: 'stop' });
  await run;
  assert.equal(s.limit, 7);
  assert.equal(debate.state.status, 'stopped');
  assert.equal(debate.state.calls, 2);
  assert.ok(debate.state.turns.every(t => !t.answer && !t.prompt));
});

test('only connected seats are selected and an unavailable provider cannot become a manual turn', () => {
  const connected = catalog.slice(0, 2);
  const offline = { ...catalog[2], routes: {}, preferred: null };
  const panel = [...connected, offline];
  assert.deepEqual(prepare({ topic: 'Test' }, panel, 10).members.map(m => m.id), ['claude', 'gpt']);
  assert.throws(() => prepare({ topic: 'Test' }, [catalog[0], offline], 10), /two different/);
  assert.throws(() => prepare({ topic: 'Test', members: [{ id: 'gpt' }, { id: 'swe' }] }, panel, 10), /Connect/);
  assert.throws(() => spec({ members: [{ id: 'gpt' }, { id: 'swe', route: 'manual' }] }));
});

test('a failed judge drops out and the surviving panel completes synthesis within the call cap', async () => {
  const debate = new Debate(spec({ rounds: 2 }), async m => {
    if (m.id === 'claude') throw new Error('Unavailable');
    return { text: m.id };
  }, () => {});
  await debate.run();
  assert.equal(debate.state.status, 'complete');
  assert.equal(debate.state.unavailableJudge, 'claude');
  assert.equal(debate.state.turns.at(-1).answer, 'gpt');
  assert.equal(debate.state.calls, 6);
});

test('prompt only rewrites independently then merges with the selected editor without answering', async () => {
  const input = { promptOnly: true, members: [{ id: 'claude' }, { id: 'gpt' }], judge: 'gpt', guided: true, rounds: 6 };
  const prompts = [];
  const debate = new Debate(spec(input), async ({ id }, prompt) => {
    prompts.push({ id, prompt });
    return { text: inputOf(prompt).rewrites ? 'Combined prompt' : `Draft by ${id}` };
  }, () => {});
  await debate.run();
  assert.equal(debate.state.status, 'complete');
  assert.equal(debate.state.limit, 3);
  assert.equal(debate.state.calls, 3);
  assert.deepEqual(prompts.map(p => p.id), ['claude', 'gpt', 'gpt']);
  assert.deepEqual(prompts.slice(0, 2).map(p => inputOf(p.prompt).rewrites), [undefined, undefined]);
  assert.deepEqual(inputOf(prompts[2].prompt).rewrites, ['Draft by claude', 'Draft by gpt']);
  assert.ok(prompts.every(p => p.prompt.includes('Do not answer the draft')));
  assert.equal(debate.state.turns.find(t => t.final).answer, 'Combined prompt');
  assert.throws(() => prepare({ ...input, topic: 'Test' }, catalog, 2), /3 calls/);
  assert.throws(() => spec({ ...input, members: [{ id: 'gpt' }, { id: 'gpt' }] }));
});

test('prompt only keeps the sole successful rewrite without an extra call', async () => {
  const debate = new Debate(spec({ promptOnly: true, members: [{ id: 'claude' }, { id: 'gpt' }] }), async m => {
    if (m.id === 'claude') throw new Error('Offline');
    return { text: 'Only draft' };
  }, () => {});
  await debate.run();
  assert.equal(debate.state.status, 'complete');
  assert.equal(debate.state.calls, 2);
  assert.equal(debate.state.judge, 'gpt');
  assert.equal(debate.state.turns.find(t => t.final).answer, 'Only draft');
});

test('prompt only defaults to one editor when members are omitted and does not solve the draft', async () => {
  const input = { promptOnly: true, topic: 'Write me a report', context: 'For my team', judge: 'gpt', guided: true, rounds: 6 };
  const spec = prepare(input, catalog, 1);
  const prompts = [];
  const debate = new Debate(spec, async ({ id }, prompt) => {
    prompts.push({ id, prompt });
    return { text: 'Write an executive report for my team.', model: 'test-gpt', usage: { total: 64 } };
  }, () => {});
  await debate.run();
  assert.equal(debate.state.status, 'complete');
  assert.equal(prompts.length, 1);
  assert.equal(prompts[0].id, 'gpt');
  assert.match(prompts[0].prompt, /Do not answer the draft/);
  assert.deepEqual(inputOf(prompts[0].prompt), { draft: input.topic, context: input.context });
  assert.equal(debate.state.turns[0].model, 'test-gpt');
  assert.equal(debate.state.turns[0].usage.total, 64);
  assert.equal(debate.state.turns[0].final, true);
  assert.throws(() => prepare({ topic: input.topic, members: [{ id: 'gpt' }] }, catalog, 10), /two different/);
});
