import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { chromium } from 'playwright-core';

const dir = mkdtempSync(join(import.meta.dirname, 'quorum-ui-'));
const env = { QUORUM_HOME: dir, QUORUM_PORT: '19482', QUORUM_NATIVE: '0', DEVIN_BIN: join(dir, 'missing') };
const boot = () => spawn(process.execPath, ['server.mjs'], { env, stdio: ['ignore', 'pipe', 'inherit'] });
let server = boot();
let browser;
try {
  await once(server.stdout, 'data');
  browser = await chromium.launch({ channel: 'chrome' });
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.setDefaultTimeout(5000);
  const click = name => page.getByRole('button', { name, exact: true }).click();
  await page.goto('http://127.0.0.1:19482');
  await click('Try an example');
  assert.ok(await page.getByRole('button', { name: 'Start debate' }).isDisabled());
  const topic = await page.getByLabel('Debate question').inputValue();
  const id = crypto.randomUUID();
  const pending = page.url() + '#' + id;
  const members = ['claude','gpt','gemini','swe'].map(id => ({ id, route: 'manual', role: 'Expert' }));
  writeFileSync(join(dir, id + '.json'), JSON.stringify({
    id, topic, status: 'running', created: Date.now(), context: '', mode: 'general',
    round: 1, rounds: 3, calls: 0, judge: 'claude', notes: [], members,
    turns: members.map(m => ({ id: m.id, prompt: 'Pending manual turn' })),
  }));
  server.kill();
  await once(server, 'exit');
  // Simulate all three account clients appearing between app launches. No live provider calls.
  env.QUORUM_NATIVE = '1';
  env.PATH = process.env.PATH;
  for (const name of ['CLAUDE', 'CODEX', 'AGY']) {
    const path = join(dir, `${name}.cjs`);
    env[`${name}_BIN`] = path;
    writeFileSync(path, `#!/usr/bin/env node
      const fs = require('node:fs');
      const args = process.argv.slice(2);
      if (args[0] === 'auth') console.log(JSON.stringify({loggedIn:true,authMethod:'claude.ai'}));
      else if (args[0] === 'login') console.error('Logged in using ChatGPT');
      else if (args[0] === 'app-server') {
        require('node:readline').createInterface({input:process.stdin}).on('line', line => {
          const {id} = JSON.parse(line);
          if (id) console.log(JSON.stringify({id,result:{data:[{model:'gpt-test',isDefault:true},{model:'gpt-other'},{model:'gpt-hidden',hidden:true}]}}));
        });
      }
      else if (args.includes('--verbose')) {
        require('node:readline').createInterface({input:process.stdin}).on('line', line => {
          const {request_id} = JSON.parse(line);
          console.log(JSON.stringify({type:'control_response',response:{request_id,response:{models:[
            {value:'sonnet',displayName:'Sonnet Test'}, {value:'opus',displayName:'Opus Test'}
          ]}}}));
        });
      }
      else if (args[0] === 'models') console.log('gemini-test-medium\\tGemini Medium\\ngemini-test-high\\tGemini High\\nclaude-other\\tClaude');
      else {
        const raw = fs.readFileSync(0, 'utf8');
        const prompt = args.includes('stream-json') ? JSON.parse(raw).message.content : raw;
        const input = JSON.parse(prompt.split('\\n').at(-1));
        if (input.topic === 'What comes next?') {
          if (!input.context.includes(${JSON.stringify(topic)}) || !input.context.includes('Synthesized 9 answers')) process.exit(1);
        } else {
          if ((input.topic || input.draft) !== ${JSON.stringify(topic)}) process.exit(1);
          if (input.context && (input.context !== 'No contractors' || (input.history.length && input.userNotes[0]?.text !== 'Only one designer'))) process.exit(1);
        }
        if (input.candidates) {
          const ballot = JSON.stringify(input.candidates.map(({label}) => ({label,score:8,reason:'Fits the brief'})));
          if (args[0] === 'exec') fs.writeFileSync(args[args.indexOf('--output-last-message')+1], ballot);
          else console.log(JSON.stringify({event:'result',result:{status:'SUCCESS',response:ballot}}));
        }
        else if (args[0] === 'exec') {
          if (!args.includes('--json') || !args.includes(input.draft ? 'gpt-other' : 'gpt-test')) process.exit(1);
          fs.writeFileSync(args[args.indexOf('--output-last-message')+1], input.rewrites ? 'Merged '+input.rewrites.length+' drafts' : input.draft ? 'Improved draft for review' : 'Codex answer');
          console.log(JSON.stringify({ type:'turn.completed', usage:{ input_tokens:100, output_tokens:25 }}));
        }
        else if (args.includes('stream-json')) {
          if (!args.includes(input.draft ? 'gemini-test-high' : 'gemini-test-medium')) process.exit(1);
          console.log(JSON.stringify({event:'result',result:{status:'SUCCESS',response:'Gemini answer', usage:{input_tokens:200,output_tokens:30,total_tokens:230}}}));
        } else {
          if (!args.includes(input.draft ? 'opus' : 'sonnet')) process.exit(1);
          const result = prompt.includes('final editor') ? '**Synthesized '+input.history.length+' answers** <img src=x>' : 'Claude answer';
          console.log(JSON.stringify({result,is_error:false,modelUsage:{'claude-test':{inputTokens:100,outputTokens:50}}}));
        }
      }`, { mode: 0o700 });
  }
  server = boot();
  await once(server.stdout, 'data');
  await page.goto(pending);
  await page.reload();
  await page.getByText('Saved question').waitFor();
  assert.equal(await page.getByText('Copy prompt').count(), 0);
  assert.equal(JSON.parse(readFileSync(join(dir, id + '.json'))).calls, 0);
  await click('Start debate');
  await page.getByText('Synthesized 9 answers').waitFor({ timeout: 15000 });
  assert.equal(page.url(), pending);
  assert.equal(await page.locator('.markdown img').count(), 0);
  const saved = JSON.parse(readFileSync(join(dir, id + '.json')));
  assert.equal(saved.calls, 10);
  assert.deepEqual(saved.members.map(m => m.route), ['claude', 'codex', 'agy']);
  assert.ok(saved.turns.every(t => t.answer && !t.prompt));
  assert.deepEqual(await page.locator('section > h2').allTextContents(), [
    'Round 1 · Independent views', 'Round 2 · Cross-examination', 'Round 3 · Revision & ranking',
  ]);
  assert.equal(await page.locator('section .turn-head[aria-expanded=false]').count(), 9);
  await page.locator('section .turn-head').nth(1).click();
  assert.equal(await page.locator('section .markdown').count(), 1);
  assert.match(await page.locator('section .turn-head').nth(1).innerText(), /gpt-test.*125 tokens/s);
  assert.match(await page.locator('article.final .turn-head').innerText(), /claude-test.*150 tokens/s);
  await click('Expand all');
  assert.equal(await page.locator('section .markdown').count(), 9);
  await click('Collapse all');
  assert.equal(await page.locator('section .markdown').count(), 0);
  await click('Compare');
  assert.equal(await page.locator('section .comparison .markdown').count(), 9);
  await click('Ask a follow-up');
  assert.equal(page.url(), pending);
  const reply = page.getByLabel('Follow-up question');
  assert.ok(await reply.evaluate(el => document.activeElement === el));
  assert.ok(await page.locator('article.final .markdown').isVisible());
  await click('Edit context');
  assert.match(await page.locator('dialog textarea').inputValue(), /Synthesized 9 answers/);
  await click('Close');
  await reply.fill('/');
  await reply.press('ArrowUp');
  await reply.press('Tab');
  assert.equal(await reply.inputValue(), '/quick ');
  await reply.pressSequentially('What comes next?');
  await click('Send follow-up');
  await page.getByText('Synthesized 3 answers').waitFor({ timeout: 15000 });
  const childURL = page.url();
  assert.notEqual(childURL, pending);
  await page.reload();
  await page.getByRole('link', { name: 'Back to previous debate' }).click();
  await page.locator('.related a').click();
  assert.equal(page.url(), childURL);
  await click('Ask a follow-up');
  await click('Edit context');
  const chain = await page.locator('dialog textarea').inputValue();
  assert.match(chain, /Synthesized 9 answers[\s\S]*What comes next\?[\s\S]*Synthesized 3 answers/);
  await click('Close');
  await click('Cancel');
  assert.equal(await reply.count(), 0);
  await click('New debate');
  const question = page.getByLabel('Debate question');
  await click('Commands');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Tab');
  assert.equal(await question.inputValue(), '/brainstorm ');
  await click('Commands');
  await page.locator('dialog .command-list button').filter({ hasText: '/research' }).click();
  assert.equal(await question.inputValue(), '/research ');
  assert.equal(await page.getByLabel('Search published research', { exact: false }).inputValue(), '');
  await question.fill('/');
  assert.equal(await page.locator('.command-list button').count(), 11);
  const selected = page.getByRole('option', { selected: true }).and(page.locator('.command-list button'));
  await question.press('ArrowUp');
  assert.match(await selected.innerText(), /\/quick/);
  assert.ok(await selected.evaluate(el => el.parentElement.scrollTop > 0));
  await question.press('ArrowDown');
  assert.match(await selected.innerText(), /\/council/);
  await question.press('ArrowDown');
  await question.press('Tab');
  assert.equal(await question.inputValue(), '/brainstorm ');
  assert.ok(await question.evaluate(el => document.activeElement === el));
  await question.press('Tab');
  assert.ok(await question.evaluate(el => document.activeElement !== el));
  await question.fill('/re');
  await question.press('ArrowDown');
  await question.press('Escape');
  assert.equal(await question.inputValue(), '/re');
  assert.equal(await page.locator('.command-list').count(), 0);
  await question.fill('/bra');
  await question.press('Enter');
  assert.equal(await question.inputValue(), '/brainstorm ');
  await question.fill('/quick /decide ' + topic);
  assert.equal(await page.getByLabel('Depth').inputValue(), '1');
  assert.equal(await page.getByLabel('Debate mode').inputValue(), 'decide');
  assert.ok(await page.getByLabel('Blind peer scores').isDisabled());
  await question.fill('/decide ' + topic);
  await page.getByLabel('Depth').press('Home');
  await click('More rounds');
  assert.equal(await page.getByLabel('Depth').inputValue(), '2');
  await click('Fewer rounds');
  await page.getByLabel('Separate judge').check();
  await page.getByLabel('Blind peer scores').check();
  assert.equal(await page.locator('.estimate').innerText(), 'Up to 5 model calls');
  await click('Start debate');
  await page.getByText('Synthesized 2 answers').waitFor({ timeout: 15000 });
  assert.equal(await page.locator('.scorecard .score').count(), 2);
  assert.match(await page.locator('.scorecard').innerText(), /2 of 2 ballots/);
  await click('New debate');
  await click('Try an example');
  await page.getByLabel('Improve prompt only').check();
  await click('GPT');
  await click('Gemini');
  const claudeModel = page.getByLabel('Claude model', { exact: true });
  const gptModel = page.getByLabel('GPT model', { exact: true });
  const geminiModel = page.getByLabel('Gemini model', { exact: true });
  assert.equal(await claudeModel.inputValue(), 'auto');
  assert.match(await claudeModel.locator('option:checked').innerText(), /Sonnet Test/);
  await page.getByLabel('Original prompt').fill('Review a quantitative trading algorithm');
  assert.match(await claudeModel.locator('option:checked').innerText(), /Opus Test/);
  assert.match(await geminiModel.locator('option:checked').innerText(), /Gemini High/);
  await page.getByLabel('Original prompt').fill(topic);
  assert.equal(await gptModel.locator('option[value="gpt-hidden"]').count(), 0);
  assert.equal(await geminiModel.locator('option[value="claude-other"]').count(), 0);
  await claudeModel.selectOption('opus');
  await gptModel.selectOption('gpt-other');
  await geminiModel.selectOption('gemini-test-high');
  assert.equal(await page.locator('.seat.selected').count(), 3);
  assert.equal(await page.locator('.estimate').innerText(), 'Up to 4 model calls');
  await page.getByLabel('Combine drafts with').selectOption('gpt');
  await click('Improve prompt');
  await page.getByText('Merged 3 drafts').waitFor();
  assert.equal(await page.locator('.turn:not(.final) .turn-head[aria-expanded=false]').count(), 3);
  await click('Expand all');
  assert.equal(await page.locator('.turn .markdown').count(), 4);
  await click('Reuse');
  assert.equal(await page.getByLabel('Combine drafts with').inputValue(), 'gpt');
  assert.equal(await gptModel.inputValue(), 'gpt-other');
  assert.equal(await page.locator('.seat.selected').count(), 3);
  await click('Claude');
  await click('Gemini');
  assert.equal(await page.locator('.estimate').innerText(), '1 model call');
  await click('GPT');
  assert.ok(await page.getByRole('button', { name: 'Improve prompt' }).isDisabled());
  await click('GPT');
  await click('Improve prompt');
  await page.getByText('Improved draft for review', { exact: true }).waitFor();
  assert.equal(await page.locator('section').count(), 0);
  const edit = JSON.parse(readFileSync(join(dir, new URL(page.url()).hash.slice(1) + '.json')));
  assert.equal(edit.calls, 1);
  assert.equal(edit.turns[0].id, 'gpt');
  assert.equal(edit.members[0].model, 'gpt-other');
  const tools = page.locator('.final .prompt-tools');
  assert.equal(await page.getByRole('button', { name: 'Copy prompt' }).count(), 2);
  await page.locator('.final .markdown').evaluate(el => { el.style.minHeight = '200vh'; });
  await page.evaluate(() => window.scrollTo(0, innerHeight));
  assert.ok(Math.abs((await tools.boundingBox()).y) < 1);
  await tools.getByRole('button', { name: 'Use in debate' }).click();
  assert.equal(await page.getByLabel('Debate question').inputValue(), 'Improved draft for review');
  assert.equal(await gptModel.inputValue(), 'auto');
  await click('New debate');
  await click('Try an example');
  await click('Add context');
  await page.locator('dialog textarea').fill('No contractors');
  await click('Save context');
  assert.equal(await page.getByRole('button', { name: 'Devin SWE Engineer' }).count(), 0);
  await click('Gemini Researcher');
  await click('Configure');
  assert.ok(await page.getByRole('checkbox', { name: 'Devin SWE' }).isDisabled());
  assert.equal(await page.getByLabel('Final judge').inputValue(), 'claude', 'Prompt combiner must not replace the debate judge');
  await click('Done');
  await page.getByLabel('Participation').selectOption('guided');
  await click('Start debate');
  await page.getByText('Paused between rounds.').waitFor();
  await page.getByLabel('Intervention').fill('Only one designer');
  await click('Send');
  await page.getByText('After round 1: Only one designer').waitFor();
  await click('Next round');
  await page.getByText('Paused between rounds.').waitFor();
  await click('Synthesize now');
  await page.reload();
  await page.getByText('Synthesized 4 answers').waitFor();
  await page.setViewportSize({ width: 375, height: 812 });
  await click('Toggle navigation');
  await page.getByText('History', { exact: true }).first().click();
  await page.locator('.history a').first().waitFor();
  await page.getByLabel('Search history').fill('decide');
  assert.equal(await page.locator('.history a').count(), 1);
  await click('Toggle navigation');
  await click('New debate');
  await click('Configure');
  await click('Done');
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 375);
  assert.deepEqual(errors, []);
  console.log('Passed offline guard, draft recovery, automatic three-client dispatch, guided notes and history.');
} finally {
  await browser?.close();
  server.kill();
  rmSync(dir, { recursive: true, force: true });
}
