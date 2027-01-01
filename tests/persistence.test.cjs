const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const STUDY_PATH = path.join(__dirname, '../extension/study.js');

function makeClassList(el){
  return {
    add(...xs){ const s=new Set((el.className||'').split(/\s+/).filter(Boolean)); xs.forEach(x=>{if(x)s.add(String(x));}); el.className=[...s].join(' '); },
    remove(...xs){ const s=new Set((el.className||'').split(/\s+/).filter(Boolean)); xs.forEach(x=>s.delete(String(x))); el.className=[...s].join(' '); },
    toggle(x,force){ const s=new Set((el.className||'').split(/\s+/).filter(Boolean)); const on=force===undefined?!s.has(x):!!force; if(on)s.add(x); else s.delete(x); el.className=[...s].join(' '); return on; },
    contains(x){ return (el.className||'').split(/\s+/).filter(Boolean).includes(String(x)); }
  };
}
function makeText(text){ return {nodeType:3,textContent:String(text),parentNode:null,isConnected:true,remove(){ if(this.parentNode){ const i=this.parentNode.children.indexOf(this); if(i>=0) this.parentNode.children.splice(i,1); this.parentNode=null;} }}; }
function matches(el, sel){
  if(!el||!el.tagName) return false;
  sel=String(sel).trim();
  if(sel.includes(',')) return sel.split(',').some(s=>matches(el,s.trim()));
  if(!sel) return false;
  const m = sel.match(/^([a-z0-9_-]+)?(#[a-z0-9_-]+)?((?:\.[a-z0-9_-]+)*)((?:\[[^\]]+\])*)$/i);
  if(!m) return false;
  const [,tag,id,classes,attrs] = m;
  if(tag && el.tagName.toLowerCase()!==tag.toLowerCase()) return false;
  if(id && el.id !== id.slice(1)) return false;
  for(const c of classes.split('.').filter(Boolean)) if(!el.classList.contains(c)) return false;
  for(const a of [...(attrs||'').matchAll(/\[([^=\]]+)(?:="([^"]*)")?\]/g)]){
    const name=a[1]; const want=a[2];
    const got = name==='id'?el.id : name==='class'?el.className : el.getAttribute?.(name);
    if(want==null){ if(got==null||got==='') return false; }
    else if(String(got??'')!==want) return false;
  }
  return true;
}
function walk(root, fn){
  for(const c of (root.children||[])){ fn(c); walk(c,fn); }
}
function queryAll(root, sel){
  const out=[]; const seen=new Set();
  for(const part of String(sel).split(',').map(s=>s.trim()).filter(Boolean)){
    const tokens=part.split(/\s+/).filter(Boolean);
    walk(root, node=>{
      if(!matches(node,tokens[tokens.length-1])) return;
      let ok=true; let cur=node.parentNode;
      for(let i=tokens.length-2;i>=0;i--){
        let found=false; while(cur){ if(matches(cur,tokens[i])){found=true; cur=cur.parentNode; break;} cur=cur.parentNode; }
        if(!found){ok=false; break;}
      }
      if(ok && !seen.has(node)){ seen.add(node); out.push(node); }
    });
  }
  return out;
}
function makeEl(tag='div', doc=null){
  const listeners=new Map(); const attrs=new Map(); const style={};
  style.getPropertyValue=(k)=>style[k]||'';
  style.setProperty=(k,v)=>{style[k]=String(v);};
  style.removeProperty=(k)=>{delete style[k];};
  const el={tagName:String(tag).toUpperCase(),ownerDocument:doc,children:[],parentNode:null,style,dataset:{},hidden:false,id:'',className:'',textContent:'',innerHTML:'',value:'',checked:false,type:'',title:'',isConnected:true,scrollTop:0,scrollHeight:0,clientHeight:0,
    get previousElementSibling(){ if(!this.parentNode) return null; const i=this.parentNode.children.indexOf(this); return i>0?this.parentNode.children[i-1]:null; },
    get nextSibling(){ if(!this.parentNode) return null; const i=this.parentNode.children.indexOf(this); return i>=0?this.parentNode.children[i+1]||null:null; },
    get parentElement(){ return this.parentNode&&this.parentNode.tagName?this.parentNode:null; },
    get options(){ return this.children.filter(c=>c.tagName==='OPTION'); },
    classList:null,
    append(...nodes){for(const n of nodes)this.appendChild(n);},
    prepend(...nodes){for(const n of [...nodes].reverse()){ if(n==null) continue; let node=n; if(typeof node==='string') node=makeText(node); if(node.parentNode) node.parentNode.removeChild(node); node.parentNode=this; this.children.unshift(node);} },
    appendChild(n){ if(n==null) return n; let node=n; if(typeof node==='string') node=makeText(node); if(node.parentNode) node.parentNode.removeChild(node); node.parentNode=this; this.children.push(node); return node; },
    removeChild(n){ const i=this.children.indexOf(n); if(i>=0) this.children.splice(i,1); n.parentNode=null; return n; },
    insertBefore(n, ref){ if(!ref) return this.appendChild(n); let node=n; if(node.parentNode) node.parentNode.removeChild(node); const i=this.children.indexOf(ref); if(i<0) return this.appendChild(node); node.parentNode=this; this.children.splice(i,0,node); return node; },
    remove(){ if(this.parentNode) this.parentNode.removeChild(this); this.isConnected=false; },
    replaceChildren(...nodes){ [...this.children].forEach(c=>{c.parentNode=null;c.isConnected=false;}); this.children=[]; this.append(...nodes); },
    setAttribute(k,v){ attrs.set(k,String(v)); if(k==='id') this.id=String(v); if(k==='class') this.className=String(v); },
    getAttribute(k){ if(k==='id') return this.id||null; if(k==='class') return this.className||null; return attrs.has(k)?attrs.get(k):null; },
    hasAttribute(k){ return this.getAttribute(k)!=null; },
    removeAttribute(k){ attrs.delete(k); if(k==='id') this.id=''; },
    toggleAttribute(k, force){ const on=force===undefined?!this.hasAttribute(k):!!force; if(on)this.setAttribute(k,''); else this.removeAttribute(k); return on; },
    matches(sel){ return matches(this,sel); },
    closest(sel){ let cur=this; while(cur){ if(cur.matches&&cur.matches(sel)) return cur; cur=cur.parentNode; } return null; },
    contains(other){ let cur=other; while(cur){ if(cur===this) return true; cur=cur.parentNode; } return false; },
    querySelector(sel){ return queryAll(this,sel)[0]||null; },
    querySelectorAll(sel){ return queryAll(this,sel); },
    getBoundingClientRect(){ return this._rect||{top:0,bottom:0,left:0,right:0,width:0,height:0}; },
    getClientRects(){ return this._rect&&this._rect.width>=0?[this._rect]:[]; },
    focus(){}, blur(){},
    addEventListener(type,fn){ if(!listeners.has(type)) listeners.set(type,[]); listeners.get(type).push(fn); },
    removeEventListener(type,fn){ const a=listeners.get(type)||[]; const i=a.indexOf(fn); if(i>=0) a.splice(i,1); },
    dispatchEvent(ev){ ev.target=ev.target||this; (listeners.get(ev?.type)||[]).slice().forEach(fn=>fn.call(this,ev)); return true; },
    click(){ this.dispatchEvent({type:'click', preventDefault(){}, stopPropagation(){}, detail:1, target:this}); },
  };
  el.classList=makeClassList(el);
  return el;
}
function makeShadow(host){
  const root=makeEl('#shadow',host.ownerDocument); root.host=host;
  const byId=new Map();
  root.getElementById=(id)=>byId.get(id)||findById(root,id);
  root.querySelector=(sel)=>queryAll(root,sel)[0]||null;
  root.querySelectorAll=(sel)=>queryAll(root,sel);
  let _html='';
  Object.defineProperty(root,'innerHTML',{get(){return _html;}, set(v){
    _html=String(v); root.children.length=0; byId.clear();
    const style=makeEl('style',host.ownerDocument); style.textContent=_html; root.appendChild(style);
    // seed known IDs used by study.js
    const ids=['launch','actions','steps','forward','again','back','ap','tools','all','vocab','favorites','gear','lib','x','settings','lang','target','translationMode','ruby','captionScale','captionScaleValue','captionLift','captionLiftValue','resetCaption','list','info','stage','row','words','original','line','save','ja'];
    for(const id of ids){
      const tag=['lang','target','translationMode'].includes(id)?'select':['ruby','captionScale','captionLift'].includes(id)?'input':['launch','forward','again','back','ap','all','vocab','favorites','gear','lib','x','resetCaption','save'].includes(id)?'button':'div';
      const e=makeEl(tag,host.ownerDocument); e.id=id;
      if(tag==='select'){
        const addOpt=(val)=>{ const o=makeEl('option',host.ownerDocument); o.value=val; o.textContent=val; e.appendChild(o); };
        if(id==='lang'){ ['en','zh-Hans','zh-Hant'].forEach(addOpt); e.value='en'; }
        if(id==='target'){ ['ja','en','zh-Hans','zh-Hant','ko','es','fr','de','off'].forEach(addOpt); e.value='ja'; }
        if(id==='translationMode'){ ['auto','cc','machine'].forEach(addOpt); e.value='auto'; }
        e.querySelector=(sel)=>{ const m=sel.match(/^\[value="([^"]+)"\]$/); return m? e.children.find(c=>c.value===m[1])||null : null; };
      }
      if(id==='ruby'){ e.type='checkbox'; e.checked=true; }
      if(id==='captionScale'){ e.type='range'; e.value='100'; }
      if(id==='captionLift'){ e.type='range'; e.value='0'; }
      byId.set(id,e); root.appendChild(e);
    }
    // wire expected structure lightly
    const nav=makeEl('nav',host.ownerDocument);
    for(const id of ['all','vocab','favorites','gear','lib','x']) nav.appendChild(byId.get(id));
    byId.get('tools').appendChild(nav);
    byId.get('tools').append(byId.get('settings'),byId.get('list'),byId.get('info'));
    byId.get('steps').append(byId.get('forward'),byId.get('again'),byId.get('back'));
    byId.get('original').append(byId.get('line'),byId.get('save'));
    byId.get('words').append(byId.get('original'),byId.get('ja'));
    byId.get('row').appendChild(byId.get('words'));
    byId.get('stage').append(byId.get('ap'),byId.get('row'));
  }});
  return root;
}
function findById(root,id){ for(const c of (root.children||[])){ if(c.id===id) return c; const f=findById(c,id); if(f) return f; } return null; }
function findAllByClass(root, cls, out=[]){ for(const c of (root.children||[])){ if((c.className||'').split(/\s+/).includes(cls)) out.push(c); findAllByClass(c,cls,out); } return out; }

async function waitFor(fn,{timeout=2500,interval=20}={}){ const start=Date.now(); while(Date.now()-start<timeout){ try{ const v=fn(); if(v) return v; }catch{} await new Promise(r=>setTimeout(r,interval)); } throw new Error('timeout waiting for condition'); }
async function flush(ms=80){ await new Promise(r=>setTimeout(r,ms)); }

function setup({url, youtube=false, netflix=false, storageData={}, studyStartEnabled=true, studyStartDelayMs=0}){
  for(const k of Object.keys(require.cache)) if(k.replace(/\\/g,'/').endsWith('/extension/study.js')) delete require.cache[k];
  delete globalThis.__rlStudyMounted; delete globalThis.__rlCue11; delete globalThis.RLStudySubtitles; delete globalThis.pinyinPro; delete globalThis.__rlEntities;
  const doc={_listeners:new Map(),body:makeEl('body'),documentElement:makeEl('html'),head:makeEl('head'),fullscreenElement:null,title:'Test',
    getElementById(id){ return findById(doc,id); },
    createElement(tag){ const el=makeEl(tag,doc); if(tag==='div') el.attachShadow=()=>{ const sr=makeShadow(el); el.shadowRoot=sr; return sr; }; if(tag==='canvas'){ el.getContext=()=>({drawImage(){}}); el.toDataURL=()=>'data:image/jpeg;base64,AAA'; el.width=0; el.height=0; } return el; },
    createDocumentFragment(){ return makeEl('#frag',doc); },
    createTextNode(t){ return makeText(t); },
    querySelector(sel){ return queryAll(doc,sel)[0]||null; },
    querySelectorAll(sel){ return queryAll(doc,sel); },
    addEventListener(type,fn){ if(!this._listeners.has(type)) this._listeners.set(type,[]); this._listeners.get(type).push(fn); },
    removeEventListener(type,fn){ const a=this._listeners.get(type)||[]; const i=a.indexOf(fn); if(i>=0) a.splice(i,1); },
    dispatchEvent(ev){ (this._listeners.get(ev?.type)||[]).slice().forEach(fn=>fn(ev)); },
  };
  doc.body.parentNode=doc; doc.head.parentNode=doc; doc.documentElement.parentNode=doc; doc.children=[doc.documentElement,doc.head,doc.body];
  globalThis.window={innerWidth:1280,innerHeight:720,devicePixelRatio:1,dispatchEvent(){},addEventListener(){},removeEventListener(){},getComputedStyle(){return {display:'block',visibility:'visible',opacity:'1'};},matchMedia(){return {matches:false,addEventListener(){},removeEventListener(){}};},open(){}};
  globalThis.document=doc; globalThis.location={href:url};
  globalThis.getComputedStyle=globalThis.window.getComputedStyle; globalThis.innerWidth=1280; globalThis.innerHeight=720; globalThis.HTMLElement=Object; globalThis.Node=Object;
  globalThis.ResizeObserver=class{observe(){}disconnect(){}}; globalThis.requestAnimationFrame=(fn)=>setTimeout(()=>{if(globalThis.document===doc)fn(Date.now())},0); globalThis.cancelAnimationFrame=(id)=>clearTimeout(id); globalThis.matchMedia=globalThis.window.matchMedia;
  globalThis.RLStudySubtitles = { pair:(orig,trans)=>orig.map((c,i)=>({start:c.start,end:c.end,text:c.text,ja:(trans&&trans[i]&&trans[i].text)||''})), retryTrack: async (fn)=>fn(), createLoader:(load)=>{ let loading=false,rev=0; return {get loading(){return loading;}, get revision(){return rev;}, async load(){ if(loading) return; const r=++rev; loading=true; try{ await load(r); } finally { if(rev===r) loading=false; } } }; } };
  globalThis.__rlCue11 = { start: async ()=>{}, reached:()=>false, autoPause:()=>false };
  const store={...storageData};
  const storageListeners=[];
  globalThis.browser={runtime:{onMessage:{addListener(fn){ globalThis.__rlMsgListener=fn; }}, sendMessage: async (msg)=>{ if(msg?.type==='study-start'){ if(studyStartDelayMs) await new Promise(r=>setTimeout(r,studyStartDelayMs)); return {enabled:studyStartEnabled}; } if(msg?.type==='study') return {cues:[]}; return {ok:true}; }}, storage:{local:{async get(key){ if(key===null||key===undefined) return {...store}; if(typeof key==='string') return {[key]:store[key]}; if(Array.isArray(key)){ const o={}; for(const k of key) if(k in store) o[k]=store[k]; return o;} if(typeof key==='object'){ const o={}; for(const k of Object.keys(key)) o[k]=(k in store)?store[k]:key[k]; return o;} return {...store}; }, async set(obj){ Object.assign(store,obj||{}); for(const fn of storageListeners) fn(Object.fromEntries(Object.entries(obj||{}).map(([k,v])=>[k,{newValue:v}])), 'local'); }}, onChanged:{addListener(fn){storageListeners.push(fn);}, removeListener(fn){const i=storageListeners.indexOf(fn); if(i>=0)storageListeners.splice(i,1);} }}};
  const intervals=[]; const _si=require('node:timers').setInterval, _ci=require('node:timers').clearInterval;
  globalThis.setInterval=(fn,ms)=>{ const id=_si(fn,ms); intervals.push(id); return id; };
  globalThis.clearInterval=(id)=>{ const i=intervals.indexOf(id); if(i>=0) intervals.splice(i,1); return _ci(id); };

  const video=makeEl('video',doc); video._rect={top:100,left:100,right:1100,bottom:660,width:1000,height:560}; video.getBoundingClientRect=()=>video._rect; video.currentTime=0; video.paused=false; video.readyState=4; video.play=async()=>{video.paused=false;}; video.pause=()=>{video.paused=true;};
  doc.body.appendChild(video);
  let volumeArea=null, player=null, controlBar=null, mute=null;
  if(youtube){
    player=makeEl('div',doc); player.id='movie_player'; player.className='html5-video-player'; player._rect=video._rect; player.getBoundingClientRect=()=>player._rect;
    controlBar=makeEl('div',doc); controlBar.className='ytp-chrome-bottom'; controlBar._rect={top:610,left:100,right:1100,bottom:660,width:1000,height:50}; controlBar.getBoundingClientRect=()=>controlBar._rect; controlBar.getClientRects=()=>[controlBar._rect];
    const left=makeEl('div',doc); left.className='ytp-left-controls';
    volumeArea=makeEl('div',doc); volumeArea.className='ytp-volume-area'; volumeArea._rect={top:615,left:150,right:200,bottom:655,width:50,height:40}; volumeArea.getBoundingClientRect=()=>volumeArea._rect;
    mute=makeEl('button',doc); mute.className='ytp-mute-button'; mute._rect=volumeArea._rect; mute.getBoundingClientRect=()=>mute._rect;
    volumeArea.appendChild(mute); left.appendChild(volumeArea); controlBar.appendChild(left); player.appendChild(controlBar); player.appendChild(video); doc.body.appendChild(player);
  }
  if(netflix){
    player=makeEl('div',doc); player.className='watch-video'; player._rect=video._rect; player.getBoundingClientRect=()=>player._rect;
    controlBar=makeEl('div',doc); controlBar.setAttribute('data-uia','controls-standard'); controlBar._rect={top:610,left:100,right:1100,bottom:660,width:1000,height:50}; controlBar.getBoundingClientRect=()=>controlBar._rect; controlBar.getClientRects=()=>[controlBar._rect];
    const wrap=makeEl('div',doc); const vol=makeEl('button',doc); vol.setAttribute('data-uia','control-volume'); vol._rect={top:615,left:150,right:190,bottom:655,width:40,height:40}; vol.getBoundingClientRect=()=>vol._rect;
    wrap.appendChild(vol); controlBar.appendChild(wrap); player.appendChild(controlBar); player.appendChild(video); doc.body.appendChild(player);
  }
  return {doc, store, volumeArea, controlBar, mute, player, video, intervals,
    setUrl(u){ globalThis.location.href=u; },
    cleanup(){ doc.getElementById("rl-study-overlay")?.remove(); intervals.splice(0).forEach(_ci); intervals.length=0; delete globalThis.__rlStudyMounted; delete globalThis.__rlCue11; delete globalThis.RLStudySubtitles; delete globalThis.pinyinPro; delete globalThis.__rlEntities; }
  };
}
function loadStudy(){
  for(const k of Object.keys(require.cache)) if(k.replace(/\\/g,'/').endsWith('/extension/study.js')) delete require.cache[k];
  return require(STUDY_PATH);
}
function getShadow(doc){ const host=findById(doc,'rl-study-overlay'); return host?.shadowRoot||null; }
function findAll(doc, cls){ return findAllByClass(doc, cls, []); }
function monoNative(doc){ return findAll(doc,'rl-mono-native').find(n=>n.isConnected && !n.closest?.('#rl-study-overlay')); }
function monoFallback(shadow){ return shadow?.getElementById?.('monoFallback') || null; }

test('default ON and explicit OFF/ON persisted per site (YouTube) across reload', async (t) => {
  const env = setup({url:'https://www.youtube.com/watch?v=abcdefghijk', youtube:true});
  t.after(env.cleanup);
  loadStudy();
  await waitFor(()=>getShadow(env.doc));
  const shadow=getShadow(env.doc);

  // Default ON: tools visible
  await waitFor(()=>!shadow.getElementById('tools').hidden);
  assert.equal(shadow.getElementById('tools').hidden, false, 'default ON shows tools');

  // mono button exists in native location (next to volume)
  await waitFor(()=>monoNative(env.doc));
  const btn = monoNative(env.doc);
  assert.ok(btn, 'native mono button exists');
  assert.equal(btn.getAttribute('aria-pressed'), 'true');
  assert.equal(btn.querySelector('.rl-mono-mark')?.textContent, 'RL');
  assert.equal(btn.querySelector('.rl-mono-state')?.textContent, 'ON');
  // inserted after volume area
  assert.equal(env.volumeArea.nextSibling, btn, 'inserted immediately after volume area');

  // click OFF
  btn.click();
  await flush();
  assert.equal(shadow.getElementById('tools').hidden, true, 'OFF hides tools');
  assert.equal(env.store['studyRl:youtube'], false, 'explicit OFF persisted');
  assert.equal(monoNative(env.doc).getAttribute('aria-pressed'), 'false');

  // click ON
  monoNative(env.doc).click();
  await flush();
  assert.equal(shadow.getElementById('tools').hidden, false, 'ON shows tools');
  assert.equal(env.store['studyRl:youtube'], true, 'explicit ON persisted');
  assert.equal(monoNative(env.doc).getAttribute('aria-pressed'), 'true');

  // Reload: OFF persists
  env.cleanup();
  const env2 = setup({url:'https://www.youtube.com/watch?v=abcdefghijk', youtube:true, storageData:{'studyRl:youtube':false}});
  t.after(env2.cleanup);
  loadStudy();
  await waitFor(()=>getShadow(env2.doc));
  await flush(150);
  const shadow2 = getShadow(env2.doc);
  assert.equal(shadow2.getElementById('tools').hidden, true, 'OFF persists across reload');
  await waitFor(()=>monoNative(env2.doc));
  assert.equal(monoNative(env2.doc).getAttribute('aria-pressed'), 'false');

  // Reload: ON persists
  env2.cleanup();
  const env3 = setup({url:'https://www.youtube.com/watch?v=abcdefghijk', youtube:true, storageData:{'studyRl:youtube':true}});
  t.after(env3.cleanup);
  loadStudy();
  await waitFor(()=>getShadow(env3.doc));
  await waitFor(()=>!getShadow(env3.doc).getElementById('tools').hidden);
  assert.equal(getShadow(env3.doc).getElementById('tools').hidden, false, 'ON persists across reload');
  await waitFor(()=>monoNative(env3.doc));
  assert.equal(monoNative(env3.doc).getAttribute('aria-pressed'), 'true');
});

test('per-site RL state: Netflix OFF does not affect YouTube default ON', async (t) => {
  const env = setup({url:'https://www.youtube.com/watch?v=abcdefghijk', youtube:true, storageData:{'studyRl:netflix':false}});
  t.after(env.cleanup);
  loadStudy();
  await waitFor(()=>getShadow(env.doc));
  await waitFor(()=>!getShadow(env.doc).getElementById('tools').hidden);
  assert.equal(getShadow(env.doc).getElementById('tools').hidden, false, 'YouTube remains default ON');
  await waitFor(()=>monoNative(env.doc));
  assert.equal(monoNative(env.doc).getAttribute('aria-pressed'), 'true');
  assert.equal(env.store['studyRl:netflix'], false);

  // Netflix with OFF stored
  env.cleanup();
  const envN = setup({url:'https://www.netflix.com/watch/12345', netflix:true, storageData:{'studyRl:netflix':false,'studyRl:youtube':true}});
  t.after(envN.cleanup);
  loadStudy();
  await waitFor(()=>getShadow(envN.doc));
  await flush(150);
  assert.equal(getShadow(envN.doc).getElementById('tools').hidden, true, 'Netflix OFF persisted');
});

test('delayed autoStart is guarded against clicks (OFF click wins during video wait)', async (t) => {
  const env = setup({url:'https://www.youtube.com/watch?v=abcdefghijk', youtube:true});
  t.after(env.cleanup);
  // make video not ready so autoStart waits after expanding
  env.video.readyState = 0;
  loadStudy();
  await waitFor(()=>getShadow(env.doc));
  // autoStart should expand (default ON) once study-start resolves
  await waitFor(()=>!getShadow(env.doc).getElementById('tools').hidden);
  await waitFor(()=>monoNative(env.doc));
  // Click OFF while autoStart is waiting for video readiness
  monoNative(env.doc).click();
  await flush(60);
  assert.equal(getShadow(env.doc).getElementById('tools').hidden, true, 'clicked OFF immediately');
  assert.equal(env.store['studyRl:youtube'], false, 'OFF persisted');

  // make video ready later; autoStart must not re-expand or load
  env.video.readyState = 4;
  await flush(450);
  assert.equal(getShadow(env.doc).getElementById('tools').hidden, true, 'delayed autoStart did not override OFF click');
  assert.equal(env.store['studyRl:youtube'], false);
});

test('delayed autoStart is guarded against click during study-start delay', async (t) => {
  const env = setup({url:'https://www.youtube.com/watch?v=abcdefghijk', youtube:true, studyStartDelayMs:200});
  t.after(env.cleanup);
  loadStudy();
  await waitFor(()=>getShadow(env.doc));
  await waitFor(()=>monoNative(env.doc) || monoFallback(getShadow(env.doc)));
  await flush(50);
  const shadow = getShadow(env.doc);
  const btn = monoNative(env.doc) || monoFallback(shadow);
  // Panel may still be collapsed while study-start is pending (default ON not applied yet).
  // User explicitly turns ON then OFF before study-start resolves.
  btn.click();
  await flush(30);
  const shadow2 = getShadow(env.doc);
  const onNow = !shadow2.getElementById('tools').hidden;
  // Normalize: ensure we end in OFF state with an explicit click.
  if (onNow) {
    (monoNative(env.doc) || monoFallback(shadow2)).click();
    await flush(30);
  } else {
    // was OFF, click ON then OFF
    (monoNative(env.doc) || monoFallback(shadow2)).click();
    await flush(30);
    (monoNative(env.doc) || monoFallback(getShadow(env.doc))).click();
    await flush(30);
  }
  assert.equal(getShadow(env.doc).getElementById('tools').hidden, true, 'user ended in OFF');
  assert.equal(env.store['studyRl:youtube'], false, 'explicit OFF persisted');
  // study-start resolves later; must not override
  await flush(350);
  assert.equal(getShadow(env.doc).getElementById('tools').hidden, true, 'autoStart did not override click');
  assert.equal(env.store['studyRl:youtube'], false);
});

test('YouTube: native button next to volume, fallback when absent, cleanup and no duplicates', async (t) => {
  const env = setup({url:'https://www.youtube.com/watch?v=abcdefghijk', youtube:true});
  t.after(env.cleanup);
  loadStudy();
  await waitFor(()=>getShadow(env.doc));
  const shadow = getShadow(env.doc);
  await waitFor(()=>monoNative(env.doc));

  // no duplicates
  const natives = () => findAll(env.doc,'rl-mono-native').filter(n=>n.isConnected);
  assert.equal(natives().length, 1, 'only one native button');

  // remove volume area => fallback appears
  env.volumeArea.remove();
  await waitFor(()=>monoFallback(shadow) && monoFallback(shadow).classList.contains('visible'));
  const fb = monoFallback(shadow);
  assert.ok(fb, 'fallback exists');
  assert.equal(fb.id, 'monoFallback');
  assert.equal(fb.classList.contains('visible'), true, 'fallback visible');
  // fallback is in shadow root
  assert.equal(fb.parentNode, shadow);
  // positioned (style set) above bottom chrome
  assert.ok(String(fb.style.bottom||'').endsWith('px'), 'fallback has bottom position');
  // no native duplicates remain
  assert.equal(natives().length, 0, 'native removed when volume missing');

  // restore volume => native returns, fallback removed
  // re-insert volume area into left controls
  const left = env.controlBar.querySelector('.ytp-left-controls');
  left.appendChild(env.volumeArea);
  await waitFor(()=>monoNative(env.doc));
  assert.equal(natives().length, 1, 'native restored');
  const fb2 = shadow.getElementById('monoFallback');
  assert.ok(!fb2 || !fb2.isConnected, 'fallback removed when native used');

  // trigger duplicate then sync should dedupe
  const extra = env.doc.createElement('button');
  extra.className='rl-mono-button rl-mono-native';
  env.volumeArea.parentNode.insertBefore(extra, env.volumeArea.nextSibling);
  assert.equal(natives().length, 2, 'sanity: duplicate added');
  await waitFor(()=>natives().length === 1);
  assert.equal(natives().length, 1, 'duplicates deduped');

  // Cleanup on leaving the player. Another watch URL would mount a new overlay.
  env.setUrl('https://www.youtube.com/feed/subscriptions');
  await waitFor(()=>!findById(env.doc,'rl-study-overlay'));
  assert.equal(findAll(env.doc,'rl-mono-native').filter(n=>n.isConnected).length, 0, 'native cleaned on nav');
  assert.equal(env.doc.getElementById('rl-mono-style'), null, 'style cleaned on nav');
});
