import React, { useEffect, useRef, useState } from 'react';
import {
  Archive, ArchiveRestore, Check, ChevronDown, ChevronRight, Ellipsis, Folder, FolderInput,
  FolderPlus, MessagesSquare, PanelLeftClose, PanelLeftOpen, PenLine, Pin, PinOff, Plus,
  History, Search, Settings2, Sparkles, SquarePen, X,
} from 'lucide-react';
import './sidebar.css';

export function useLibrary(entries, storageKey, projects = []) {
  const [library, update] = useState(()=>{
    try {
      const stored = JSON.parse(localStorage.getItem(storageKey));
      if (stored?.projects && stored?.items) return stored;
    } catch { /* The preview also works with browser storage disabled. */ }
    return {projects,items:{},compact:false};
  });
  useEffect(()=>{
    try { localStorage.setItem(storageKey, JSON.stringify(library)); } catch { /* In-memory only. */ }
  },[library]);
  const chats = entries.map(chat=>({...chat,...library.items[chat.id]}));
  return { ...library, chats, update };
}

function LibraryDialog({ title, close, children, anchor }) {
  const ref = useRef();
  useEffect(()=>{
    const dialog = ref.current;
    dialog.showModal();
    if (anchor) {
      dialog.style.left = `${Math.max(8,Math.min(anchor.left,innerWidth-dialog.offsetWidth-8))}px`;
      dialog.style.top = `${Math.max(8,Math.min(anchor.bottom+4,innerHeight-dialog.offsetHeight-8))}px`;
    }
    dialog.querySelector('input')?.select();
  },[anchor]);
  return <dialog ref={ref} aria-label={title} className={`library-dialog${anchor?' anchored':''}`}
    onCancel={close} onClick={e=>{if(e.target===ref.current) close();}}>
    <div>
      {!anchor && <div className="row"><h3>{title}</h3><button aria-label="Close" onClick={close}><X/></button></div>}
      {children}
    </div>
  </dialog>;
}

