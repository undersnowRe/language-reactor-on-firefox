const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const STUDY_PATH = path.join(__dirname, '../extension/study.js');

function makeClassList(el){ return {add(...xs){ const s=new Set((el.className||'').split(/\s+/).filter(Boolean)); xs.forEach(x=>{if(x)s.add(String(x));}); el.className=[...s].join(' '); },remove(...xs){ const s=new Set((el.className||'').split(/\s+/).filter(Boolean)); xs.forEach(x=>s.delete(String(x))); el.className=[...s].join(' '); },toggle(x,force){ const s=new Set((el.className||'').split(/\s+/).filter(Boolean)); const on=force===undefined?!s.has(x):!!force; if(on)s.add(x); else s.delete(x); el.className=[...s].join(' '); return on; },contains(x){ return (el.className||'').split(/\s+/).filter(Boolean).includes(String(x)); }}; }
function makeEl(tag='div', doc=null){ const listeners=new Map(); const attrs=new Map(); const style={}; style.getPropertyValue=(k)=>style[k]||''; style.setProperty=(k,v)=>{style[k]=v;}; style.removeProperty=(k)=>{delete style[k];}; const el={tagName:String(tag).toUpperCase(),ownerDocument:doc,children:[],parentNode:null,style,dataset:{},hidden:false,id:'',className:'',textContent:'',innerHTML:'',value:'',checked:false,type:'',title:'',isConnected:true,scrollTop:0,get previousElementSibling(){ if(!this.parentNode) return null; const i=this.parentNode.children.indexOf(this); return i>0?this.parentNode.children[i-1]:null;},get nextSibling(){ if(!this.parentNode) return null; const i=this.parentNode.children.indexOf(this); return i>=0?this.parentNode.children[i+1]||null:null;},get parentElement(){ return this.parentNode&&this.parentNode.tagName?this.parentNode:null;},get options(){ return this.children.filter(c=>c.tagName==='OPTION');},classList:null,
append(...nodes){for(const n of nodes)this.appendChild(n);},prepend(...nodes){for(const n of [...nodes].reverse()){ if(n==null) continue; if(typeof n==='string') n=makeText(n); if(n.parentNode) n.parentNode.removeChild(n); n.parentNode=this; this.children.unshift(n);} },
appendChild(n){ if(n==null) return n; if(typeof n==='string') n=makeText(n); if(n.parentNode) n.parentNode.removeChild(n); n.parentNode=this; this.children.push(n); return n; },
removeChild(n){ const i=this.children.indexOf(n); if(i>=0) this.children.splice(i,1); n.parentNode=null; return n; },
insertBefore(n, ref){ if(!ref) return this.appendChild(n); if(n.parentNode) n.parentNode.removeChild(n); const i=this.children.indexOf(ref); if(i<0) return this.appendChild(n); n.parentNode=this; this.children.splice(i,0,n); return n; },
remove(){ if(this.parentNode) this.parentNode.removeChild(this); this.isConnected=false; },
replaceChildren(...nodes){ [...this.children].forEach(c=>{c.parentNode=null;c.isConnected=false;}); this.children=[]; this.append(...nodes); },
setAttribute(k,v){ attrs.set(k,String(v)); if(k==='id') this.id=String(v); if(k==='class') this.className=String(v); },
getAttribute(k){ if(k==='id') return this.id||null; if(k==='class') return this.className||null; return attrs.has(k)?attrs.get(k):null; },
hasAttribute(k){ return this.getAttribute(k)!=null; }, removeAttribute(k){ attrs.delete(k); if(k==='id') this.id=''; },
toggleAttribute(k, force){ const on=force===undefined?!this.hasAttribute(k):!!force; if(on)this.setAttribute(k,''); else this.removeAttribute(k); return on; },
matches(sel){ return matches(this,sel); }, closest(sel){ let cur=this; while(cur){ if(cur.matches&&cur.matches(sel)) return cur; cur=cur.parentNode; } return null; },
contains(other){ let cur=other; while(cur){ if(cur===this) return true; cur=cur.parentNode; } return false; },
querySelector(sel){ return queryAll(this,sel)[0]||null; }, querySelectorAll(sel){ return queryAll(this,sel); },
getBoundingClientRect(){ return this._rect||{top:0,bottom:0,left:0,right:0,width:0,height:0}; }, getClientRects(){ return this._rect?[this._rect]:[]; },
focus(){}, blur(){},
addEventListener(type,fn){ if(!listeners.has(type)) listeners.set(type,[]); listeners.get(type).push(fn); },
removeEventListener(type,fn){ const a=listeners.get(type)||[]; const i=a.indexOf(fn); if(i>=0) a.splice(i,1); },
dispatchEvent(ev){ (listeners.get(ev?.type)||[]).slice().forEach(fn=>fn(ev)); return true; },
click(){ this.dispatchEvent({type:'click', preventDefault(){}, stopPropagation(){}, detail:1}); },
}; el.classList=makeClassList(el); return el; }
function makeText(text){ return {nodeType:3,textContent:String(text),parentNode:null,isConnected:true,remove(){ if(this.parentNode){ const i=this.parentNode.children.indexOf(this); if(i>=0) this.parentNode.children.splice(i,1); this.parentNode=null;} }}; }
function matches(el, sel){ if(!el||!el.tagName) return false; sel=sel.trim(); if(sel.includes(',')) return sel.split(',').some(s=>matches(el,s.trim())); if(sel.startsWith('#')) return el.id===sel.slice(1); const attr=sel.match(/^\[([^=\]^]+)(\^=|=)"?([^"\]]+)"?\]$/); if(attr){ const v=el.getAttribute?.(attr[1]); if(v==null) return false; return attr[2]==='^='?v.startsWith(attr[3]):v===attr[3]; } if(sel.startsWith('.')) return (el.className||'').split(/\s+/).includes(sel.slice(1)); const m=sel.match(/^([a-z0-9-]+)?((?:\.[a-z0-9_-]+)+)?((?:\[[^\]]+\])+)?$/i); if(m&&(m[1]||m[2]||m[3])){ if(m[1]&&el.tagName.toLowerCase()!==m[1].toLowerCase()) return false; if(m[2]){ const cls=m[2].split('.').filter(Boolean); if(!cls.every(c=>(el.className||'').split(/\s+/).includes(c))) return false; } if(m[3]){ const attrs=[...m[3].matchAll(/\[([^=\]^]+)(\^=|=)"?([^"\]]+)"?\]/g)]; for(const a of attrs){ const v=el.getAttribute?.(a[1]); if(v==null) return false; if(a[2]==='^='?!v.startsWith(a[3]):v!==a[3]) return false; } } return true; } return false; }
function queryAll(root, sel){ const out=[]; const seen=new Set(); for(const part of sel.split(',').map(s=>s.trim()).filter(Boolean)){ const tokens=part.split(/\s+/).filter(Boolean); walk(root, node=>{ if(!matches(node,tokens[tokens.length-1])) return; let ok=true; let cur=node.parentNode; for(let i=tokens.length-2;i>=0;i--){ let found=false; while(cur){ if(matches(cur,tokens[i])){ found=true; cur=cur.parentNode; break; } cur=cur.parentNode; } if(!found){ ok=false; break; } } if(ok&&!seen.has(node)){ seen.add(node); out.push(node); } }); } return out; }
function walk(root,fn){ for(const c of (root.children||[])){ fn(c); walk(c,fn); } }
function makeShadow(host){ const root=makeEl('#shadow',host.ownerDocument); root.host=host; const byId=new Map(); root.getElementById=(id)=>byId.get(id)||null; root.querySelector=(sel)=>queryAll(root,sel)[0]||null; root.querySelectorAll=(sel)=>queryAll(root,sel); let _html=''; Object.defineProperty(root,'innerHTML',{get(){return _html;}, set(v){ _html=String(v); root.children.length=0; byId.clear(); const style=makeEl('style',host.ownerDocument); style.textContent=_html; root.appendChild(style); const ids=['launch','actions','steps','forward','again','back','ap','tools','all','vocab','favorites','gear','lib','x','settings','lang','target','translationMode','ruby','captionScale','captionScaleValue','captionLift','captionLiftValue','resetCaption','list','info','stage','row','words','original','line','save','ja']; for(const id of ids){ const tag=['lang','target','translationMode'].includes(id)?'select':['ruby','captionScale','captionLift'].includes(id)?'input':['launch','forward','again','back','ap','all','vocab','favorites','gear','lib','x','resetCaption','save'].includes(id)?'button':'div'; const e=makeEl(tag,host.ownerDocument); e.id=id; if(tag==='select'){ const addOpt=(val)=>{ const o=makeEl('option',host.ownerDocument); o.value=val; o.textContent=val; e.appendChild(o); }; if(id==='lang'){ ['en','zh-Hans','zh-Hant'].forEach(addOpt); e.value='en'; } if(id==='target'){ ['ja','en','zh-Hans','zh-Hant','ko','es','fr','de','off'].forEach(addOpt); e.value='ja'; } if(id==='translationMode'){ ['auto','cc','machine'].forEach(addOpt); e.value='auto'; } e.querySelector=(sel)=>{ const m=sel.match(/^\[value="([^"]+)"\]$/); return m? e.children.find(c=>c.value===m[1])||null : null; }; } if(id==='ruby'){ e.type='checkbox'; e.checked=true; } if(id==='captionScale'){ e.type='range'; e.value='100'; } if(id==='captionLift'){ e.type='range'; e.value='0'; } byId.set(id,e); root.appendChild(e);} const nav=makeEl('nav',host.ownerDocument); for(const id of ['all','vocab','favorites','gear','lib','x']) nav.appendChild(byId.get(id)); byId.get('tools').appendChild(nav); byId.get('steps').append(byId.get('forward'),byId.get('again'),byId.get('back')); byId.get('original').append(byId.get('line'),byId.get('save')); byId.get('words').append(byId.get('original'),byId.get('ja')); byId.get('row').appendChild(byId.get('words')); byId.get('stage').appendChild(byId.get('row')); }}); return root; }
function makeDoc(){ const byId=new Map(); const listeners=new Map(); const doc={body:makeEl('body'),documentElement:makeEl('html'),head:makeEl('head'),fullscreenElement:null,title:'Test',_byId:byId,children:[],getElementById(id){ return byId.get(id)||findById(doc,id); },createElement(tag){ const el=makeEl(tag,doc); if(tag==='div') el.attachShadow=()=>{ const sr=makeShadow(el); el.shadowRoot=sr; return sr; }; if(tag==='canvas'){ el.getContext=()=>({drawImage(){}}); el.toDataURL=()=>'data:image/jpeg;base64,AAA'; el.width=0; el.height=0; } return el; },createDocumentFragment(){ return makeEl('#frag',doc); },createTextNode(t){ return makeText(t); },querySelector(sel){ return queryAll(doc,sel)[0]||null; },querySelectorAll(sel){ return queryAll(doc,sel); },addEventListener(type,fn){ if(!listeners.has(type)) listeners.set(type,[]); listeners.get(type).push(fn); },removeEventListener(type,fn){ const a=listeners.get(type)||[]; const i=a.indexOf(fn); if(i>=0) a.splice(i,1); },dispatchEvent(ev){ (listeners.get(ev?.type)||[]).slice().forEach(fn=>fn(ev)); }}; doc.body.parentNode=doc; doc.head.parentNode=doc; doc.documentElement.parentNode=doc; doc.children=[doc.documentElement,doc.head,doc.body]; return doc; }
function findById(root,id){ for(const c of (root.children||[])){ if(c.id===id) return c; const f=findById(c,id); if(f) return f; } return null; }
function findAllByClass(root, cls, out=[]){ for(const c of (root.children||[])){ if((c.className||'').split(/\s+/).includes(cls)) out.push(c); findAllByClass(c,cls,out); } return out; }
async function waitFor(fn,{timeout=2500,interval=25}={}){ const start=Date.now(); while(Date.now()-start<timeout){ try{ const v=fn(); if(v) return v; }catch{} await new Promise(r=>setTimeout(r,interval)); } throw new Error('timeout'); }
async function flush(){ await new Promise(r=>setTimeout(r,60)); }

function setup({url, youtube=false, netflix=false, storageData={}}){
  delete globalThis.__rlStudyMounted; delete globalThis.__rlCue11; delete globalThis.RLStudySubtitles; delete globalThis.pinyinPro;
  const doc=makeDoc();
  globalThis.window={innerWidth:1280,innerHeight:720,devicePixelRatio:1,dispatchEvent(){},addEventListener(){},removeEventListener(){},getComputedStyle(){return {display:'block',visibility:'visible',opacity:'1'};},matchMedia(){return {matches:false};},open(){} };
  globalThis.document=doc; globalThis.location={href:url};
  globalThis.getComputedStyle=globalThis.window.getComputedStyle; globalThis.innerWidth=1280; globalThis.innerHeight=720; globalThis.HTMLElement=Object; globalThis.Node=Object;
  globalThis.ResizeObserver=class{observe(){}disconnect(){}}; globalThis.requestAnimationFrame=(fn)=>setTimeout(()=>{if(globalThis.document===doc)fn(Date.now())},0); globalThis.cancelAnimationFrame=(id)=>clearTimeout(id); globalThis.matchMedia=()=>({matches:false});
  globalThis.RLStudySubtitles = { pair:(orig,trans)=>orig.map((c,i)=>({start:c.start,end:c.end,text:c.text,ja:(trans&&trans[i]&&trans[i].text)||''})), retryTrack: async (fn)=>fn(), createLoader:(load,isActive)=>({loading:false,revision:0,async load(){ if(this.loading) return; const rev=++this.revision; this.loading=true; try{ await load(rev); } finally { if(this.revision===rev) this.loading=false; } }}) };
  globalThis.__rlCue11 = { start: async ()=>{}, reached:()=>false, autoPause:()=>false };
  const store={...storageData};
  const storageListeners=[];
  globalThis.browser={runtime:{onMessage:{addListener(fn){ globalThis.__rlMsgListener=fn; }}, sendMessage: async (msg)=>{ if(msg?.type==='study-start') return {enabled:true}; if(msg?.type==='study') return {cues:[]}; return {ok:true}; }}, storage:{local:{async get(key){ if(key===null||key===undefined) return {...store}; if(typeof key==='string') return {[key]:store[key]}; if(Array.isArray(key)){ const o={}; for(const k of key) if(k in store) o[k]=store[k]; return o;} if(typeof key==='object'){ const o={}; for(const k of Object.keys(key)) o[k]=(k in store)?store[k]:key[k]; return o;} return {...store}; }, async set(obj){ Object.assign(store,obj||{}); for(const fn of storageListeners) fn(Object.fromEntries(Object.entries(obj||{}).map(([k,v])=>[k,{newValue:v}])), 'local'); }}, onChanged:{addListener(fn){storageListeners.push(fn);}, removeListener(fn){const i=storageListeners.indexOf(fn); if(i>=0)storageListeners.splice(i,1);} }}};
  const intervals=[]; const _si=require('node:timers').setInterval, _ci=require('node:timers').clearInterval;
  globalThis.setInterval=(fn,ms)=>{ const id=_si(fn,ms); intervals.push(id); return id; };
  globalThis.clearInterval=(id)=>{ const i=intervals.indexOf(id); if(i>=0) intervals.splice(i,1); return _ci(id); };

  const video=makeEl('video',doc); video._rect={top:100,left:100,right:1100,bottom:660,width:1000,height:560}; video.getBoundingClientRect=()=>video._rect; video.currentTime=0; video.paused=false; video.readyState=4; video.play=async()=>{video.paused=false;}; video.pause=()=>{video.paused=true;};
  doc.body.appendChild(video);
  let volumeArea=null, player=null, controlBar=null;
  if(youtube){
    player=makeEl('div',doc); player.id='movie_player'; player.className='html5-video-player'; player._rect=video._rect; player.getBoundingClientRect=()=>player._rect;
    controlBar=makeEl('div',doc); controlBar.className='ytp-chrome-bottom'; controlBar._rect={top:610,left:100,right:1100,bottom:660,width:1000,height:50}; controlBar.getBoundingClientRect=()=>controlBar._rect; controlBar.getClientRects=()=>[controlBar._rect];
    const left=makeEl('div',doc); left.className='ytp-left-controls';
    volumeArea=makeEl('div',doc); volumeArea.className='ytp-volume-area'; volumeArea._rect={top:615,left:150,right:200,bottom:655,width:50,height:40}; volumeArea.getBoundingClientRect=()=>volumeArea._rect;
    const mute=makeEl('button',doc); mute.className='ytp-mute-button'; mute._rect=volumeArea._rect; mute.getBoundingClientRect=()=>mute._rect;
    volumeArea.appendChild(mute); left.appendChild(volumeArea); controlBar.appendChild(left); player.appendChild(controlBar); player.appendChild(video); doc.body.appendChild(player); doc._byId.set('movie_player', player);
  }
  if(netflix){
    player=makeEl('div',doc); player.className='watch-video'; player._rect=video._rect; player.getBoundingClientRect=()=>player._rect;
    controlBar=makeEl('div',doc); controlBar.setAttribute('data-uia','controls-standard'); controlBar._rect={top:610,left:100,right:1100,bottom:660,width:1000,height:50}; controlBar.getBoundingClientRect=()=>controlBar._rect; controlBar.getClientRects=()=>[controlBar._rect];
    const wrap=makeEl('div',doc); const vol=makeEl('button',doc); vol.setAttribute('data-uia','control-volume'); vol._rect={top:615,left:150,right:190,bottom:655,width:40,height:40}; vol.getBoundingClientRect=()=>vol._rect;
    wrap.appendChild(vol); controlBar.appendChild(wrap); player.appendChild(controlBar); player.appendChild(video); doc.body.appendChild(player);
  }
  return {doc, store, volumeArea, controlBar, intervals, setUrl(u){globalThis.location.href=u;}, cleanup(){ doc.getElementById("rl-study-overlay")?.remove(); intervals.splice(0).forEach(_ci); intervals.length=0; delete globalThis.__rlStudyMounted; delete globalThis.__rlCue11; delete globalThis.RLStudySubtitles; delete globalThis.pinyinPro; }};
}
function loadStudy(){
  for(const k of Object.keys(require.cache)) if(k.replace(/\\/g,'/').includes('extension/study.js')) delete require.cache[k];
  globalThis.__rlStudyMounted=false;
  return require(STUDY_PATH);
}
function getShadow(doc){ const host=findById(doc,'rl-study-overlay'); return host?.shadowRoot||null; }

test('RL defaults ON and persists explicit OFF/ON per site across reload (YouTube)', async (t) => {
  const env = setup({url:'https://www.youtube.com/watch?v=abcdefghijk', youtube:true});
  t.after(env.cleanup);
  loadStudy();
  await waitFor(()=>getShadow(env.doc));
  const shadow=getShadow(env.doc);
  const tools=shadow.getElementById('tools');
  assert.equal(tools.hidden, false, 'default ON');

  await waitFor(()=>findAllByClass(env.doc,'rl-mono-native').find(n=>n.isConnected));
  const btn=()=>findAllByClass(env.doc,'rl-mono-native').find(n=>n.isConnected);
  assert.equal(btn().getAttribute('aria-pressed'),'true');
  const state=btn().children.find(c=>(c.className||'').includes('rl-mono-state'));
  const mark=btn().children.find(c=>(c.className||'').includes('rl-mono-mark'));
  assert.equal(mark?.textContent,'RL');
  assert.equal(state?.textContent,'ON');

  btn().click(); await flush();
  assert.equal(tools.hidden, true);
  assert.equal(env.store['studyRl:youtube'], false);

  btn().click(); await flush();
  assert.equal(tools.hidden, false);
  assert.equal(env.store['studyRl:youtube'], true);

  // reload with stored OFF
  env.cleanup();
  const env2 = setup({url:'https://www.youtube.com/watch?v=abcdefghijk', youtube:true, storageData:{'studyRl:youtube':false}});
  t.after(env2.cleanup);
  loadStudy();
  await waitFor(()=>getShadow(env2.doc));
  await flush(); await new Promise(r=>setTimeout(r,120));
  assert.equal(getShadow(env2.doc).getElementById('tools').hidden, true, 'OFF persists across reload');
});

test('RL state is per-site and default ON for other site (Netflix OFF does not affect YouTube)', async (t) => {
  const env = setup({url:'https://www.youtube.com/watch?v=abcdefghijk', youtube:true, storageData:{'studyRl:netflix':false}});
  t.after(env.cleanup);
  loadStudy();
  await waitFor(()=>getShadow(env.doc));
  await flush(); await new Promise(r=>setTimeout(r,120));
  assert.equal(getShadow(env.doc).getElementById('tools').hidden, false, 'YouTube defaults ON');
});

test('delayed autoStart does not override explicit click OFF', async (t) => {
  const env = setup({url:'https://www.youtube.com/watch?v=abcdefghijk', youtube:true});
  t.after(env.cleanup);
  let release;
  const gate = new Promise(res=>{ release=res; });
  const realGet = globalThis.browser.storage.local.get.bind(globalThis.browser.storage.local);
  let delayedOnce=false;
  globalThis.browser.storage.local.get = async (key) => {
    if(!delayedOnce && key === null){ delayedOnce=true; await gate; }
    return realGet(key);
  };
  loadStudy();
  await waitFor(()=>getShadow(env.doc));
  await waitFor(()=>findAllByClass(env.doc,'rl-mono-native').find(n=>n.isConnected));
  const shadow=getShadow(env.doc);
  const btn=findAllByClass(env.doc,'rl-mono-native').find(n=>n.isConnected);
  assert.equal(delayedOnce,true);
  btn.click(); await flush();
  btn.click(); await flush();
  assert.equal(shadow.getElementById('tools').hidden, true);
  assert.equal(env.store['studyRl:youtube'], false);
  release();
  await flush(); await new Promise(r=>setTimeout(r,150));
  assert.equal(shadow.getElementById('tools').hidden, true, 'autoStart must not override click');
  assert.equal(env.store['studyRl:youtube'], false);
});

test('YouTube RL button is next to volume with fallback, no duplicates, and cleanup', async (t) => {
  const env = setup({url:'https://www.youtube.com/watch?v=abcdefghijk', youtube:true});
  t.after(env.cleanup);
  loadStudy();
  await waitFor(()=>getShadow(env.doc));
  await waitFor(()=>findAllByClass(env.doc,'rl-mono-native').find(n=>n.isConnected));
  const nativeBtns=()=>findAllByClass(env.doc,'rl-mono-native').filter(n=>n.isConnected);
  assert.equal(nativeBtns().length, 1);
  const btn=nativeBtns()[0];
  assert.equal(btn.previousElementSibling?.className, 'ytp-volume-area');
  const mark=btn.children.find(c=>(c.className||'').includes('rl-mono-mark'));
  const state=btn.children.find(c=>(c.className||'').includes('rl-mono-state'));
  assert.equal(mark?.textContent,'RL');
  assert.equal(state?.textContent,'ON');
  await new Promise(r=>setTimeout(r,250));
  assert.equal(nativeBtns().length, 1, 'no duplicates');

  // fallback when volume removed
  env.volumeArea.remove();
  await waitFor(()=>findAllByClass(getShadow(env.doc),'rl-mono-fallback').filter(n=>n.isConnected).length===1);
  assert.equal(nativeBtns().length, 0);
  const fb=findAllByClass(getShadow(env.doc),'rl-mono-fallback').find(n=>n.isConnected);
  assert.equal(fb.hidden, false);
  const fbMark=fb.children.find(c=>(c.className||'').includes('rl-mono-mark'));
  assert.equal(fbMark?.textContent,'RL');

  // cleanup on navigation (different key)
  env.setUrl('https://www.youtube.com/watch?v=zzzzzzzzzzz');
  await waitFor(()=>!getShadow(env.doc), {timeout:2500});
  await flush();
  assert.equal(findAllByClass(env.doc,'rl-mono-native').filter(n=>n.isConnected).length, 0);
  const style=env.doc.getElementById('rl-mono-style');
  assert.ok(!style || !style.isConnected);
});

test('Netflix RL button exists and persists OFF/ON', async (t) => {
  const env = setup({url:'https://www.netflix.com/watch/12345', netflix:true});
  t.after(env.cleanup);
  loadStudy();
  await waitFor(()=>getShadow(env.doc));
  await waitFor(()=>{
    return findAllByClass(env.doc,'rl-mono-native').find(n=>n.isConnected) || findAllByClass(getShadow(env.doc),'rl-mono-fallback').find(n=>n.isConnected);
  });
  const btn = findAllByClass(env.doc,'rl-mono-native').find(n=>n.isConnected) || findAllByClass(getShadow(env.doc),'rl-mono-fallback').find(n=>n.isConnected);
  assert.ok(btn);
  btn.click(); await flush();
  assert.equal(env.store['studyRl:netflix'], false);
  btn.click(); await flush();
  assert.equal(env.store['studyRl:netflix'], true);
});

test('autoStart waits for YouTube pre-roll ad and does not auto-load after ready timeout until ad ends (same video)', async (t) => {
  const env = setup({url:'https://www.youtube.com/watch?v=abcdefghijk', youtube:true});
  t.after(env.cleanup);

  const video = env.doc.querySelector('video');
  video.readyState = 0;
  const player = env.doc.getElementById('movie_player');
  player.className = (player.className || '') + ' ad-showing ad-interrupting';

  const calls = [];
  const realSend = globalThis.browser.runtime.sendMessage.bind(globalThis.browser.runtime);
  globalThis.browser.runtime.sendMessage = async (msg) => {
    calls.push(msg);
    if (msg?.type === 'study-start') return {enabled:true};
    if (msg?.type === 'study') return {cues:[{start:0,end:1,text:'hi'}]};
    return realSend(msg);
  };

  const realNow = Date.now;
  let now = 1000000;
  Date.now = () => now;
  t.after(() => { Date.now = realNow; });

  loadStudy();
  await waitFor(()=>getShadow(env.doc));
  await waitFor(()=>calls.some(m=>m?.type==='study-start'), {timeout:2000});
  await new Promise(r=>setTimeout(r, 120));
  assert.equal(calls.filter(m=>m?.type==='study').length, 0, 'no subtitle load during pre-roll ad');

  // Expire the 15s ready wait while ad is still showing.
  now += 16000;
  await new Promise(r=>setTimeout(r, 400));
  assert.equal(calls.filter(m=>m?.type==='study').length, 0, 'must not auto-load in ad after ready timeout');

  // Ad ends on same video -> auto-load may proceed.
  player.className = 'html5-video-player';
  video.readyState = 4;
  await waitFor(()=>calls.filter(m=>m?.type==='study').length > 0, {timeout:3000});
});
