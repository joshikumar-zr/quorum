import React, { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import {
  ArrowRight, BookOpen, Check, ChevronDown, ChevronRight, CircleHelp, Clock3, Copy,
  Download, FileText, Flag, Lightbulb, Menu, MessagesSquare, Minus,
  Paperclip, Pause, Play, Plus, RefreshCw, Send, Settings2, Shuffle, SlidersHorizontal,
  Square, Unplug, Users, X, Zap,
} from 'lucide-react';
import { marked } from 'marked';
import DOMPurify from 'dompurify';
import claude from '@lobehub/icons-static-svg/icons/claude-color.svg';
import gpt from '@lobehub/icons-static-svg/icons/openai.svg';
import gemini from '@lobehub/icons-static-svg/icons/gemini-color.svg';
import swe from '@lobehub/icons-static-svg/icons/devin-color.svg';
import deepseek from '@lobehub/icons-static-svg/icons/deepseek-color.svg';
import grok from '@lobehub/icons-static-svg/icons/grok.svg';
import local from '@lobehub/icons-static-svg/icons/ollama.svg';
import { callLimit, commands, labels, parseTopic } from '../commands.mjs';
import { autoModel } from '../models.mjs';
import './style.css';
import { SummitSidebar, useLibrary } from './sidebar.jsx';
import './terrace.css';

const logos = { claude, gpt, gemini, swe, deepseek, grok, local };
const names = { claude: 'Claude', gpt: 'GPT', gemini: 'Gemini', swe: 'Devin SWE', deepseek: 'DeepSeek', grok: 'Grok', local: 'Ollama' };
const routes = { claude: 'Claude Code', codex: 'Codex', agy: 'Antigravity', devin: 'Devin CLI', api: 'Direct API', router: 'OpenRouter', ollama: 'Local server' };
const statusText = { login: 'Sign-in required', ready: 'Signed in', missing: 'Not installed', unknown: 'Check login' };
const examples = [
  'Should we build a native mobile app or launch a responsive web app first?',
  'What is the most useful AI product a two-person team could launch in six weeks?',
  'How could we cut meeting time in half without slowing down decisions?',
  'Should a small engineering team start with microservices or a modular monolith?',
];
const running = s => ['running', 'paused', 'synthesizing'].includes(s?.status);
const date = time => new Date(time).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
const initial = { topic: '', context: '', mode: 'general', rounds: 3, guided: false, promptOnly: false };
const getPage = () => location.hash.slice(1) || 'new';
const go = page => { location.hash = page; };
const sample = {
  id: 'sample', topic: examples[0], mode: 'decide', round: 2, rounds: 2, judge: 'claude', calls: 0,
  status: 'complete', notes: [], members: ['claude', 'gpt', 'gemini'].map(id => ({ id, name: names[id] })),
  turns: [
    ['claude', 1, 'Start on the web. Shareable links and a single release process help a small team test the core workflow before investing in two app stores.'],
    ['gpt', 1, 'If field teams use this daily without reliable connectivity, a native app could be the safer choice. Test offline recovery before committing.'],
    ['gemini', 1, 'Interview five intended users about device constraints. A feature preference is less informative than observing an actual session.'],
    ['claude', 2, 'The connectivity objection changes the plan. Test a web prototype under intermittent connectivity first.'],
    ['gpt', 2, 'I would support the web pilot if it includes an explicit recovery test. One lost submission is grounds to revisit the choice.'],
    ['gemini', 2, 'Measure completion and lost drafts during a week of field use. Separate device limitations from design problems.'],
    ['claude', 2, '**Pilot the responsive web app first.** Spend one week testing the core workflow with five users on their own devices.\n\n### What changed\nThe original web-first proposal optimized for speed. The strongest objection was data loss in unreliable networks, so offline recovery is now a release criterion.\n\n### Decision rule\nKeep the web approach if users can finish the workflow and recover every draft. If device limitations cause data loss, prototype a native version before expanding.'],
  ].map(([id, round, answer], i) => ({ id, round, answer, key: i, final: i === 6 })),
};

async function api(path, data) {
  const res = await fetch(`/api/${path}`, {
    method: data ? 'POST' : 'GET', headers: { 'Content-Type': 'application/json', 'X-Quorum': 'local' },
    body: JSON.stringify(data),
  });
  const json = await res.json();
  if (!res.ok) throw new Error(json.error);
  return json;
}

function Logo() {
  return <svg width="32" height="32" viewBox="0 0 36 36" fill="currentColor" aria-hidden="true">
    {[0, 60, 120, 180, 240, 300].map(angle =>
      <path key={angle} transform={`rotate(${angle} 18 18)`} d="M17 1 Q18 0 20 1 L29 6 L22 10 L12 5Z"/>)}
    <path d="M18 10 25 14 25 22 18 26 11 22 11 14Z"/>
  </svg>;
}

function CopyButton({ text, title = 'Copy' }) {
  const [msg, setMsg] = useState('');
  async function copy() {
    try { await navigator.clipboard.writeText(text); setMsg('Copied'); }
    catch { setMsg('Select text to copy'); }
    setTimeout(() => setMsg(''), 2000);
  }
  return <button className="light" onClick={copy}>{msg === 'Copied' ? <Check/> : <Copy/>}{msg || title}</button>;
}

function Dialog({ title, children, close }) {
  const ref = useRef();
  useEffect(() => {
    ref.current.showModal();
    ref.current.querySelector('.command-list button')?.focus();
  }, []);
  return <dialog ref={ref} onCancel={close} onClick={e => { if (e.target === ref.current) close(); }}>
    <div className="dialog-inner">
      <div className="row"><h2>{title}</h2><button className="icon" aria-label="Close" onClick={close}><X/></button></div>
      {children}
    </div>
  </dialog>;
}

function Select({ title, icon: Icon, image, value, change, children }) {
  return <label className="field">{title}
    <span className="select">{Icon && <Icon/>}{image && <img src={image} alt=""/>}
      <select aria-label={title} value={value} onChange={e => change(e.target.value)}>{children}</select>
      <ChevronDown/>
    </span>
  </label>;
}

function Context({ value, save, close }) {
  const [text, set] = useState(value);
  const [error, fail] = useState('');
  async function load(file) {
    if (!file) return;
    if (file.size > 120000) return fail('Choose a smaller text file.');
    const result = [text, await file.text()].filter(Boolean).join('\n\n');
    if (result.length > 30000) return fail('Limit context to 30,000 characters.');
    set(result);
    fail('');
  }
  return <Dialog title="Add context" close={close}>
    <p>Paste relevant parts of your conversation, a draft or constraints. All selected providers receive this text.</p>
    <textarea rows="10" autoFocus maxLength={30000} value={text} placeholder="Background, documents, or an initial proposal..." onChange={e => set(e.target.value)}/>
    <div className="row"><label className="link"><Paperclip/>Attach text file<input type="file" hidden accept=".txt,.md,.json,.csv" onChange={e => load(e.target.files[0])}/></label>
      <small>{text.length.toLocaleString()} / 30,000</small></div>
    {error && <p className="error">{error}</p>}
    <div className="actions"><button className="light" onClick={() => save('')}>Clear</button><button className="primary" onClick={() => save(text)}>Save context</button></div>
  </Dialog>;
}

function Settings({ config, refresh, close, tab }) {
  const [section, open] = useState(tab);
  const [checking, busy] = useState(false);
  const json = JSON.stringify(config.mcp, null, 2);
  return <Dialog title={section === 'models' ? 'Model connections' : 'Integrations'} close={close}>
    {section === 'models' ? <>
      <p>Quorum uses your signed-in local clients first, then Devin, direct APIs or OpenRouter. Model access and usage limits depend on each account.</p>
      {config.models.map(m => {
        const client = config.clients?.find(c => c.seat === m.id);
        const choices = Object.entries(m.routes);
        return <div className="connection" key={m.id}><img src={logos[m.id]} alt=""/><b>{m.name}</b>
          <span>{choices.map(([k,v]) => `${routes[k]}${v === 'default' ? '' : `: ${v}`}`).join(', ') ||
            (client ? `${client.name} · ${statusText[client.status]}` : 'Not connected')}
            {client?.status === 'ready' && <small className="connected">Signed in</small>}</span></div>;
      })}
      <details><summary>Devin CLI · {statusText[config.status]}</summary>
        <p>Optional for Claude, GPT and Gemini. To add Devin SWE, run this in the project terminal and refresh after sign-in.</p>
        <pre>npm run devin-login</pre></details>
      <details><summary>Connect API providers</summary><p>Set ANTHROPIC_API_KEY, OPENAI_API_KEY or GEMINI_API_KEY in your server environment and restart with npm start. For OpenRouter, set OPENROUTER_API_KEY and the desired ROUTER_*_MODEL aliases. API billing is separate.</p></details>
      <details><summary>Additional seats</summary><p>Configure ROUTER_DEEPSEEK_MODEL or ROUTER_GROK_MODEL with OpenRouter, or set OLLAMA_MODEL to an installed model and restart Quorum. Ollama uses 127.0.0.1:11434. Other selected providers still receive the shared brief and replies.</p></details>
      <div className="actions"><button className="light" onClick={() => open('apps')}>Integrations</button>
        <button className="primary" disabled={checking} onClick={async () => { busy(true); await refresh(); busy(false); }}><RefreshCw/>{checking ? 'Checking...' : 'Refresh connections'}</button></div>
    </> : <>
      <h3>Claude Desktop and local MCP clients</h3>
      <p>Keep Quorum running. Merge this entry into your client's MCP configuration and restart the client.</p>
      <pre>{json}</pre><CopyButton text={json} title="Copy configuration"/>
      <p>Ask your assistant: "Use council_start to debate this proposal with three rounds. Include only my approved brief. Poll council_status for the final answer."</p>
      <h3>Terminal</h3>
      <pre>node council.mjs ask "Your question" --mode decide --rounds 3</pre>
      <p>For chats without local MCP support, put a brief in Add context. Connected models will still debate it automatically.</p>
    </>}
  </Dialog>;
}

function ModelPicker({ catalog, route, draft, value, change }) {
  const options = catalog.options?.[route] ?? {};
  const recommended = autoModel(catalog, route, draft);
  const available = value === 'auto' || Object.hasOwn(options, value);
  const label = id => options[id] || id;
  return <label className={`model-picker ${available ? '' : 'unavailable'}`}>
    <span>{value === 'auto' ? 'Auto' : available ? 'Selected' : 'Unavailable'}<ChevronDown/></span>
    <b title={label(value === 'auto' ? recommended : value)}>{label(value === 'auto' ? recommended : value)}</b>
    <select aria-label={`${catalog.name} model`} value={value} onChange={e => change(e.target.value)}>
      <option value="auto">Auto · {label(recommended)}</option>
      {!available && <option value={value} disabled>{value} (unavailable)</option>}
      {Object.entries(options).map(([id, name]) => <option key={id} value={id}>{name}</option>)}
    </select>
  </label>;
}

function CommandList({ options, choose, active }) {
  const list = useRef();
  const inline = active !== undefined;
  useEffect(() => {
    if (inline) list.current.children[active]?.scrollIntoView({ block: 'nearest' });
  }, [active, inline, options[active]?.name]);
  return <div ref={list} className="command-list" id={inline ? 'suggestions' : undefined}
    role={inline ? 'listbox' : 'group'} aria-label="Slash commands" onKeyDown={e => {
      if (e.key === 'Tab' && !e.shiftKey && !e.altKey && !e.metaKey && !e.ctrlKey) {
        e.preventDefault();
        e.target.click();
        return;
      }
      if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
      e.preventDefault();
      const rows = list.current.children;
      const index = Array.from(rows).indexOf(e.target);
      rows[(index + (e.key === 'ArrowDown' ? 1 : -1) + rows.length) % rows.length].focus();
    }}>{options.map((c, i) => <button key={c.name} onClick={() => choose(c)}
      {...(inline && { id: `suggestion-${i}`, role: 'option', 'aria-selected': i === active, tabIndex: -1 })}>
    <code>/{c.name}</code><span><b>{c.label}</b><small>{c.example}</small></span>
  </button>)}</div>;
}

function Rounds({ value, change }) {
  return <div className="rounds">Rounds
    <div>
      <button aria-label="Fewer rounds" disabled={value<=1} onClick={()=>change(value-1)}><Minus/></button>
      <label className="knob" style={{'--angle':`${(value-4)*42}deg`}}>
        <input aria-label="Depth" type="range" min="1" max="7" value={value} onChange={e=>change(+e.target.value)}/>
        <span>{value}</span>
      </label>
      <button aria-label="More rounds" disabled={value>=7} onClick={()=>change(value+1)}><Plus/></button>
    </div>
  </div>;
}

function Composer({ config, start, draft, setDraft, open, busy, cancel }) {
  const followUp = !!cancel;
  const [settings, setSettings] = useState(false);
  const [modal, show] = useState('');
  const [example, next] = useState(0);
  const [highlight, setHighlight] = useState(0);
  const [error, fail] = useState('');
  const input = useRef();
  useEffect(() => {
    if (followUp) {
      input.current.focus({ preventScroll: true });
      input.current.scrollIntoView({ block: 'center' });
    }
  }, [followUp]);
  const patch = data => { fail(''); setDraft({ ...draft, ...data }); };
  const { topic, context, guided, seats, promptOnly } = draft;
  const parsed = parseTopic(draft);
  const { mode, rounds, quick } = parsed;
  const typingCommand = !promptOnly && /^\/[a-z]*$/i.test(topic.trimStart());
  const suggestions = typingCommand && highlight !== null && !modal ? commands.filter(c => `/${c.name}`.startsWith(topic.trim().toLowerCase())) : [];
  function navigateCommands(e) {
    if ((e.metaKey || e.ctrlKey) && e.key==='Enter' && !e.nativeEvent.isComposing && !busy && !suggestions.length) {
      e.preventDefault();
      submit();
      return;
    }
    if (!suggestions.length || e.nativeEvent.isComposing || e.shiftKey || e.altKey || e.metaKey || e.ctrlKey) return;
    if (!['ArrowDown', 'ArrowUp', 'Enter', 'Tab', 'Escape'].includes(e.key)) return;
    e.preventDefault();
    if (e.key === 'Escape') setHighlight(null);
    else if (e.key === 'Enter' || e.key === 'Tab') chooseCommand(suggestions[highlight]);
    else setHighlight(i => (i + (e.key === 'ArrowDown' ? 1 : -1) + suggestions.length) % suggestions.length);
  }
  function chooseCommand(c) {
    const body = typingCommand ? '' : parsed.topic;
    const prefix = c.name === 'quick' ? parsed.prefixes.find(p => p.name !== 'quick') : parsed.prefixes.find(p => p.name === 'quick');
    patch({ topic: `${prefix ? `/${prefix.name} ` : ''}/${c.name} ${body}` });
    show('');
    requestAnimationFrame(() => input.current?.focus());
  }
  const peerReview = !promptOnly && !quick && !!draft.peerReview;
  const judgeOnly = !promptOnly && !!draft.judgeOnly;
  const editors = draft.editors ?? [(seats.find(m => m.enabled) ?? seats.find(m => m.route))?.id];
  const members = seats.filter(m => promptOnly ? m.route && editors.includes(m.id) : m.enabled);
  const preferred = promptOnly ? draft.combiner : draft.judge;
  const judge = members.some(m => m.id === preferred) ? preferred : members[0]?.id;
  const combine = promptOnly && members.length > 1;
  const calls = callLimit(members.length, { rounds, promptOnly, peerReview, judgeOnly });
  const ready = members.length >= (promptOnly ? 1 : judgeOnly ? 3 : 2);
  const seat = (id, change) => patch({ seats: seats.map(m => m.id === id ? { ...m, ...change } : m) });
  const close = () => show('');
  function submit() {
    if (parsed.error) return fail(parsed.error);
    if (!parsed.topic && parsed.prefixes.length) return fail('Add a question after the command.');
    if (!topic.trim()) { input.current.focus(); return fail(promptOnly ? 'Enter a prompt to improve.' : 'Enter a question to start your debate.'); }
    if (!ready) return;
    if (calls > config.maxCalls) return fail(`Reduce calls to ${config.maxCalls} or fewer.`);
    if (context.length > 30000) return fail('Use Edit context to shorten the prior discussion to 30,000 characters.');
    if (topic.trim().length > 30000) return fail('Shorten the question to 30,000 characters or move background material to Add context.');
    start({ topic, context, parentId: draft.parentId, mode, rounds, guided, judge, promptOnly, peerReview, judgeOnly,
      criteria: !promptOnly && mode === 'decide' ? draft.criteria?.trim() || undefined : undefined,
      searchQuery: !promptOnly && mode === 'research' ? draft.searchQuery?.trim() || undefined : undefined,
      members: members.map(({ id, role, route, model }) => ({ id, role, route, model })) });
  }
  return <div className={`composer reveal${followUp ? ' reply' : ''}`}>
    {followUp ? <>
      <div className="row"><h2><MessagesSquare/>Ask a follow-up</h2>
        <button className="subtle" disabled={busy} onClick={cancel}>Cancel</button></div>
      <p className="reply-preview">{draft.previousTopic}</p>
      <small>{context === draft.previousContext ? 'Previous question and recommendation included.' :
        context ? 'Using your edited context.' : 'No previous text will be sent.'}</small>
      {context.length > 30000 && <p className="error">This discussion exceeds 30,000 characters. Shorten it in Edit context before sending.</p>}
    </> : <h1>{promptOnly ? 'Improve your prompt' : 'Ask the council'}</h1>}
    <div className="prompt">
      <textarea aria-label={followUp ? 'Follow-up question' : promptOnly ? 'Original prompt' : 'Debate question'}
        placeholder={followUp ? 'What would you like the council to clarify or challenge?' : promptOnly ? 'Write or paste the prompt you want to improve...' : 'Ask a question or type / to choose a command'} ref={input}
        aria-controls={suggestions.length ? 'suggestions' : undefined}
        aria-activedescendant={suggestions.length ? `suggestion-${highlight}` : undefined}
        aria-autocomplete="list" value={topic} onChange={e => { setHighlight(0); patch({ topic: e.target.value }); }}
        onKeyDown={navigateCommands}/>
      {!!suggestions.length && <CommandList options={suggestions} choose={chooseCommand} active={highlight}/>}
      {topic.length > 1000 && <small>{topic.length.toLocaleString()} / 30,000 characters</small>}
      <div className="row wrap">
        <button className={context ? 'link' : 'subtle'} onClick={() => show('context')}>{context ? <FileText/> : <Paperclip/>}{context ? 'Edit context' : 'Add context'}</button>
        {!promptOnly && <button className="subtle" onClick={() => show('commands')}><code aria-hidden="true">/</code> Commands</button>}
        {!followUp && <button className="subtle" onClick={() => { patch({ topic: examples[example] }); next((example + 1) % examples.length); input.current.focus(); }}><Shuffle/>Try an example</button>}
        {!followUp && <label className="rewrite"><input type="checkbox" checked={promptOnly} onChange={e => patch({ promptOnly: e.target.checked })}/>Improve prompt only</label>}
      </div>
    </div>
    {modal === 'commands' && <Dialog title="Slash commands" close={close}>
      <p>Pick a command, then add your question. Combine /quick with a mode for one round. Nothing is sent until you start.</p>
      <CommandList options={commands} choose={chooseCommand}/>
    </Dialog>}
    {!!parsed.prefixes.length && <div className="command-preview"><b>{labels[mode]}</b> · {rounds} {rounds === 1 ? 'round' : 'rounds'} · {config.modes[mode]}</div>}
    {followUp && <div className="row wrap reply-settings">
      <small>{members.map(m => names[m.id]).join(', ')} · {labels[mode]} · {rounds} {rounds === 1 ? 'round' : 'rounds'}</small>
      <button className="link" aria-expanded={settings} onClick={() => setSettings(!settings)}><SlidersHorizontal/>{settings ? 'Hide settings' : 'Change settings'}</button>
    </div>}
    {promptOnly && <small className="edit-hint">Select one or more models to rewrite your prompt without answering it.</small>}
    {(!followUp || settings || !ready) && <>
    <div className="row section-title"><h2>{promptOnly ? 'Prompt editors' : 'Council members'} <span className="number">{members.length}</span></h2>
      <button className="subtle" onClick={() => promptOnly ? open('models') : show('members')}><SlidersHorizontal/>{promptOnly?'Connections':'Configure'}</button></div>
    <div className="cards">
      {seats.map((m, i) => {
        const { id, role, route, model } = m;
        if (!route) return null;
        const selected = members.includes(m);
        const client = route === 'auto' ? config.models[i].preferred : route;
        return <div key={id} className="member-card">
          <button aria-pressed={selected} title={routes[client]} className={`seat ${selected ? 'selected' : ''}`}
            onClick={() => promptOnly ? patch({ editors: selected ? editors.filter(key => key !== id) : [...editors, id] }) : seat(id, { enabled: !selected })}>
            <img alt="" src={logos[id]}/><b>{names[id]}</b><span className="check">{selected && <Check/>}</span>
            <span className="role" aria-hidden={promptOnly}>{promptOnly?'Editor':role}</span>
          </button>
          {client && <ModelPicker catalog={config.models[i]} route={client} draft={{ ...draft, ...parsed }}
            value={model} change={model => seat(id, { model })}/>}
        </div>;
      })}
    </div>
    {combine && <div className="combine">
      <Select title="Combine drafts with" value={judge} change={combiner => patch({ combiner })}>
        {members.map(m => <option key={m.id} value={m.id}>{names[m.id]}</option>)}
      </Select>
      <small>Each editor writes a separate draft. {names[judge]} combines them into one prompt.</small>
    </div>}
    {!promptOnly && <div className="options">
      <Select title="Debate mode" icon={MessagesSquare} value={mode} change={mode => patch({ mode, topic: parsed.prefixes.length ? `${quick ? '/quick ' : ''}${parsed.topic}` : topic })}>
        {Object.entries(labels).map(([k,v]) => <option key={k} value={k}>{v}</option>)}
      </Select>
      <Rounds value={rounds} change={r => patch({ rounds:r, mode, topic:quick ? parsed.topic : topic })}/>
      <Select title="Final judge" image={logos[judge]} value={judge || ''} change={judge => patch({ judge })}>
        {members.map(m => <option key={m.id} value={m.id}>{names[m.id]}</option>)}
      </Select>
    </div>}
    {!promptOnly && mode === 'decide' && <label className="field mode-input">Decision criteria and weights
      <input maxLength={1000} value={draft.criteria ?? ''} onChange={e => patch({ criteria: e.target.value })}
        placeholder="Optional: reliability 50%, cost 30%, speed 20%"/>
    </label>}
    {!promptOnly && mode === 'research' && <label className="field mode-input">Search published research (optional)
      <input maxLength={300} value={draft.searchQuery ?? ''} onChange={e => patch({ searchQuery: e.target.value })}
        placeholder="Public keywords, e.g. momentum trading transaction costs"/>
      <small>Only this field goes to Crossref when you start. Leave it blank to use supplied evidence only.</small>
    </label>}
    {!promptOnly && <div className="review-options">
      <Select title="Participation" icon={guided && rounds > 1 ? Users : Zap} value={guided && rounds > 1 ? 'guided' : 'auto'} change={v => patch({ guided: v === 'guided' })}>
        <option value="auto">Autonomous</option>{rounds > 1 && <option value="guided">Pause each round</option>}
      </Select>
      <label><input type="checkbox" disabled={!!quick} checked={peerReview} onChange={e => patch({ peerReview: e.target.checked })}/>Blind peer scores</label>
      <label><input type="checkbox" checked={judgeOnly} onChange={e => patch({ judgeOnly: e.target.checked })}/>Separate judge</label>
      {(peerReview || judgeOnly || quick) && <small>
        {peerReview && 'Each speaker rates the other final drafts in one extra call. '}
        {judgeOnly && 'The judge only writes the verdict. '}
        {quick && '/quick skips peer scores and follow-up rounds.'}
      </small>}
    </div>}
    </>}
    {error && <p className="error">{error}</p>}
    <div className="row launch">
      <div className="estimate">{ready ? <><Zap/>{calls === 1 ? '1 model call' : `Up to ${calls} model calls`}</> :
        <><Unplug/>{promptOnly ? 'Select a connected editor' : judgeOnly ? 'Select two speakers and a judge' : 'Select two connected models'}<span>·</span><button className="link" onClick={() => open('models')}>Connections</button></>}</div>
      <button className="primary start" disabled={busy || !ready || (followUp && (!topic.trim() || context.length > 30000))} onClick={submit}>{followUp ? 'Send follow-up' : promptOnly ? 'Improve prompt' : 'Start debate'}<ArrowRight/></button>
    </div>
    {modal === 'context' && <Context value={context} save={context => { patch({ context }); close(); }} close={close}/>}
    {modal === 'members' && <Dialog title="Configure council" close={close}>
      <p>Set a role for each participant. Auto uses the preferred connection shown on each card. The server runs every round and collects the replies.</p>
      {seats.map((m,i) => <div className="member-setting" key={m.id}>
        <label><input type="checkbox" disabled={!m.route} checked={m.enabled} onChange={() => seat(m.id, { enabled: !m.enabled })}/>{names[m.id]}</label>
        <input aria-label={`${names[m.id]} role`} value={m.role} maxLength={80} onChange={e => seat(m.id, { role: e.target.value })}/>
        {!m.route ? <small>Not connected</small> : <Select value={m.route} change={route => seat(m.id, { route, model: 'auto' })}>
          <option value="auto">Auto</option>
          {Object.keys(config.models[i].routes).map(r => <option key={r} value={r}>{routes[r]}</option>)}
        </Select>}
      </div>)}
      <div className="actions"><button className="light" onClick={() => { close(); open('models'); }}>Connections</button>
        <button className="primary" onClick={close}>Done</button></div>
    </Dialog>}
  </div>;
}

function Markdown({ text }) {
  const html = DOMPurify.sanitize(marked.parse(text), {
    ALLOWED_TAGS: ['p','strong','em','ul','ol','li','pre','code','blockquote','h1','h2','h3','h4','br','hr','table','thead','tbody','td','th','tr','del'],
    ALLOWED_ATTR: [],
  });
  return <div className="markdown" dangerouslySetInnerHTML={{ __html: html }}/>;
}

function modelLabel(s, turn) {
  const member = s.members.find(m => m.id === turn.id);
  const client = routes[turn.route ?? member?.route] ?? names[turn.id];
  if (turn.model) return `${client} · ${turn.model}`;
  if (member?.model && member.model !== 'default') return `${client} · ${member.model} (requested)`;
  return member?.model ? `${client} · CLI default` : client;
}

function tokenLabel(u) {
  if (!u) return 'Tokens not reported';
  if (u.estimated) return `Est. ${u.output.toLocaleString()} output tokens`;
  return `${u.total.toLocaleString()} tokens`;
}

function breakdown(u) {
  return u?.input != null && u?.output != null ? `${u.input.toLocaleString()} in · ${u.output.toLocaleString()} out` : '';
}

function totalUsage(turns) {
  const counted = turns.filter(t => t.usage?.total != null);
  if (!counted.length) return '';
  const total = counted.reduce((sum, t) => sum + t.usage.total, 0);
  const partial = counted.length < turns.length ? ` (${counted.length}/${turns.length} calls reported)` : '';
  return ` · ${total.toLocaleString()} tokens${partial}`;
}

function Turn({ s, turn, open, toggle, reuse }) {
  const { id, final, answer, error, usage } = turn;
  const title = final ? (s.promptOnly ? 'Improved prompt' : 'Final recommendation') :
    `${names[id]}${turn.review ? ' · review' : s.promptOnly ? '' : ` · Seat ${String.fromCharCode(65 + s.members.findIndex(m => m.id === id))}`}`;
  const state = error ? 'Failed' : running(s) ? 'Working...' : 'Stopped';
  const actions = <>
    {s.promptOnly && <button className="light" onClick={() => reuse({ topic: answer })}>Use in debate<ArrowRight/></button>}
    <CopyButton text={answer} title={s.promptOnly ? 'Copy prompt' : 'Copy'}/>
  </>;
  return <article className={`turn ${final ? 'final' : ''}`}>
    <button className="turn-head" aria-expanded={open} aria-controls={`answer-${turn.key}`} onClick={toggle}>
      <img src={logos[id]} alt=""/>
      <span className="identity"><b>{title}</b><small>{modelLabel(s, turn)}</small></span>
      <span className={`tokens ${error ? 'failed' : ''}`}>{answer ? tokenLabel(usage) : state}
        {breakdown(usage) && <small>{breakdown(usage)}</small>}
      </span>
      <ChevronDown/>
    </button>
    <div id={`answer-${turn.key}`} hidden={!open} className="turn-body">
      {open && (answer ? <>
        {s.promptOnly && <div className="actions prompt-tools">{actions}</div>}
        {turn.scores ? turn.scores.map(v => <p key={v.id}><b>{names[v.id]} · {v.score}/10</b> {v.reason}</p>) :
          <>{turn.review && <p className="error">Invalid ballot. Not counted.</p>}<Markdown text={answer}/></>}
        <div className="actions">{actions}</div>
      </> : error ? <p className="error">{error}</p> : <small className="waiting">{state}</small>)}
    </div>
  </article>;
}

function exportSession(s) {
  const lines = [`# ${s.topic}`, s.context || '', `Mode: ${s.mode} | Status: ${s.status} | ${s.promptOnly ? 'Editor' : 'Judge'}: ${names[s.judge]}${totalUsage(s.turns)}`];
  if (s.criteria) lines.push(`Criteria: ${s.criteria}`);
  if (s.sourceWarning) lines.push(s.sourceWarning);
  for (const src of s.sources ?? []) lines.push(`[${src.id}] ${src.title} ${src.url}`, src.excerpt || '');
  const addTurn = t => lines.push([modelLabel(s, t), tokenLabel(t.usage), breakdown(t.usage)].filter(Boolean).join(' · '), t.answer || t.error || 'No response');
  const verdict = s.turns.find(t => t.final);
  if (verdict) {
    lines.push(s.promptOnly ? '## Improved prompt' : '## Final recommendation');
    addTurn(verdict);
  }
  for (let i = 1; i <= s.round; i++) {
    const replies = s.turns.filter(t => !t.final && !t.review && t.round === i);
    if (s.promptOnly && !replies.length) continue;
    lines.push(s.promptOnly ? '## Individual drafts' : `## Round ${i}`);
    for (const t of replies) {
      lines.push(`### ${names[t.id]}`);
      addTurn(t);
    }
    for (const n of s.notes.filter(n => n.afterRound === i)) lines.push(`User note: ${n.text}`);
  }
  if (s.rankings) {
    lines.push('## Peer scores (advisory)');
    for (const r of s.rankings) lines.push(`${names[r.id]}: ${r.mean?.toFixed(1) ?? 'N/A'} / 10 (${r.votes} votes)`);
    for (const t of s.turns.filter(t => t.review)) {
      lines.push(`### ${names[t.id]}`);
      addTurn(t.scores ? { ...t, answer: t.scores.map(v => `${names[v.id]}: ${v.score}/10. ${v.reason}`).join('\n\n') } : t);
    }
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([lines.join('\n\n')], { type: 'text/markdown' }));
  a.download = `quorum-${s.id}.md`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

function Session({ s, control, reuse, config, busy, start, open, draftFrom, history }) {
  const [reply, setReply] = useState(null);
  const children = history.filter(item => item.parentId === s.id);
  const [note, set] = useState('');
  const [compare, setCompare] = useState(false);
  const [expanded, setExpanded] = useState({});
  const pending = running(s);
  const final = s.turns.find(t => t.final);
  function beginReply() {
    const context = [s.parentId && s.context, `Prior question:\n${s.topic}`, `Prior recommendation:\n${final.answer}`]
      .filter(Boolean).join('\n\n');
    setReply({ ...draftFrom(s), topic: '', context, previousContext: context, previousTopic: s.topic,
      parentId: s.id === 'sample' ? undefined : s.id });
  }
  const replies = s.turns.filter(t => !t.final && !t.review);
  const reviews = s.turns.filter(t => t.review);
  const allOpen = replies.every(t => expanded[t.key]);
  function renderTurn(turn) {
    const open = expanded[turn.key] ?? turn.final;
    return <Turn key={turn.key} {...{ s, turn, open, reuse }}
      toggle={() => setExpanded(prev => ({ ...prev, [turn.key]: !open }))}/>;
  }
  const saved = s.status === 'draft';
  const paused = s.status === 'paused';
  return <div className="session reveal">
    <div className="row"><span className="tag">{s.id === 'sample' ? 'Illustrative example · not a live run' : s.status}</span>
      <div className="inline"><button className="light" onClick={() => reuse(s)}><RefreshCw/>Reuse</button>
        <button className="light" onClick={() => exportSession(s)}><Download/>Export</button></div></div>
    {s.parentId && <a className="link previous-debate" href={`#${s.parentId}`}><MessagesSquare/>Back to previous debate</a>}
    <h1>{s.topic.length > 160 ? s.topic.slice(0, 115).trimEnd() + '...' : s.topic}</h1>
    {!saved && <p>{s.promptOnly ? `Prompt only · ${s.members.map(m => names[m.id]).join(', ')} · ${s.calls} ${s.calls === 1 ? 'call' : 'calls'}` :
      `${labels[s.mode]} · Round ${s.round} of ${s.rounds} · ${s.calls} calls · ${names[s.judge]} as judge`}{totalUsage(s.turns)}</p>}
    {s.topic.length > 160 && <details><summary>Full question · {s.topic.length.toLocaleString()} characters</summary><pre>{s.topic}</pre></details>}
    {s.unavailableJudge && <p>{names[s.unavailableJudge]} was unavailable. {names[s.judge]} took over synthesis.</p>}
    {s.error && <p className="error">{s.error}</p>}
    {s.criteria && <p>Decision criteria: {s.criteria}</p>}
    {s.searching && pending && <p>Looking up publications on Crossref...</p>}
    {s.sourceWarning && <p className="error">{s.sourceWarning}</p>}
    {!!s.sources?.length && <details><summary>{s.sources.length} Crossref records · {s.searchQuery}</summary>
      {s.sources.map(src => <div className="source" key={src.id}>
        <a href={src.url} target="_blank" rel="noopener noreferrer">[{src.id}] {src.title} {src.year}</a>
        <p>{src.excerpt || 'Metadata only. No abstract supplied.'}</p>
      </div>)}</details>}
    {s.converged && <p>The panel reported agreement and stopped early.</p>}
    {s.context && <details><summary>Shared context</summary><pre>{s.context}</pre></details>}
    {saved && <div className="controls">
      <h3><Zap/>Saved question</h3>
      {s.members.length < 2 ? <p>Connect at least two models in Models to start.</p> :
        <p>{s.members.map(m => routes[m.route]).join(', ')} · {s.rounds} rounds · Up to {s.limit} model calls</p>}
      {s.limit > config.maxCalls && <p>Use Reuse to choose fewer rounds or participants.</p>}
      <button className="primary" disabled={busy || s.members.length < 2 || s.limit > config.maxCalls}
        onClick={() => control({ action: 'start' })}>Start debate<ArrowRight/></button>
    </div>}
    {pending && <div className="controls">
      {s.reviewing && <p>Collecting independent peer scores...</p>}
      {!s.promptOnly && !final && !s.reviewing && !s.searching && <>
        <div className="inline"><input aria-label="Intervention" placeholder="Add a constraint or challenge for the next round or judge..." maxLength={3000} value={note} onChange={e => set(e.target.value)}/>
          <button className="primary" disabled={!note.trim()} onClick={async () => { if (await control({ action: 'note', text: note })) set(''); }}><Send/>Send</button></div>
        <p>{paused ? 'Paused between rounds.' : s.finish ? 'Synthesis queued.' : s.pause ? 'Will pause after this round.' : 'New notes apply to the next round or the judge.'}</p>
      </>}
      <div className="inline wrap">
        {!final && !s.finish && !s.reviewing && !s.searching && <>
          {s.round < s.rounds && <button className="light" onClick={() => control({ action: s.pause ? 'resume' : 'pause' })}>{s.pause ? <Play/> : <Pause/>}{paused ? 'Next round' : s.pause ? 'Keep running' : 'Pause after round'}</button>}
          {s.round < s.rounds && <button className="light" onClick={() => control({ action: 'finish' })}><Flag/>{paused ? 'Synthesize now' : 'Finish after round'}</button>}
        </>}
        <button className="light stop" onClick={() => control({ action: 'stop' })}><Square/>Stop</button>
      </div>
    </div>}
    {s.turns.some(t => t.usage?.estimated) && <small className="usage-note">Full usage is unavailable for some replies. Estimates count only the visible output.</small>}
    {final && renderTurn(final)}
    {final?.answer && !s.promptOnly && s.status === 'complete' && (reply ?
      <Composer {...{ config, busy, start, open }} draft={reply} setDraft={setReply} cancel={() => setReply(null)}/> :
      <div className="followup">
        <button className="link" onClick={beginReply}><MessagesSquare/>Ask a follow-up</button>
        <small>Continue with this question and recommendation.</small>
      </div>)}
    {!!children.length && <div className="related"><h3>Follow-ups</h3>
      {children.map(item => <a key={item.id} href={`#${item.id}`}><span>{item.topic}</span><ChevronRight/></a>)}
    </div>}
    {!!s.rankings && <div className="scorecard"><h2>Blind peer scores</h2>
      <small>Out of 10. No self-scores. {reviews.filter(t => t.scores).length} of {reviews.length} ballots counted. Scores are opinions, not confidence levels.</small>
      {s.rankings.map(r => <div key={r.id} className="score"><b>{names[r.id]}</b><meter min="0" max="10" value={r.mean ?? 0}/>
        <span>{r.mean?.toFixed(1) ?? 'N/A'} · {r.votes} {r.votes === 1 ? 'vote' : 'votes'}</span></div>)}
    </div>}
    {!!reviews.length && <details><summary>Peer reviews ({reviews.length})</summary>{reviews.map(renderTurn)}</details>}
    {!!replies.length && <div className="row wrap transcript-bar"><h2>{s.promptOnly ? 'Individual drafts' : 'Discussion'}</h2>
      <button className="link" aria-pressed={compare} onClick={() => {
        setCompare(!compare);
        setExpanded(prev => ({ ...prev, ...Object.fromEntries(replies.map(t => [t.key, !compare])) }));
      }}>{compare ? 'List view' : 'Compare'}</button>
      <button className="link" onClick={() => setExpanded(prev => ({ ...prev, ...Object.fromEntries(replies.map(t => [t.key, !allOpen])) }))}>
        {allOpen ? 'Collapse all' : 'Expand all'}</button></div>}
    {s.promptOnly && <div className={compare ? 'comparison' : ''}>{replies.map(renderTurn)}</div>}
    {Array.from({ length: s.promptOnly ? 0 : s.round }, (_, i) => i + 1).map(round =>
      <section key={round}><h2>Round {round} · {round === 1 ? 'Independent views' : round === s.rounds ? 'Revision & ranking' : 'Cross-examination'}</h2>
        <div className={compare ? 'comparison' : ''}>{replies.filter(t => t.round === round).map(renderTurn)}</div>
        {s.notes.filter(n => n.afterRound === round).map((n,i) => <p key={i} className="note">After round {round}: {n.text}</p>)}</section>)}
  </div>;
}

function HistoryList({ history }) {
  const [query, setQuery] = useState('');
  const matches = history.filter(s => `${s.title} ${s.topic} ${s.project} ${s.mode} ${s.status}`.toLowerCase().includes(query.trim().toLowerCase()));
  return <div className="history"><h1>Debate history</h1>
    <input type="search" aria-label="Search history" placeholder="Filter by title, mode or status" value={query} onChange={e => setQuery(e.target.value)}/>
    {!matches.length && <p>{history.length ? 'No matching sessions.' : 'No debates yet.'} <a href="#new">Start a debate</a></p>}
    {matches.map(s => <a href={'#'+s.id} key={s.id}><Clock3/><span>{s.title}<small>{date(s.created)} · {s.mode === 'prompt' ? 'Prompt only' : labels[s.mode]} · {s.status}{s.archived?' · Archived':''}</small></span><ChevronRight/></a>)}
  </div>;
}

function App() {
  const [config, configure] = useState(null);
  const [draft, setDraft] = useState(initial);
  const [history, list] = useState([]);
  const library = useLibrary(history.map(s=>({...s,title:s.topic,project:'',view:s.mode==='prompt'?'Prompt':'Verdict'})), 'quorum.library.v1');
  const [page, navigate] = useState(getPage);
  const [session, update] = useState(null);
  const [modal, open] = useState('');
  const [menu, toggle] = useState(false);
  const [error, fail] = useState('');
  const [busy, block] = useState(false);
  const isSession = !['new', 'history', 'sample'].includes(page);
  async function load(refresh = false) {
    try {
      const data = await api('config', refresh ? { refresh: true } : undefined);
      configure(data);
      setDraft(d => ({ ...d, seats: data.models.map(({ id, role, routes, preferred }) => {
        const old = d.seats?.find(m => m.id === id);
        const route = preferred && (routes[old?.route] ? old.route : 'auto');
        return {
          id, role: old?.role || role, route, model: old?.model ?? 'auto',
          enabled: !!route && (!old?.route || old.enabled),
        };
      }) }));
      fail('');
    } catch (e) { fail(e.message); }
  }
  useEffect(() => {
    const change = () => { navigate(getPage()); toggle(false); fail(''); window.scrollTo(0,0); };
    window.addEventListener('hashchange', change);
    load();
    return () => window.removeEventListener('hashchange', change);
  }, []);
  useEffect(() => {
    let done = false, timer;
    async function poll() {
      try {
        const [items, current] = await Promise.all([api('debates'), isSession ? api(`debates/${page}`) : null]);
        if (done) return;
        list(items);
        update(current);
        timer = setTimeout(poll, running(current) ? 1000 : 5000);
      } catch (e) {
        if (!done) { fail(e.message); timer = setTimeout(poll, 4000); }
      }
    }
    poll();
    return () => { done = true; clearTimeout(timer); };
  }, [page]);
  async function start(spec) {
    block(true);
    try {
      const result = await api('debates', spec);
      update(result);
      go(result.id);
    } catch (e) { fail(e.message); } finally { block(false); }
  }
  async function control(data) {
    try { update(await api(`debates/${page}`, data)); fail(''); return true; }
    catch (e) { fail(e.message); return false; }
  }
  function draftFrom(source) {
    const restorePanel = source?.members && !source.promptOnly;
    const seats = draft.seats.map(m => {
      const saved = source?.members?.find(item => item.id === m.id);
      const catalog = config.models.find(item => item.id === m.id);
      const client = m.route === 'auto' ? catalog.preferred : m.route;
      const route = restorePanel && saved && catalog.routes[saved.route] ? saved.route : m.route;
      return { ...m, route, model: saved?.choice && (saved.route === client || saved.route === route) ? saved.choice : 'auto',
        role: restorePanel && saved?.role || catalog.role, enabled: restorePanel ? !!saved && !!route : m.enabled };
    });
    return { ...initial, seats, judge: restorePanel ? source.judge : draft.judge, topic: source?.topic || '', context: source?.context || '',
      mode: source?.promptOnly ? 'general' : source?.mode || 'general', promptOnly: !!source?.promptOnly,
      rounds: source?.promptOnly ? initial.rounds : source?.rounds ?? initial.rounds,
      guided: !!source?.guided, judgeOnly: !!source?.judgeOnly, peerReview: !!source?.peerReview,
      criteria: source?.criteria,
      editors: source?.promptOnly ? source.members.map(m => m.id) : undefined, combiner: source?.judge };
  }
  function fresh(source, promptOnly = !!source?.promptOnly) {
    setDraft({ ...draftFrom(source), promptOnly });
    go('new');
    toggle(false);
    fail('');
  }
  const title = page === 'new' ? draft.promptOnly ? 'Prompt editor' : 'New debate' : page === 'history' ? 'History' : page === 'sample' ? 'Example debate' : session?.promptOnly ? 'Prompt editor' : 'Debate';
  if (!config) return <div className="loading">{error || 'Opening Quorum...'}</div>;
  return <div className="shell Summit">
    <SummitSidebar library={library} mobile={menu} setMobile={toggle} active={page}
      brand={<div className="brand"><Logo/></div>} open={chat=>go(chat.id)}
      start={promptOnly=>fresh(null,promptOnly)} history={()=>go('history')} settings={()=>open('models')}/>
    <main className={page === 'new' ? 'home' : ''}>
      <header><div className="inline"><button className="icon phone-toggle" aria-label="Toggle navigation" onClick={() => toggle(!menu)}><Menu/></button>
        <span className="crumb">Workspace</span><ChevronRight className="crumb"/><b>{title}</b></div>
        <div className="inline">
          <button className="connections" title="Model settings" aria-label="Model settings" onClick={() => open('models')}>
            <span className="dot"/>{config.models.filter(m=>m.preferred).length} connected<Settings2/>
          </button>
          <button className="icon" title="How it works" onClick={()=>open('help')}><CircleHelp/></button>
        </div>
      </header>
      <div className="content">
        {error && <p className="error" role="alert">{error}</p>}
        {page === 'new' ? <Composer {...{ draft, setDraft, config, start, busy, open }}/> : page === 'history' ?
          <HistoryList history={library.chats}/> : (page === 'sample' || session?.id === page) && <Session key={page} s={page === 'sample' ? sample : session} control={control} reuse={fresh} {...{ config, busy, start, open, draftFrom, history }}/>}
      </div>
    </main>
    {modal === 'help' ? <Dialog title="How Quorum works" close={() => open('')}>
      <a className="link" href="#sample" onClick={()=>open('')}><BookOpen/>Example debate</a>
      <h3><Lightbulb/>Start with independent opinions</h3><p>Give the council a question and optional context. Choose roles, debate depth and who will make the final recommendation.</p>
      <h3><MessagesSquare/>Challenge and revise</h3><p>Every model sees earlier answers under seat letters. Add notes, pause between rounds or let the panel proceed. Unanimous agreement can end automatic debates early.</p>
      <h3><Flag/>Read the verdict</h3><p>Your judge combines the strongest ideas, disagreements and next steps. Peer scores are optional, not proof. Research can look up publication records via Crossref using a separate public query.</p>
      <p>Type / in the question box for all commands. Try /quick /challenge followed by your proposal for a one-round critique. Improve prompt only treats the text literally.</p>
      <p>The server runs the debate even if you close this tab. Selected providers receive the submitted material, including peer replies. History is saved locally in ~/.quorum.</p>
    </Dialog> : modal && <Settings config={config} refresh={() => load(true)} close={() => open('')} tab={modal}/>}
  </div>;
}

createRoot(document.getElementById('root')).render(<App/>);