export function SummitSidebar({ library, mobile, setMobile, lights, brand, active, open, start, settings, history }) {
  const { projects, compact, chats, update } = library;
  const [group, expand] = useState('');
  const [popup, setPopup] = useState(null);
  const [query, search] = useState('');
  const [name, rename] = useState('');
  const [error, fail] = useState('');
  const visible = chats.filter(c=>!c.archived);
  const chosen = popup?.chat;
  const close = () => setPopup(null);
  const searchChats = () => { search(''); setPopup({title:'Search chats'}); };
  const choose = chat => { close(); setMobile(false); open(chat); };
  const begin = promptOnly => { setMobile(false); start(promptOnly); };
  const change = (chat,patch) => {
    update(prev=>({...prev,items:{...prev.items,[chat.id]:{...prev.items[chat.id],...patch}}}));
    close();
  };
  const form = (title,chat) => {
    fail(''); rename(title==='Rename chat'?chat.title:''); setPopup({title,chat});
  };
  const save = e => {
    e.preventDefault();
    const value = name.trim();
    if (!value) return;
    if (popup.title==='Rename chat') return change(chosen,{title:value});
    if (projects.some(p=>p.toLowerCase()===value.toLowerCase())) return fail('That project already exists.');
    update(prev=>({...prev,projects:[...prev.projects,value]}));
    if (chosen) change(chosen,{project:value});
    expand(value); close();
  };
  useEffect(()=>{
    const shortcut = e => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase()==='k' && !document.querySelector('dialog[open]')) {
        e.preventDefault(); searchChats();
      }
      if (e.key==='Escape' && !popup) setMobile(false);
    };
    window.addEventListener('keydown',shortcut);
    return ()=>window.removeEventListener('keydown',shortcut);
  },[popup,setMobile]);
  const chatRow = chat => <div key={chat.id} className="chat-row" data-current={active===chat.id}>
    <button title={chat.title} onClick={()=>choose(chat)}>
      {chat.view==='Prompt'?<Sparkles/>:<MessagesSquare/>}<span>{chat.title}</span>
    </button>
    <button aria-label={`Options for ${chat.title}`} onClick={e=>setPopup({title:'Chat options',chat,anchor:e.currentTarget.getBoundingClientRect()})}><Ellipsis/></button>
  </div>;
  const results = popup?.title==='Archived chats' ? chats.filter(c=>c.archived) :
    visible.filter(c=>[c.title,c.project,c.topic].join(' ').toLowerCase().includes(query.trim().toLowerCase()));
  return <>
    {mobile && <button className="library-shade" aria-label="Dismiss navigation" onClick={()=>setMobile(false)}/>}
    <aside className="library-rail" data-compact={compact} data-open={mobile} aria-label="Chat sidebar">
      <div className="library-top">{lights}
        <button className="desktop-toggle" title={compact?'Expand sidebar':'Collapse sidebar'}
          aria-expanded={!compact} onClick={()=>update(prev=>({...prev,compact:!prev.compact}))}>
          {compact?<PanelLeftOpen/>:<PanelLeftClose/>}
        </button>
        <button className="phone-toggle" aria-label="Close navigation" onClick={()=>setMobile(false)}><X/></button>
      </div>
      <div className="library-brand">{brand}<strong>Quorum</strong></div>
      <nav aria-label="Workspace">
        <button className="new-debate" title="New debate" onClick={()=>begin(false)}><SquarePen/><span>New debate</span></button>
        <button title="Search chats" onClick={searchChats}><Search/><span>Search chats</span><kbd>⌘ K</kbd></button>
        <button title="Prompt editor" onClick={()=>begin(true)}><Sparkles/><span>Prompt editor</span></button>
        {history && <button title="History" onClick={()=>{setMobile(false);history();}}><History/><span>History</span></button>}
        <button className="compact-projects" title="Projects" onClick={()=>update(prev=>({...prev,compact:false}))}><Folder/></button>
      </nav>
      <div className="library-scroll">
        <div className="library-heading">Projects<button title="New project" onClick={()=>form('New project')}><Plus/></button></div>
        {projects.map(project=>{
          const members = visible.filter(c=>c.project===project);
          return <div key={project}>
            <button className="project" aria-label={project} aria-expanded={group===project} onClick={()=>expand(group===project?'':project)}>
              <Folder/><span>{project}</span>{group===project?<ChevronDown/>:<ChevronRight/>}
            </button>
            {group===project && <div className="folder-chats">{members.length?members.map(chatRow):<small>Use a chat’s ••• menu to move it here.</small>}</div>}
          </div>;
        })}
        {visible.some(c=>c.pinned) && <><div className="library-heading">Pinned<Pin/></div>{visible.filter(c=>c.pinned).map(chatRow)}</>}
        <div className="library-heading">Recent</div>
        {visible.filter(c=>!c.pinned).map(chatRow)}
      </div>
      <div className="library-bottom">
        <button title="Archived chats" onClick={()=>setPopup({title:'Archived chats'})}><Archive/><span>Archived chats</span></button>
        <button title="Session settings" onClick={()=>{setMobile(false);settings();}}><Settings2/><span>{history?'Settings & integrations':'Session settings'}</span></button>
      </div>
    </aside>
    {popup && <LibraryDialog key={popup.title} {...popup} close={close}>
      {popup.anchor ? <>
        <button onClick={()=>change(chosen,{pinned:!chosen.pinned})}>{chosen.pinned?<PinOff/>:<Pin/>}{chosen.pinned?'Unpin':'Pin'} chat</button>
        <button onClick={()=>form('Rename chat',chosen)}><PenLine/>Rename</button>
        <button onClick={()=>setPopup({title:'Move to project',chat:chosen})}><FolderInput/>Move to project</button>
        <button onClick={()=>change(chosen,{archived:true})}><Archive/>Archive</button>
      </> : popup.title==='Move to project' ? <>
        {[...projects,''].map(project=><button key={project} onClick={()=>change(chosen,{project})}>
          <Folder/>{project||'No project'}{project===chosen.project && <Check/>}
        </button>)}
        <button onClick={()=>form('New project',chosen)}><FolderPlus/>New project</button>
      </> : ['New project','Rename chat'].includes(popup.title) ?
        <form onSubmit={save}>
          <input aria-label="Name" placeholder={popup.title==='New project'?'Project name':'Chat title'} maxLength={70} value={name} onChange={e=>{rename(e.target.value);fail('');}}/>
          {error && <p role="alert">{error}</p>}
          <button className="primary" disabled={!name.trim()}>{popup.title==='New project'?'Create project':'Save'}</button>
        </form> : <>
          {popup.title==='Search chats' && <input aria-label="Search chats" placeholder="Search by title, question or project" value={query} onChange={e=>search(e.target.value)}
            onKeyDown={e=>{if(e.key==='Enter' && results.length) choose(results[0]);}}/>}
          {!results.length && <small>{popup.title==='Search chats'?'No matching chats.':'No archived chats.'}</small>}
          {results.map(c=><div key={c.id} className="library-hit">
            <button onClick={()=>choose(c)}>{c.view==='Prompt'?<Sparkles/>:<MessagesSquare/>}<span>{c.title}<small>{c.project||'Personal'} · {c.view}</small></span></button>
            {c.archived && <button title={`Restore ${c.title}`} onClick={()=>change(c,{archived:false})}><ArchiveRestore/>Restore</button>}
          </div>)}
        </>}
    </LibraryDialog>}
  </>;
}
