const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const STUDY_PATH = path.join(__dirname, '../extension/study.js');

function makeClassList(el){ return {add(...xs){ const s=new Set((el.className||'').split(/\s+/).filter(Boolean)); xs.forEach(x=>{if(x)s.add(String(x));}); el.className=[...s].join(' '); },remove(...xs){ const s=new Set((el.className||'').split(/\s+/).filter(Boolean)); xs.forEach(x=>s.delete(String(x))); el.className=[...s].join(' '); },toggle(x,force){ const s=new Set((el.className||'').split(/\s+/).filter(Boolean)); const on=force===undefined?!s.has(x):!!force; if(on)s.add(x); else s.delete(x); el.className=[...s].join(' '); return on; },contains(x){ return (el.className||'').split(/\s+/).filter(Boolean).includes(String(x)); }}; }
function makeEl(tag='div', doc=null){ const listeners=new Map(); const attrs=new Map(); const style={}; style.getPropertyValue=(k)=>style[k]||''; style.setProperty=(k,v)=>{style[k]=v;}; style.removeProperty=(k)=>{delete style[k];}; const el={tagName:String(tag).toUpperCase(),ownerDocument:doc,children:[],parentNode:null,style,dataset:{},hidden:false,id:'',className:'',textContent:'',innerHTML:'',value:'',checked:false,type:'',title:'',isConnected:true,scrollTop:0,get previousElementSibling(){ if(!this.parentNode) return null; const i=this.parentNode.children.indexOf(this); return i>0?this.parentNode.children[i-1]:null;},get nextSibling(){ if(!this.parentNode) return null; const i=this.parentNode.children.indexOf(this); return i>=0?this.parentNode.children[i+1]||null:null;},get parentElement(){ return this.parentNode&&this.parentNode.tagName?this.parentNode:null;},get options(){ return this.children.filter(c=>c.tagName==='OPTION');},classList:null,
append(...nodes){for(const n of nodes)this.appendChild(n);},prepend(...nodes){for(const n of [...nodes].reverse()){ if(n==null) continue; if(typeof n==='string') n=makeText(n); if(n.parentNode) n.parentNode.removeChild(n); n.parentNode=this; n.isConnected=this.isConnected; this.children.unshift(n);} },
appendChild(n){ if(n==null) return n; if(typeof n==='string') n=makeText(n); if(n.parentNode) n.parentNode.removeChild(n); n.parentNode=this; n.isConnected=this.isConnected; this.children.push(n); return n; },
removeChild(n){ const i=this.children.indexOf(n); if(i>=0) this.children.splice(i,1); n.parentNode=null; return n; },
insertBefore(n, ref){ if(!ref) return this.appendChild(n); if(n.parentNode) n.parentNode.removeChild(n); const i=this.children.indexOf(ref); if(i<0) return this.appendChild(n); n.parentNode=this; n.isConnected=this.isConnected; this.children.splice(i,0,n); return n; },
remove(){ if(this.parentNode) this.parentNode.removeChild(this); this.isConnected=false; },
replaceChildren(...nodes){ [...this.children].forEach(c=>{c.parentNode=null;c.isConnected=false;}); this.children=[]; this.append(...nodes); },
setAttribute(k,v){ attrs.set(k,String(v)); if(k==='id') this.id=String(v); if(k==='class') this.className=String(v); },
getAttribute(k){ if(k==='id') return this.id||null; if(k==='class') return this.className||null; return attrs.has(k)?attrs.get(k):null; },
hasAttribute(k){ return this.getAttribute(k)!=null; }, removeAttribute(k){ attrs.delete(k); if(k==='id') this.id=''; },
toggleAttribute(k, force){ const on=force===undefined?!this.hasAttribute(k):!!force; if(on)this.setAttribute(k,''); else this.removeAttribute(k); return on; },
matches(sel){ return matches(this,sel); }, closest(sel){ let cur=this; while(cur){ if(cur.matches&&cur.matches(sel)) return cur; cur=cur.parentNode; } return null; },
contains(other){ let cur=other; while(cur){ if(cur===this) return true; cur=cur.parentNode; } return false; },
querySelector(sel){ return queryAll(this,sel)[0]||null; }, querySelectorAll(sel){ return queryAll(this,sel); },
getBoundingClientRect(){ return this._rect||{top:0,bottom:0,left:0,right:0,width:0,height:0}; }, getClientRects(){ return this._rect&&this._rect.width? [this._rect]:[]; },
focus(){}, blur(){},
addEventListener(type,fn){ if(!listeners.has(type)) listeners.set(type,[]); listeners.get(type).push(fn); },
removeEventListener(type,fn){ const a=listeners.get(type)||[]; const i=a.indexOf(fn); if(i>=0) a.splice(i,1); },
dispatchEvent(ev){ (listeners.get(ev?.type)||[]).slice().forEach(fn=>fn(ev)); const h=this['on'+ev?.type]; if(typeof h==='function') h.call(this, ev); return true; },
click(){ this.dispatchEvent({type:'click', preventDefault(){}, stopPropagation(){}, detail:1}); },
}; el.classList=makeClassList(el); return el; }
function makeText(text){ return {nodeType:3,textContent:String(text),parentNode:null,isConnected:true,remove(){ if(this.parentNode){ const i=this.parentNode.children.indexOf(this); if(i>=0) this.parentNode.children.splice(i,1); this.parentNode=null;} }}; }
function matches(el, sel){ if(!el||!el.tagName) return false; sel=sel.trim(); if(!sel) return false; if(sel.includes(',')) return sel.split(',').some(s=>matches(el,s.trim()));
  // handle simple descendant-composed single selector tokens like .a.b #id
  const m=sel.match(/^([a-z0-9_-]+)?((?:\.[a-z0-9_-]+)+)?(#[a-z0-9_-]+)?((?:\[[^\]]+\])+)?$/i);
  if(m&&(m[1]||m[2]||m[3]||m[4])){
    if(m[1]&&el.tagName.toLowerCase()!==m[1].toLowerCase()) return false;
    if(m[2]){ const cls=m[2].split('.').filter(Boolean); if(!cls.every(c=>(el.className||'').split(/\s+/).includes(c))) return false; }
    if(m[3]&&el.id!==m[3].slice(1)) return false;
    if(m[4]){ const attrs=[...m[4].matchAll(/\[([^=\]]+)(?:="([^"]*)")?\]/g)]; for(const a of attrs){ const v=el.getAttribute?.(a[1]); if(v==null) return false; if(a[2]!=null && v!==a[2]) return false; } }
    return true;
  }
  return false;
}
function queryAll(root, sel){ const out=[]; const seen=new Set(); for(const part of sel.split(',').map(s=>s.trim()).filter(Boolean)){ const tokens=part.split(/\s+/).filter(Boolean); walk(root, node=>{ if(!matches(node,tokens[tokens.length-1])) return; let ok=true; let cur=node.parentNode; for(let i=tokens.length-2;i>=0;i--){ let found=false; while(cur && cur!==root.parentNode){ if(matches(cur,tokens[i])){ found=true; cur=cur.parentNode; break; } cur=cur.parentNode; } if(!found){ ok=false; break; } } if(ok&&!seen.has(node)){ seen.add(node); out.push(node); } }); } return out; }
function walk(root,fn){ for(const c of (root.children||[])){ fn(c); walk(c,fn); } }
function makeShadow(host){ const root=makeEl('#shadow',host.ownerDocument); root.host=host; const byId=new Map(); root.getElementById=(id)=>byId.get(id)||null; root.querySelector=(sel)=>queryAll(root,sel)[0]||null; root.querySelectorAll=(sel)=>queryAll(root,sel); let _html=''; Object.defineProperty(root,'innerHTML',{get(){return _html;}, set(v){ _html=String(v); root.children.length=0; byId.clear(); const style=makeEl('style',host.ownerDocument); style.textContent=_html; root.appendChild(style); const ids=['launch','actions','steps','forward','again','back','ap','tools','all','vocab','favorites','gear','lib','x','settings','lang','target','translationMode','ruby','captionScale','captionScaleValue','captionLift','captionLiftValue','resetCaption','list','info','stage','row','words','original','line','save','ja']; for(const id of ids){ const tag=['lang','target','translationMode'].includes(id)?'select':['ruby','captionScale','captionLift'].includes(id)?'input':['launch','forward','again','back','ap','all','vocab','favorites','gear','lib','x','resetCaption','save'].includes(id)?'button':'div'; const e=makeEl(tag,host.ownerDocument); e.id=id; if(tag==='select'){ const addOpt=(val)=>{ const o=makeEl('option',host.ownerDocument); o.value=val; o.textContent=val; e.appendChild(o); }; if(id==='lang'){ ['en','zh-Hans','zh-Hant'].forEach(addOpt); e.value='en'; } if(id==='target'){ ['ja','en','zh-Hans','zh-Hant','ko','es','fr','de','off'].forEach(addOpt); e.value='ja'; } if(id==='translationMode'){ ['auto','cc','machine'].forEach(addOpt); e.value='auto'; } e.querySelector=(sel)=>{ const m=sel.match(/^\[value="([^"]+)"\]$/); return m? e.children.find(c=>c.value===m[1])||null : null; }; } if(id==='ruby'){ e.type='checkbox'; e.checked=true; } if(id==='captionScale'){ e.type='range'; e.value='100'; } if(id==='captionLift'){ e.type='range'; e.value='0'; } byId.set(id,e); root.appendChild(e);} const nav=makeEl('nav',host.ownerDocument); for(const id of ['all','vocab','favorites','gear','lib','x']) nav.appendChild(byId.get(id)); byId.get('tools').appendChild(nav); byId.get('tools').appendChild(byId.get('settings')); byId.get('tools').appendChild(byId.get('list')); byId.get('tools').appendChild(byId.get('info')); byId.get('steps').append(byId.get('forward'),byId.get('again'),byId.get('back')); byId.get('original').append(byId.get('line'),byId.get('save')); byId.get('words').append(byId.get('original'),byId.get('ja')); byId.get('row').appendChild(byId.get('words')); byId.get('stage').appendChild(byId.get('row')); }}); return root; }
function makeDoc(){ const byId=new Map(); const listeners=new Map(); const doc={body:makeEl('body'),documentElement:makeEl('html'),head:makeEl('head'),fullscreenElement:null,title:'Test',_byId:byId,children:[],getElementById(id){ return byId.get(id)||findById(doc,id); },createElement(tag){ const el=makeEl(tag,doc); if(tag==='div') el.attachShadow=()=>{ const sr=makeShadow(el); el.shadowRoot=sr; return sr; }; if(tag==='canvas'){ el.getContext=()=>({drawImage(){}}); el.toDataURL=()=>'data:image/jpeg;base64,AAA'; el.width=0; el.height=0; } return el; },createDocumentFragment(){ return makeEl('#frag',doc); },createTextNode(t){ return makeText(t); },querySelector(sel){ return queryAll(doc,sel)[0]||null; },querySelectorAll(sel){ return queryAll(doc,sel); },addEventListener(type,fn){ if(!listeners.has(type)) listeners.set(type,[]); listeners.get(type).push(fn); },removeEventListener(type,fn){ const a=listeners.get(type)||[]; const i=a.indexOf(fn); if(i>=0) a.splice(i,1); },dispatchEvent(ev){ (listeners.get(ev?.type)||[]).slice().forEach(fn=>fn(ev)); }}; doc.body.parentNode=doc; doc.head.parentNode=doc; doc.documentElement.parentNode=doc; doc.children=[doc.documentElement,doc.head,doc.body]; return doc; }
function findById(root,id){ for(const c of (root.children||[])){ if(c.id===id) return c; const f=findById(c,id); if(f) return f; } return null; }
function findAllByClass(root, cls, out=[]){ for(const c of (root.children||[])){ if((c.className||'').split(/\s+/).includes(cls)) out.push(c); findAllByClass(c,cls,out); } return out; }
async function waitFor(fn,{timeout=2500,interval=25}={}){ const start=Date.now(); while(Date.now()-start<timeout){ try{ const v=fn(); if(v) return v; }catch{} await new Promise(r=>setTimeout(r,interval)); } throw new Error('timeout'); }
async function flush(){ await new Promise(r=>setTimeout(r,80)); }

function setup({url, storageData={}}){
  delete globalThis.__rlStudyMounted; delete globalThis.__rlCue11; delete globalThis.RLStudySubtitles; delete globalThis.pinyinPro;
  const doc=makeDoc();
  globalThis.window={innerWidth:1280,innerHeight:900,devicePixelRatio:1,dispatchEvent(){},addEventListener(){},removeEventListener(){},getComputedStyle(el){return {display:el?.style?.display||'block',visibility:el?.style?.visibility||'visible',opacity:el?.style?.opacity===''?'1':(el?.style?.opacity||'1'),position:el?._computedPosition||el?.style?.position||'static'};},matchMedia(){return {matches:false};},open(){},scrollTo(x,y){ if(typeof x==='object'){ this.scrollY=x.top??this.scrollY; this.scrollX=x.left??this.scrollX; } else { this.scrollX=x; this.scrollY=y; } globalThis.__rlScrollToCalls=(globalThis.__rlScrollToCalls||0)+1; },scrollY:0,scrollX:0 };
  globalThis.document=doc; globalThis.location={href:url};
  globalThis.getComputedStyle=globalThis.window.getComputedStyle; globalThis.innerWidth=1280; globalThis.innerHeight=900; globalThis.HTMLElement=Object; globalThis.Node=Object;
  globalThis.ResizeObserver=class{observe(){}disconnect(){}}; globalThis.requestAnimationFrame=(fn)=>setTimeout(()=>{if(globalThis.document===doc)fn(Date.now())},0); globalThis.cancelAnimationFrame=(id)=>clearTimeout(id); globalThis.matchMedia=()=>({matches:false});
  globalThis.RLStudySubtitles = { pair:(orig,trans)=>orig.map((c,i)=>({start:c.start,end:c.end,text:c.text,ja:(trans&&trans[i]&&trans[i].text)||''})), retryTrack: async (fn)=>fn(), createLoader:(load,isActive)=>({loading:false,revision:0,async load(){ if(this.loading) return; const rev=++this.revision; this.loading=true; try{ await load(rev); } finally { if(this.revision===rev) this.loading=false; } }}) };
  globalThis.__rlCue11 = { start: async ()=>{}, reached:()=>false, autoPause:()=>false };
  const store={...storageData};
  const storageListeners=[];
  globalThis.browser={runtime:{onMessage:{addListener(fn){ globalThis.__rlMsgListener=fn; }}, sendMessage: async (msg)=>{ if(msg?.type==='study-start') return {enabled:true}; if(msg?.type==='study') return {cues:[]}; return {ok:true}; }}, storage:{local:{async get(key){ if(key===null||key===undefined) return {...store}; if(typeof key==='string') return {[key]:store[key]}; if(Array.isArray(key)){ const o={}; for(const k of key) if(k in store) o[k]=store[k]; return o;} if(typeof key==='object'){ const o={}; for(const k of Object.keys(key)) o[k]=(k in store)?store[k]:key[k]; return o;} return {...store}; }, async set(obj){ Object.assign(store,obj||{}); for(const fn of storageListeners) fn(Object.fromEntries(Object.entries(obj||{}).map(([k,v])=>[k,{newValue:v}])), 'local'); }}, onChanged:{addListener(fn){storageListeners.push(fn);}, removeListener(fn){const i=storageListeners.indexOf(fn); if(i>=0)storageListeners.splice(i,1);} }}};
  const intervals=[]; const _si=require('node:timers').setInterval, _ci=require('node:timers').clearInterval;
  globalThis.setInterval=(fn,ms)=>{ const id=_si(fn,ms); intervals.push(id); return id; };
  globalThis.clearInterval=(id)=>{ const i=intervals.indexOf(id); if(i>=0) intervals.splice(i,1); return _ci(id); };
  return {doc, store, intervals, setUrl(u){globalThis.location.href=u;}, cleanup(){ doc.getElementById("rl-study-overlay")?.remove(); intervals.splice(0).forEach(_ci); delete globalThis.__rlStudyMounted; delete globalThis.__rlCue11; delete globalThis.RLStudySubtitles; delete globalThis.pinyinPro; }};
}

function loadStudy(){
  for(const k of Object.keys(require.cache)) if(k.replace(/\\/g,'/').includes('extension/study.js')) delete require.cache[k];
  globalThis.__rlStudyMounted=false;
  return require(STUDY_PATH);
}
function getShadow(doc){ const host=doc.getElementById('rl-study-overlay') || findById(doc,'rl-study-overlay'); return host?.shadowRoot||null; }

function setupBilibili(storageData={}){
  const env = setup({url:'https://www.bilibili.com/ja/video/BV1Abc123xyZ?p=1', storageData});
  const doc = env.doc;
  // DOM structure
  const vdcon = makeEl('div',doc); vdcon.id='mirror-vdcon';
  const left = makeEl('div',doc); left.className='left-container';
  const playerWrap = makeEl('div',doc); playerWrap.id='playerWrap';
  const biliPlayer = makeEl('div',doc); biliPlayer.id='bilibili-player';
  const playerContainer = makeEl('div',doc); playerContainer.className='bpx-player-container';
  playerContainer._rect={top:168,left:71,right:830,bottom:641,width:759,height:473};
  playerContainer.getBoundingClientRect=()=>playerContainer._rect;
  const video = makeEl('video',doc);
  video._rect={top:168,left:71,right:830,bottom:595,width:759,height:427};
  video.getBoundingClientRect=()=>video._rect;
  video.currentTime=0; video.paused=false; video.readyState=4; video.play=async()=>{video.paused=false;}; video.pause=()=>{video.paused=true;};
  const controlWrap = makeEl('div',doc); controlWrap.className='bpx-player-control-wrap'; controlWrap._rect={top:595,left:71,right:830,bottom:641,width:759,height:46}; controlWrap.getBoundingClientRect=()=>controlWrap._rect; controlWrap.getClientRects=()=>[controlWrap._rect];
  const controlBottom = makeEl('div',doc); controlBottom.className='bpx-player-control-bottom'; controlBottom._rect=controlWrap._rect; controlBottom.getBoundingClientRect=()=>controlBottom._rect; controlBottom.getClientRects=()=>[controlBottom._rect];
  const volume = makeEl('div',doc); volume.className='bpx-player-ctrl-volume'; volume._rect={top:600,left:100,right:140,bottom:636,width:40,height:36}; volume.getBoundingClientRect=()=>volume._rect;
  controlBottom.appendChild(volume); controlWrap.appendChild(controlBottom);
  playerContainer.append(video, controlWrap);
  biliPlayer.appendChild(playerContainer); playerWrap.appendChild(biliPlayer); left.appendChild(playerWrap);

  const right = makeEl('div',doc); right.className='right-container';
  right._rect={top:64,left:860,right:1210,bottom:900,width:350,height:836};
  right.getBoundingClientRect=()=>right._rect;
  const inner = makeEl('div',doc); inner.className='right-container-inner scroll-sticky';
  inner._rect={top:64,left:860,right:1210,bottom:900,width:350,height:836};
  inner.getBoundingClientRect=()=>inner._rect;
  inner.style.position='sticky';
  inner.style.top='10px';
  const up = makeEl('div',doc); up.className='up-panel-container';
  up._rect={top:64,left:860,right:1210,bottom:168,width:350,height:104};
  up.getBoundingClientRect=()=>up._rect;
  const rec = makeEl('div',doc); rec.className='recommend-list';
  const rec1 = makeEl('div',doc); rec1.className='video-page-card-small'; rec1._rect={top:168,left:860,right:1210,bottom:260,width:350,height:92}; rec1.getBoundingClientRect=()=>rec1._rect;
  rec.appendChild(rec1);
  inner.append(up, rec);
  right.appendChild(inner);
  vdcon.append(left, right);
  doc.body.appendChild(vdcon);
  return { ...env, video, playerContainer, right, inner, up, rec, rec1 };
}

test('bilibili docks tools panel to right column aligned to player and reserves space after uploader', async (t) => {
  const env = setupBilibili();
  t.after(env.cleanup);
  loadStudy();
  await waitFor(()=>getShadow(env.doc));
  await flush(); await flush();

  const shadow=getShadow(env.doc);
  const tools=shadow.getElementById('tools');
  assert.equal(tools.hidden, false, 'tools open by default');

  // Wait for layout
  await waitFor(()=>{
    const s = tools.style;
    return s && s.width && Number.parseFloat(s.width) > 100;
  });

  const s = tools.style;
  // aligned to player top/bottom and right column width/left
  assert.equal(s.top, '168px');
  assert.equal(s.height, '473px');
  assert.equal(s.left, '860px');
  assert.equal(s.width, '350px');
  assert.equal(s.background, '#1e1f20');

  // caption stage centered over video only (not shifted to right column)
  const stage = shadow.getElementById('stage').style;
  const stageLeft = parseFloat(stage.left);
  const stageWidth = parseFloat(stage.width);
  // video center is 71 + 759/2 = 450.5
  assert.ok(Math.abs(stageLeft - 450.5) < 2, `stage left should center over video, got ${stageLeft}`);
  assert.ok(stageWidth < 760, `stage width should stay within video, got ${stageWidth}`);

  // spacer inserted after uploader inside right column inner
  assert.equal(env.up.nextSibling && env.up.nextSibling.isConnected, true, 'spacer after uploader');
  const spacer = env.up.nextSibling;
  assert.equal(spacer.style.height, '473px');
  assert.equal(spacer.style.display, 'block');
  // recommendations pushed below spacer
  assert.equal(spacer.nextSibling, env.rec);

  // sticky neutralized
  assert.equal(env.inner.style.position, 'static');
  assert.equal(env.inner.style.top, 'auto');
});

test('bilibili fold/off/navigation removes spacer and restores sticky styles', async (t) => {
  const env = setupBilibili();
  t.after(env.cleanup);
  loadStudy();
  await waitFor(()=>getShadow(env.doc));
  await waitFor(()=>{ const s=getShadow(env.doc).getElementById('tools').style; return s && s.width==='350px'; });
  const shadow=getShadow(env.doc);
  const spacer = env.up.nextSibling;
  assert.ok(spacer && spacer.isConnected);

  // fold via close button
  shadow.getElementById('x').click();
  await flush(); await flush();
  assert.equal(shadow.getElementById('tools').hidden, true);
  assert.equal(spacer.isConnected, false, 'spacer removed on fold');
  assert.equal(env.inner.style.position, 'sticky', 'sticky restored on fold');
  assert.equal(env.inner.style.top, '10px');

  // reopen
  shadow.getElementById('launch').click();
  await waitFor(()=>{ const s=getShadow(env.doc).getElementById('tools').style; return s && s.width==='350px'; });
  assert.equal(env.inner.style.position, 'static');
  const spacer2 = env.up.nextSibling;
  assert.ok(spacer2 && spacer2.isConnected);

  // RL off
  const btn = findAllByClass(env.doc,'rl-mono-native').find(n=>n.isConnected) || findAllByClass(shadow,'rl-mono-fallback').find(n=>n.isConnected);
  assert.ok(btn);
  btn.click();
  await flush(); await flush();
  assert.equal(spacer2.isConnected, false, 'spacer removed on RL off');
  assert.equal(env.inner.style.position, 'sticky', 'sticky restored on RL off');
});

test('bilibili navigation cleanup removes spacer and restores sticky', async (t) => {
  const env = setupBilibili();
  t.after(env.cleanup);
  loadStudy();
  await waitFor(()=>getShadow(env.doc));
  await waitFor(()=>{ const s=getShadow(env.doc).getElementById('tools').style; return s && s.width==='350px'; });
  const spacer = env.up.nextSibling;
  assert.ok(spacer && spacer.isConnected);

  env.setUrl('https://www.bilibili.com/ja/video/BV1zzzzzzzzz?p=1');
  await waitFor(()=>!getShadow(env.doc), {timeout:3000});
  await flush();
  assert.equal(spacer.isConnected, false);
  assert.equal(env.inner.style.position, 'sticky');
  assert.equal(env.inner.style.top, '10px');
});

test('bilibili primary study language defaults to zh-Hans and is independent of shared studyLang', async (t) => {
  const env = setupBilibili({studyLang:'en', studyTarget:'ja'});
  t.after(env.cleanup);
  const studyMessages=[];
  const realSend = globalThis.browser.runtime.sendMessage;
  globalThis.browser.runtime.sendMessage = async (msg) => {
    if (msg?.type === 'study') studyMessages.push(msg);
    return realSend(msg);
  };
  loadStudy();
  await waitFor(()=>getShadow(env.doc));
  await flush(); await flush();

  const shadow=getShadow(env.doc);
  const lang = shadow.getElementById('lang');
  assert.equal(lang.value, 'zh-Hans', 'bilibili defaults to zh-Hans even when shared studyLang is en');
  assert.equal(shadow.getElementById('target').value, 'ja', 'target preserved');

  // Trigger a fetch to confirm the language used and persisted key
  // Simulate clicking through to force load (expand is already on)
  // The autoStart may trigger; wait a bit
  await waitFor(()=>studyMessages.length>0 || env.store['studyLang:bilibili']!==undefined, {timeout:3000}).catch(()=>{});
  // If not auto-loaded, change setting to trigger
  if (!studyMessages.length) {
    shadow.getElementById('target').dispatchEvent({type:'change'});
    await waitFor(()=>studyMessages.length>0, {timeout:3000});
  }
  assert.equal(studyMessages[0].language, 'zh-Hans');
  assert.equal(env.store['studyLang:bilibili'], 'zh-Hans');
  assert.equal(env.store.studyLang, 'en', 'shared studyLang must remain unchanged');
});

test('bilibili language choice persists separately and can select English', async (t) => {
  const env = setupBilibili();
  t.after(env.cleanup);
  const studyMessages=[];
  const realSend = globalThis.browser.runtime.sendMessage;
  globalThis.browser.runtime.sendMessage = async (msg) => {
    if (msg?.type === 'study') studyMessages.push(msg);
    return realSend(msg);
  };
  loadStudy();
  await waitFor(()=>getShadow(env.doc));
  await flush();
  const shadow=getShadow(env.doc);
  const lang = shadow.getElementById('lang');
  assert.equal(lang.value, 'zh-Hans');

  // choose English explicitly
  lang.value = 'en';
  await lang.onchange();
  await waitFor(()=>studyMessages.at(-1)?.language==='en'||studyMessages.some(m=>m.language==='en'&&!m.from), {timeout:3000});
  assert.equal(studyMessages.filter(m=>!m.from).at(-1).language, 'en');
  assert.equal(env.store['studyLang:bilibili'], 'en');

  // Reload: should keep English for bilibili, not default back
  env.cleanup();
  const env2 = setupBilibili({ 'studyLang:bilibili': 'en', studyLang: 'zh-Hans' });
  t.after(env2.cleanup);
  loadStudy();
  await waitFor(()=>getShadow(env2.doc));
  await flush();
  assert.equal(getShadow(env2.doc).getElementById('lang').value, 'en');
});

test('partially visible bilibili rail is pushed down even with a split player', async t => {
  const env = setupBilibili();
  t.after(env.cleanup);
  globalThis.innerWidth=globalThis.window.innerWidth=900;
  loadStudy();
  await waitFor(()=>getShadow(env.doc)?.getElementById('tools')?.style.width);
  const pane=getShadow(env.doc).getElementById('tools').style;
  const width=parseFloat(env.playerContainer.style.getPropertyValue('--rl-width'));
  assert.ok(width>480);
  assert.equal(71+width+10,parseFloat(pane.left));
  assert.equal(parseFloat(pane.left)+parseFloat(pane.width),900);
  assert.equal(pane.height,'473px');
  assert.equal(env.up.nextSibling.style.height,'473px');
  assert.equal(env.up.nextSibling.style.marginBottom,'12px');
  assert.equal(env.up.nextSibling.nextSibling,env.rec);
});

test('bilibili native mini player suspends study overlay and restores on return', async t => {
  const env = setupBilibili();
  t.after(env.cleanup);
  globalThis.__rlScrollToCalls = 0;
  loadStudy();
  await waitFor(()=>getShadow(env.doc));
  await waitFor(()=>{ const s=getShadow(env.doc).getElementById('tools').style; return s && s.width==='350px'; });
  await flush();

  const shadow=getShadow(env.doc);
  const host = env.doc.getElementById('rl-study-overlay') || findById(env.doc,'rl-study-overlay');
  const tools = shadow.getElementById('tools');
  const spacer = env.up.nextSibling;
  assert.ok(spacer && spacer.isConnected, 'spacer present before mini mode');
  assert.equal(tools.hidden, false);
  assert.equal(host.style.display, 'block');
  assert.equal(env.inner.style.position, 'static');
  assert.equal(env.inner.style.top, 'auto');
  assert.equal(host.hasAttribute('data-rl-bili-caption'), false);
  host.setAttribute('data-rl-bili-caption', ''); // simulate active caption state

  // Enter Bilibili native mini-player mode (floating fixed container, small video rect).
  env.playerContainer._computedPosition = 'fixed';
  env.video._rect = {top:572,left:0,right:204,bottom:752,width:204,height:180};
  env.video.getBoundingClientRect = () => env.video._rect;
  // playerWrap is offscreen in real geometry; keep it around for realism.
  globalThis.window.scrollY = 700;
  globalThis.window.dispatchEvent(new Event('scroll'));
  await waitFor(()=>{
    const h = env.doc.getElementById('rl-study-overlay') || findById(env.doc,'rl-study-overlay');
    return h && h.style.display === 'none';
  }, {timeout:1500});

  assert.equal(host.style.display, 'none', 'overlay hidden in mini mode');
  assert.equal(spacer.isConnected, false, 'spacer released in mini mode');
  assert.equal(env.inner.style.position, 'sticky', 'sticky restored in mini mode');
  assert.equal(env.inner.style.top, '10px', 'sticky top restored in mini mode');
  assert.equal(host.hasAttribute('data-rl-bili-dock'), false, 'dock attribute removed');
  assert.equal(host.hasAttribute('data-rl-bili-caption'), false, 'native captions allowed in mini mode');
  assert.equal(tools.hidden, false, 'tools state preserved while suspended');
  // No spacer oscillation/reinsertion across subsequent ticks.
  const scrollCalls = globalThis.__rlScrollToCalls || 0;
  await flush(); await flush();
  assert.equal(spacer.isConnected, false, 'spacer stays released');
  assert.equal(env.inner.style.position, 'sticky');
  assert.equal(host.style.display, 'none');
  assert.ok((globalThis.__rlScrollToCalls||0) <= scrollCalls + 1, 'no repeated scroll jumps from spacer removal');

  // Return to normal player layout.
  env.playerContainer._computedPosition = '';
  env.video._rect = {top:168,left:71,right:830,bottom:595,width:759,height:427};
  env.video.getBoundingClientRect = () => env.video._rect;
  globalThis.window.dispatchEvent(new Event('resize'));
  await waitFor(()=>{
    const h = env.doc.getElementById('rl-study-overlay') || findById(env.doc,'rl-study-overlay');
    const s = shadow.getElementById('tools').style;
    return h && h.style.display === 'block' && s && s.width === '350px';
  }, {timeout:2000});
  await flush();

  assert.equal(host.style.display, 'block', 'overlay restored after mini mode');
  assert.equal(tools.hidden, false, 'tools still open');
  const spacer2 = env.up.nextSibling;
  assert.ok(spacer2 && spacer2.isConnected, 'spacer restored');
  assert.equal(spacer2.style.height, '473px');
  assert.equal(spacer2.nextSibling, env.rec);
  assert.equal(env.inner.style.position, 'static', 'sticky neutralized after restore');
  assert.equal(env.inner.style.top, 'auto');
  assert.equal(host.hasAttribute('data-rl-bili-dock'), true, 'dock restored');
  const s = tools.style;
  assert.equal(s.top, '168px');
  assert.equal(s.height, '473px');
  assert.equal(s.left, '860px');
  assert.equal(s.width, '350px');
});
