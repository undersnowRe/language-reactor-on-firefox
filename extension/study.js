(()=>{
function decodeEntities(value) {
  const named = globalThis.__rlEntities;
  return String(value ?? '').replace(/&(#x[\da-f]+|#\d+|[a-z]+);/gi, (all, name) => {
    if (name[0] !== '#') return named[name] ?? all;
    const n = name[1].toLowerCase() === 'x' ? parseInt(name.slice(2), 16) : Number(name.slice(1));
    return Number.isInteger(n) && n > 0 && n <= 0x10ffff && (n < 0xd800 || n > 0xdfff) ? String.fromCodePoint(n) : all;
  });
}

function plainText(value, preserveMedia = false) {
  let text = String(value ?? '');
  if (preserveMedia) text = text.replace(/<(?:img|audio|video|object|source)\b[^>]*?\b(?:src|data)\s*=\s*(?:"([^"]+)"|'([^']+)'|([^\s>]+))[^>]*>/gi,
    (_, a, b, c) => ` ${a ?? b ?? c} `);
  return decodeEntities(text.replace(/<!--[^]*?-->|<(script|style)\b[^>]*>[^]*?<\/\1\s*>/gi, '').replace(/<[^>]*>/g, ''));
}

function parseTime(value) {
  if (typeof value === 'number') return Number.isFinite(value) && value >= 0 ? value : null;
  const s = String(value ?? '').trim().replace(',', '.');
  if (!s) return null;
  if (/^\d+(?:\.\d+)?$/.test(s)) return Number(s);
  if (/^(?:\d+:)?\d{1,2}:\d{2}(?:\.\d+)?$/.test(s)) {
    const parts = s.split(':').map(Number);
    if (parts.slice(1).some(p => p >= 60)) return null;
    return parts.reduce((n, p) => n * 60 + p, 0);
  }
  const match = /^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+(?:\.\d+)?)s)?$/i.exec(s);
  return match && match[0] ? Number(match[1] || 0)*3600 + Number(match[2] || 0)*60 + Number(match[3] || 0) : null;
}

function identifySource(value) {
  try {
    const u = new URL(decodeEntities(value));
    if (u.protocol !== 'https:' || u.username || u.password || u.port) return null;
    const host = u.hostname.toLowerCase();
    let kind, id, url, part;
    if (['youtube.com', 'www.youtube.com', 'm.youtube.com'].includes(host)) {
      kind = 'youtube';
      id = u.pathname === '/watch' ? u.searchParams.get('v') : /^\/(?:shorts|embed|live)\/([^/]+)/.exec(u.pathname)?.[1];
    } else if (host === 'youtu.be' || host === 'www.youtu.be') {
      kind = 'youtube'; id = u.pathname.slice(1).split('/')[0];
    } else if (host === 'netflix.com' || host === 'www.netflix.com') {
      kind = 'netflix'; id = /^\/watch\/(\d+)/.exec(u.pathname)?.[1];
    } else if (host === 'bilibili.com' || host === 'www.bilibili.com') {
      kind = 'bilibili';
      const m = /^\/(?:ja\/)?video\/(BV[0-9A-Za-z]+|av\d+)\/?$/i.exec(u.pathname);
      if (m) {
        id = /^av\d+$/i.test(m[1]) ? 'av' + m[1].slice(2) : 'BV' + m[1].slice(2);
        const raw = u.searchParams.get('p');
        part = raw == null || raw === '' ? 1 : (/^\d+$/.test(raw) ? Number(raw) : NaN);
        if (!Number.isSafeInteger(part) || part < 1) { id = null; part = undefined; }
      }
    }
    if (!id || (kind === 'youtube' && !/^[\w-]{11}$/.test(id))) return null;
    if (kind === 'youtube') url = `https://www.youtube.com/watch?v=${id}`;
    else if (kind === 'netflix') url = `https://www.netflix.com/watch/${id}`;
    else url = `https://www.bilibili.com/ja/video/${id}?p=${part}`;
    const key = kind === 'bilibili' ? `${kind}:${id}:p${part}` : `${kind}:${id}`;
    return {kind, id, key, url,
      ...(part == null ? {} : {part}),
      start:parseTime(u.searchParams.get('start') ?? u.searchParams.get('t') ?? new URLSearchParams(u.hash.slice(1)).get('t')),
      end:parseTime(u.searchParams.get('end'))};
  } catch { return null; }
}

function unpack(value) {
  let text = decodeEntities(value).replace(/\\\//g, '/');
  for (let i = 0; i < 2; i++) {
    try { const decoded = decodeURIComponent(text); if (decoded === text) break; text = decoded; } catch { break; }
  }
  return text;
}

function inferSource(fields, names = []) {
  const texts = fields.map(unpack);
  const all = texts.join('\n');
  let source = null, start = null, end = null, duration = null;
  for (const url of all.match(/https:\/\/[^\s<>"'\\)\]]+/g) ?? []) {
    const found = identifySource(url);
    if (found) { source = found; start = found.start; end = found.end; break; }
  }
  // Language Reactor's source-reference schema uses explicit millisecond units.
  const getMeta = (key) => {
    const m = new RegExp(`["']?${key}["']?\\s*[:=]\\s*["']?(\\d+(?:\\.\\d+)?)`, 'i').exec(all);
    return m ? Number(m[1]) : null;
  };
  for (let i = 0; i < fields.length; i++) {
    const name = (names[i] ?? '').toLowerCase().replace(/[\s_-]/g, '');
    const val = parseTime(plainText(fields[i]).trim());
    if (val == null) continue;
    if (/^(start|starttime|startseconds|startsec|begin|開始|開始時刻)$/.test(name)) start = val;
    if (/^(end|endtime|endseconds|endsec|stop|終了|終了時刻)$/.test(name)) end = val;
    if (/^(duration|durationseconds|長さ)$/.test(name)) duration = val;
    if (/^(startms|starttimems|開始ミリ秒)$/.test(name)) start = val/1000;
    if (/^(endms|endtimems|終了ミリ秒)$/.test(name)) end = val/1000;
  }
  const msStart = getMeta('startTime_ms'), msEnd = getMeta('endTime_ms');
  if (msStart != null) start = msStart / 1000;
  if (msEnd != null) end = msEnd / 1000;
  if (!source) {
    const kind = /["']source["']\s*:\s*["'](YOUTUBE|NETFLIX)["']/i.exec(all)?.[1]?.toLowerCase();
    const id = /["']diocoDocId["']\s*:\s*["']([^"']+)["']/.exec(all)?.[1];
    if (kind && id) source = identifySource(kind === 'youtube' ? `https://www.youtube.com/watch?v=${id}` : `https://www.netflix.com/watch/${id}`);
  }
  if (!source) {
    const itemIndex=names.findIndex(n=>/^item[ _-]?id$/i.test(n));
    const item=plainText(fields[itemIndex] ?? '').trim();
    const netflix=/^nf[_:/](\d+)$/.exec(item), youtube=/^yt[_:/]([\w-]{11})$/.exec(item);
    if(netflix) source=identifySource(`https://www.netflix.com/watch/${netflix[1]}`);
    if(youtube) source=identifySource(`https://www.youtube.com/watch?v=${youtube[1]}`);
  }
  if (start == null || end == null) {
    const range = /(\d{1,2}:\d{2}(?::\d{2})?(?:[.,]\d+)?)\s*(?:-->|–|—|～|~|-)\s*(\d{1,2}:\d{2}(?::\d{2})?(?:[.,]\d+)?)/.exec(all);
    if (range) { start ??= parseTime(range[1]); end ??= parseTime(range[2]); }
  }
  if (end == null && start != null && duration != null) end = start + duration;
  return {url: source?.url ?? '', start, end};
}

function noteMetadata(fields,names) {
  const value=(pattern)=>fields[names.findIndex(n=>pattern.test(n))] ?? '';
  const clean=s=>plainText(s.replace(/<rt\b[^>]*>[^]*?<\/rt>/gi,'')).trim();
  const sentence=clean(value(/^(Subtitle|Sentence|Phrase|Expression|Text)$/i));
  const index=value(/^Subtitle[ _-]?Index$/i).trim();
  return {sentence,language:clean(value(/^Language$/i)),subtitleIndex:/^\d+$/.test(index)?Number(index):null,
    sourceTitle:clean(value(/^Item[ _-]?Title$/i)),context:clean(value(/^Context$/i).replace(/<br\s*\/?>/gi,'\n'))};
}

function validateSegment(row) {
  const source = identifySource(row.url);
  const start = parseTime(row.start), end = parseTime(row.end);
  if (!source) throw new Error('YouTube、Netflix、bilibiliの動画URLを入力してください。');
  if (start == null || end == null) throw new Error('開始と終了を秒数または 01:23.500 形式で入力してください。');
  if (end <= start) throw new Error('終了は開始より後にしてください。');
  if (end - start > 120) throw new Error('1件の音声は120秒以内にしてください。');
  if (!Number.isInteger(Number(row.fieldIndex)) || Number(row.fieldIndex) < 0) throw new Error('置き換える音声フィールドを選んでください。');
  return {...source, start, end, fieldIndex:Number(row.fieldIndex)};
}
function captionClock(value,tickRate=10000000,frameRate=30) {
  const s=String(value ?? '').trim();
  const unit=/^(\d+(?:\.\d+)?)(h|m|s|ms|t|f)$/.exec(s);
  if(unit) return Number(unit[1])*({h:3600,m:60,s:1,ms:.001,t:1/tickRate,f:1/frameRate}[unit[2]]);
  const clock=/^(?:(\d+):)?(\d{2}):(\d{2})(?:[.,](\d+))?$/.exec(s);
  return clock ? Number(clock[1]||0)*3600+Number(clock[2])*60+Number(clock[3])+Number(`0.${clock[4]||0}`) : null;
}
function parseYtTranscriptTime(value) {
  const s = String(value ?? '').trim();
  const m = /^(?:(\d+):)?(\d{1,2}):(\d{2})$/.exec(s);
  if (!m) return null;
  const h = m[1] ? Number(m[1]) : 0;
  const min = Number(m[2]);
  const sec = Number(m[3]);
  if (min > 59 || sec > 59) return null;
  return h * 3600 + min * 60 + sec;
}
function ytTranscriptLanguageLabels(language) {
  const labels = {
    en: ['英語', 'English'],
    ja: ['日本語', 'Japanese'],
    'zh-Hans': ['中国語（簡体字）', 'Chinese (Simplified)', '简体中文'],
    'zh-Hant': ['中国語（繁体字）', 'Chinese (Traditional)', '繁體中文'],
    ko: ['한국어', 'Korean', '韓国語'],
    es: ['Español', 'Spanish', 'スペイン語'],
    fr: ['Français', 'French', 'フランス語'],
    de: ['Deutsch', 'German', 'ドイツ語']
  };
  return labels[language] || null;
}
function parseYtTranscriptRows(items, duration) {
  const rows = [];
  for (const item of (items || [])) {
    const start = parseYtTranscriptTime(item?.time);
    const text = String(item?.text ?? '').replace(/\s+/g, ' ').trim();
    if (start == null || !text) continue;
    rows.push({ start, text });
  }
  rows.sort((a, b) => a.start - b.start);
  for (let i=rows.length-1; i>0; i--) {
    if (rows[i-1].start===rows[i].start) {
      rows[i-1].text+=' '+rows[i].text;
      rows.splice(i,1);
    }
  }
  return rows.map((row, i) => {
    const next = rows[i + 1]?.start;
    const end = next != null && next > row.start ? next : (Number.isFinite(duration) && duration > row.start ? duration : row.start + 4);
    return { start: row.start, end, text: row.text };
  }).filter(c => c.end > c.start && c.text);
}


function parseCaptionDocument(text,format='') {
  const s=String(text).trim();
  if(s.startsWith('{')) {
    const json=JSON.parse(s);
    return (json.events ?? []).filter(e=>e.segs && Number(e.dDurationMs)>0).map(e=>({start:e.tStartMs/1000,end:(e.tStartMs+e.dDurationMs)/1000,text:e.segs.map(seg=>seg.utf8??'').join('')}));
  }
  if(s.startsWith('<')) {
    if(typeof DOMParser==='undefined')throw new Error('字幕XMLの解析にはブラウザが必要です。');
    const doc=new DOMParser().parseFromString(s,'application/xml');
    if(doc.getElementsByTagName('parsererror').length)throw new Error('字幕XMLを解析できません。');
    const root=doc.documentElement;
    const attr=(node,name)=>Array.from(node.attributes ?? []).find(a=>a.localName===name)?.value;
    const tick=Number(attr(root,'tickRate')||10000000),frame=Number(attr(root,'frameRate')||30);
    const result=[];
    for(const p of doc.getElementsByTagNameNS('*','p')) {
      const start=captionClock(p.getAttribute('begin'),tick,frame);
      let end=captionClock(p.getAttribute('end'),tick,frame);
      const duration=captionClock(p.getAttribute('dur'),tick,frame);
      if(end==null && start!=null && duration!=null)end=start+duration;
      const clone=p.cloneNode(true);
      for(const br of Array.from(clone.getElementsByTagNameNS('*','br')))br.replaceWith(doc.createTextNode('\n'));
      if(start!=null && end>start)result.push({start,end,text:clone.textContent});
    }
    return result;
  }
  const rows=[];
  for(const block of s.replace(/\r/g,'').split(/\n\s*\n/)) {
    const lines=block.split('\n'),i=lines.findIndex(l=>l.includes('-->'));
    if(i<0)continue;
    const times=lines[i].match(/([\d:.,]+)\s*-->\s*([\d:.,]+)/);
    if(!times)continue;
    const start=captionClock(times[1]),end=captionClock(times[2]);
    if(start!=null && end>start)rows.push({start,end,text:plainText(lines.slice(i+1).join('\n'))});
  }
  if(!rows.length)throw new Error(`字幕の形式を読み取れません${format?` (${format})`:''}。`);
  return rows;
}

function phrase(text,lang,show){
 const sounds=show&&lang.startsWith('zh')?pinyinPro.pinyin(text,{type:'array',nonZh:'spaced'}):[];
 const escape=s=>s.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('[','&#91;');
 return [...text].map((c,i)=>sounds[i]&&/\p{Script=Han}/u.test(c)?'<ruby>'+escape(c)+'<rt>'+escape(sounds[i])+'</rt></ruby>':escape(c)).join('');
}
function phraseDom(text,lang,show){
 const fragment=document.createDocumentFragment();
 const sounds=show&&lang.startsWith('zh')?pinyinPro.pinyin(text,{type:'array',nonZh:'spaced'}):[];
 [...text].forEach((c,i)=>{
  if(sounds[i]&&/\p{Script=Han}/u.test(c)){
   const ruby=document.createElement('ruby'),rt=document.createElement('rt');
   ruby.append(document.createTextNode(c));rt.append(document.createTextNode(sounds[i]));ruby.append(rt);fragment.append(ruby);
  }else fragment.append(document.createTextNode(c));
 });
 return fragment;
}
const monoButtonCss=`
.rl-mono-button{display:inline-flex!important;align-items:center!important;justify-content:center!important;gap:4px!important;flex:0 0 auto!important;align-self:center!important;box-sizing:border-box!important;width:auto!important;min-width:0!important;height:28px!important;min-height:0!important;margin:0 6px!important;padding:2px 7px 2px 3px!important;border:1px solid rgba(255,255,255,.22)!important;border-radius:8px!important;background:rgba(20,20,24,.8)!important;color:#c7c7cc!important;font-family:Roboto,"Segoe UI","Yu Gothic UI",system-ui,sans-serif!important;font-size:10px!important;font-weight:700!important;line-height:1!important;letter-spacing:.03em!important;white-space:nowrap!important;cursor:pointer!important;opacity:0!important;visibility:hidden!important;pointer-events:none!important;box-shadow:0 1px 5px rgba(0,0,0,.4)!important;transition:opacity .16s ease,background-color .16s ease,border-color .16s ease,color .16s ease,transform .12s ease!important;text-shadow:none!important;-webkit-appearance:none!important;appearance:none!important}
.rl-mono-button.visible{opacity:1!important;visibility:visible!important;pointer-events:auto!important}
.rl-mono-button[hidden]{display:none!important}
.rl-mono-button .rl-mono-mark{display:inline-grid!important;place-items:center!important;width:20px!important;height:20px!important;border-radius:6px!important;background:rgba(255,255,255,.12)!important;color:#fff!important;font-size:9px!important;font-weight:800!important;line-height:1!important;letter-spacing:.02em!important;text-shadow:none!important}
.rl-mono-button .rl-mono-state{color:#c7c7cc!important;font-size:9px!important;font-weight:700!important;line-height:1!important;letter-spacing:.04em!important;text-shadow:none!important}
.rl-mono-button[aria-pressed="true"]{color:#a8c7fa!important;border-color:rgba(168,199,250,.72)!important;background:rgba(32,46,68,.9)!important;box-shadow:0 0 0 1px rgba(168,199,250,.16),0 1px 5px rgba(0,0,0,.4)!important}
.rl-mono-button[aria-pressed="true"] .rl-mono-mark{background:#a8c7fa!important;color:#0b1220!important}
.rl-mono-button[aria-pressed="true"] .rl-mono-state{color:#a8c7fa!important}
.rl-mono-button:hover{background:rgba(36,36,42,.94)!important;border-color:rgba(255,255,255,.4)!important}
.rl-mono-button[aria-pressed="true"]:hover{background:rgba(42,60,88,.94)!important;border-color:#a8c7fa!important}
.rl-mono-button:active{transform:scale(.96)!important}
.rl-mono-button:focus-visible{outline:2px solid #a8c7fa!important;outline-offset:2px!important}
@media(prefers-reduced-motion:reduce){.rl-mono-button{transition:none!important}}
`;
if(globalThis.__rlStudyMounted)return;
globalThis.__rlStudyMounted=true;
let host,openFromToolbar,enableExport;
browser.runtime.onMessage.addListener(msg=>{
 if(!['toggle','enable-export-subtitles'].includes(msg.type))return;
 if(!host?.isConnected)openStudy();
 if(msg.type==='toggle')openFromToolbar?.();
 else enableExport?.();
 return Promise.resolve(true);
});
setInterval(()=>{if(!host?.isConnected&&identifySource(location.href)&&document.querySelector('video'))openStudy()},700);
function openStudy(){
 const {pair,retryTrack,createLoader}=globalThis.RLStudySubtitles;
 const source=identifySource(location.href);
 if(!source)return;
 document.querySelectorAll('.rl-mono-native').forEach(n=>n.remove());
 document.getElementById('rl-mono-style')?.remove();
 document.getElementById('rl-study-overlay')?.remove();
 const root=host=document.createElement('div'),shadow=root.attachShadow({mode:'closed'});
 root.id='rl-study-overlay';
 if(source.kind==='bilibili')root.setAttribute('data-rl-bili','');
 shadow.innerHTML=`<style> :host{--rl-ui:Roboto,"Segoe UI","Yu Gothic UI",system-ui,sans-serif;--rl-accent:#A8C7FA;--rl-glass:#131314;--rl-line:rgba(30,31,32,.1);--rl-text:#f5f5f7;--rl-muted:rgba(255,255,255,.5);--rl-amber:#ffd66b;position:fixed!important;z-index:2147483647;transform:translateX(-50%);font-family:var(--rl-ui);font-size:14px;color:var(--rl-text);text-align:center;pointer-events:none}
 [hidden]{display:none!important}
 section,button,select{pointer-events:auto}
 section{background:var(--rl-glass);border:1px solid rgba(255,255,255,.1);padding:7px;border-radius:14px;margin:0 auto 6px;width:fit-content;max-width:100%}
 button,select{font-family:var(--rl-ui);font-size:14px;color:var(--rl-text);background:rgba(255,255,255,.08);padding:6px 9px;border:0;border-radius:8px;cursor:pointer;margin:2px;transition:background-color .16s ease,color .16s ease,transform .12s ease}
 button:hover,select:hover{background:rgba(255,255,255,.15)}button:active{transform:scale(.97)}button:focus-visible,select:focus-visible{outline:2px solid var(--rl-accent);outline-offset:2px}
 #launch{float:right;background:rgba(24,24,28,.74);color:#fff}
 #row{display:flex;align-items:center;justify-content:center}
 #words{background:transparent;padding:0;border-radius:14px;pointer-events:auto}
 #line{font:clamp(19px,2vw,31px)/1.65 var(--rl-ui);cursor:pointer;overflow-wrap:anywhere}rt{font-size:50%}
 #ja{font-size:clamp(16px,1.5vw,22px);color:#d7e6ff}
 #save{color:var(--rl-amber);background:rgba(24,24,28,.74);font-size:28px;margin-left:6px}
 #info{color:var(--rl-muted);font-size:12px}#list{overflow:auto;max-height:25vh}#list button{width:98%;text-align:left}
 :host{inset:0!important;transform:none!important}
 #stage{position:absolute;transform:translateX(-50%)}
 #tools{position:absolute;right:0;top:0;height:100%;border:0;border-radius:0;padding:0;margin:0;display:flex;flex-direction:column;box-sizing:border-box;background:var(--rl-glass);color:var(--rl-text);font-family:var(--rl-ui)}
 nav{display:flex;background:rgba(255,255,255,.045);border-bottom:1px solid var(--rl-line);align-items:center}
 nav button{margin:0;border-radius:0;background:none;padding:10px 7px;color:var(--rl-muted);font-weight:600;border-bottom:2px solid transparent}
 nav button:hover{background:rgba(255,255,255,.06);color:#fff}
 nav button.selected{color:#fff;border-color:var(--rl-accent)}
 #gear{margin-left:auto}#settings{padding:11px 12px;background:rgba(255,255,255,.035);border-bottom:1px solid var(--rl-line)}
 #settings label{display:flex;align-items:center;gap:8px;margin:0 0 7px;color:var(--rl-muted);font-size:12px}
 #settings input[type=range]{flex:1;min-width:50px;accent-color:var(--rl-accent)}
 #settings output{min-width:44px;text-align:right;font-variant-numeric:tabular-nums;color:var(--rl-text)}
 #settings select{flex:0 1 58%;min-width:0;margin-left:auto;padding:4px 6px;font-size:12px;background:#2c2c30;border:1px solid var(--rl-line);border-radius:7px}
 #settings input[type=checkbox]{width:15px;height:15px;accent-color:var(--rl-accent)}
 #settings button{display:block;width:100%;margin:5px 0 0;padding:7px 10px;font-size:12px;background:rgba(255,255,255,.09)}
 #list{position:relative;flex:1;max-height:none;overflow:auto;overscroll-behavior:contain;scrollbar-width:thin;scrollbar-color:rgba(255,255,255,.26) transparent;background:transparent}
 .cue{display:flex;align-items:center;border-left:3px solid transparent;background:transparent;margin-bottom:0;padding:4px 3px 4px 10px;border-bottom:1px solid rgba(255,255,255,.07)}
 .cue.playing{border-color:var(--rl-accent);background:rgba(168,199,250,.14)}
 .playing:before{content:'▶';color:var(--rl-accent);font-size:12px}
 #list button{background:none;border:0;margin:0;width:auto;font:clamp(17px,1.25vw,25px)/1.75 var(--rl-ui);overflow-wrap:anywhere}
 #list .text{flex:1}#list button:hover{background:rgba(255,255,255,.07)}
 #list .pin{color:var(--rl-amber);font-size:23px;padding:4px}#list .word{display:block;width:100%;padding:8px 12px;border-bottom:1px solid rgba(255,255,255,.07);text-align:left}
 #info{background:rgba(255,255,255,.035);padding:8px 12px;border-top:1px solid var(--rl-line);font-size:12px;line-height:1.45;color:var(--rl-muted)}#words{background:none;padding:0}
 #line,#ja{background:rgba(18,18,22,.72);color:#fff;padding:3px 12px;border-radius:8px;width:fit-content;margin:5px auto;text-shadow:0 1px 3px rgba(0,0,0,.65)}
 #line{font-weight:700;font-size:clamp(23px,2vw,39px)}#ja:empty{display:none}
 @media(max-width:850px){nav{flex-wrap:wrap}nav button{padding:6px 4px;font-size:12px}}
 #tools{overflow:hidden;box-shadow:none;container-type:inline-size}
 nav{flex-wrap:nowrap;white-space:nowrap;min-height:31px;justify-content:space-between;border-bottom:1px solid var(--rl-line)}
 nav button{font-family:var(--rl-ui);font-weight:600;font-size:clamp(11px,3.7cqw,15px);padding:6px 1.5cqw;color:var(--rl-muted);margin:0}
 #gear{margin-left:auto}
 #list .cue{position:relative;padding:8px 24px 8px 28px;border:none;border-bottom:1px solid rgba(255,255,255,.07);background:transparent;transition:background-color .16s ease}
#list .cue.rl-last-cue{background:rgba(168,199,250,.08);border-left:3px solid var(--rl-accent)}
 #list .playing:before{position:absolute;left:5px;top:50%;transform:translateY(-50%);background:var(--rl-accent);color:#0b1220;border-radius:50%;width:17px;line-height:17px;font-size:9px;text-align:center}
 #list .text{font:clamp(15px,4.9cqw,20px)/1.58 var(--rl-ui);padding:0;min-width:0}
 #list rt{font-size:68%;font-weight:500;color:rgba(235,235,245,.56)}
 #list .pin{position:absolute;right:4px;top:50%;transform:translateY(-50%);width:24px;height:24px;padding:0;border-radius:50%;font-size:17px;line-height:1;opacity:.5;background:transparent}
 #list .pin:hover{background:rgba(255,255,255,.09)}
 #list .cue:hover .pin,#list .pin[data-saved]{opacity:1}
 #words{min-width:0;max-width:89%;overflow-wrap:anywhere}
 #line{font-size:var(--rl-font);line-height:1.48}#ja{font-size:calc(var(--rl-font)*.78);line-height:1.45}
 #save{font-size:22px;padding:0;opacity:.78}#save:hover{opacity:1;background:rgba(40,40,46,.88)}
 #info:empty{display:none}#settings{overflow:auto;max-height:55%}
 #ap{position:absolute;transform:translate(-100%,-50%);background:rgba(24,24,28,.8);border-radius:14px;padding:9px 7px 5px;margin:0;color:rgba(235,235,245,.88);font-family:var(--rl-ui);font-weight:700;font-size:12px;line-height:1.3;letter-spacing:.02em;opacity:0;pointer-events:none;transition:opacity .18s ease,background-color .18s ease}
 #ap.visible,#ap:focus-visible{opacity:1;pointer-events:auto}
 #ap i{display:block;width:35px;height:15px;border-radius:12px;background:rgba(120,120,128,.42);margin:3px 4px 7px;transition:background-color .16s ease}
 #ap i:before{content:'';display:block;width:21px;height:21px;transform:translate(-2px,-3px);background:#f5f5f7;border-radius:50%;box-shadow:none;transition:transform .16s cubic-bezier(.2,.8,.2,1)}
 #ap[aria-checked=true] i{background:var(--rl-accent)}
 #ap[aria-checked=true] i:before{transform:translate(16px,-3px);background:#fff}
 #ap[aria-checked=true]{color:#fff;background:rgba(32,46,68,.86)}
 nav{height:clamp(32px,8cqw,40px);flex:none}
 nav button{height:100%;padding:0 3cqw;font-size:clamp(12px,3.7cqw,18px)}
 #gear,#lib,#x{padding:0 2cqw;color:#fff;font-size:clamp(16px,4.4cqw,23px)}
 #list .cue{padding:8px 26px 9px 7.5cqw;margin-bottom:0;border-bottom:1px solid rgba(255,255,255,.07);transition:background-color .16s ease}
 #list .cue:hover{background:rgba(255,255,255,.055)}
 #list .text:hover{background:transparent}
 #list .playing,#list .cue.playing,#list .cue.playing:hover{background:rgba(91,157,249,.14)}
 #list .text{font-size:clamp(15px,4.8cqw,24px)}
 #list rt{font-size:74%}
 #list .pin{opacity:0}
 #list .pin:focus-visible{opacity:1}
 #list>nav{height:auto;min-height:0;flex:none;margin:10px 12px;padding:2px;gap:2px;background:rgba(255,255,255,.07);border:1px solid rgba(255,255,255,.06);border-radius:10px;justify-content:stretch}
 #list>nav button{flex:1;height:28px;padding:0 8px;border:0;border-radius:8px;font-size:clamp(12px,3.5cqw,14px);color:var(--rl-muted);background:transparent}
 #list>nav button.selected{background:rgba(255,255,255,.16);color:#fff;box-shadow:none}
 #launch{position:absolute;border-radius:9px 0 0 9px;background:rgba(24,24,28,.74);color:#fff;font-family:var(--rl-ui);font-weight:600;font-size:21px;line-height:1;padding:7px 9px;opacity:0;pointer-events:none;transition:opacity .2s ease}
 #launch.visible,#launch:focus-visible{opacity:1;pointer-events:auto}
  #launch:hover{background:rgba(44,44,50,.86);color:#fff}
  #launch:focus-visible{outline:2px solid #fff;outline-offset:2px}
 #steps{position:absolute;transform:translateY(-50%);display:grid;gap:10px}
 #steps button{display:grid;place-items:center;width:36px;height:36px;padding:0;border-radius:50%;font-family:var(--rl-ui);font-size:21px;line-height:1;background:rgba(24,24,28,.56);color:#fff;text-shadow:none}
 #steps button:hover{background:rgba(44,44,50,.84);color:#fff}
 #steps:not(.visible):not(:hover):not(:focus-within){visibility:hidden}
 #line,#ja{background:rgba(18,18,22,.76);border-radius:8px;text-shadow:0 1px 3px rgba(0,0,0,.65)}
 #line{line-height:1.54}#ja{font-size:calc(var(--rl-font)*.84);color:#d7e6ff}
 #row{position:relative}#words{max-width:96%}
 #original{display:grid;grid-template-columns:36px minmax(0,max-content) 36px;align-items:center;justify-content:center}
 #line{grid-column:2;grid-row:1;box-sizing:border-box;max-width:100%;min-width:0}
 #save{grid-column:3;grid-row:1;display:grid;place-items:center;width:32px;height:32px;line-height:1;margin:0 0 0 4px;padding:0;opacity:.86;border-radius:50%;background:rgba(24,24,28,.74)}
 #save:hover{opacity:1;background:rgba(40,40,46,.88);color:var(--rl-amber)}
 #settings{font-size:13px}
 @container(max-width:315px){nav button{padding:0 1.4cqw}#gear,#lib,#x{padding:0 1cqw}}
 #tools>nav button.selected,#ap[aria-checked=true]{color:white}
 button:focus-visible,select:focus-visible{outline:2px solid #91ceff;outline-offset:-3px}
 @media(prefers-reduced-motion:reduce){button,#launch,#ap,#ap i,#ap i:before{transition:none!important}button:active:not(#ap){transform:none}}
 #list .cue{padding-left:8px;gap:9px}
 #list .cue.playing:before{content:none}
 #list .cuePlay{flex:0 0 27px;width:27px;height:27px;padding:0 0 0 2px;display:grid;place-items:center;border-radius:50%;font:12px/1 system-ui;color:var(--rl-accent);background:#ffffff0d}
 #list .cuePlay:hover{background:#ffffff30}
 #list .cue.playing{background:rgba(168,199,250,.14);border-left:3px solid var(--rl-accent)}
 #list .playing .cuePlay{color:var(--rl-accent);background:rgba(168,199,250,.3)}
 #list .playing rt{color:#e2efff}
 #list .playing .pin{opacity:1}
 @container(max-width:315px){#list .cue{gap:5px;padding-left:5px}#list .cuePlay{width:23px;height:23px;flex-basis:23px}}
#tools{background:#131314;color:#e3e3e3}
#tools>nav,#settings,#ap,#launch,#steps button{background:#1e1f20;border-color:#353638;box-shadow:none}
#tools>nav button.selected{color:#a8c7fa;border-color:#a8c7fa}
#list .cue{border-left:3px solid transparent;transition:background-color 160ms,border-color 160ms}
#list .cue.rl-last-cue{background:#202938;border-color:#7087ac}
#list .cue.rl-last-cue .cuePlay{color:#a8c7fa;background:#32425b}
#list .cue.playing{background:#253d60;border-color:#a8c7fa}
#list .playing .cuePlay{color:#0b2949;background:#a8c7fa}
#list .pin[data-saved],#save{color:#fdd663}
#line,#ja{background:rgba(14,15,17,.73)}
:host([data-rl-bili]) #line,:host([data-rl-bili]) #ja{background:rgba(13,15,18,.94);padding-inline:10px}
:host([data-rl-bili]) #tools{border:1px solid #34363a}
:host([data-rl-bili]) #list .cue{padding-block:11px}
:host([data-rl-bili]) #list .text{line-height:1.7}
:host([data-rl-bili]) #list rt{letter-spacing:.015em}
#ap[aria-checked=true] i{background:#a8c7fa}
#ap[aria-checked=true] i:before{background:#10355c}
@media(hover:none){#list .cue .pin{opacity:1}}
#actions{position:absolute;transform:translateX(-50%);display:inline-flex;align-items:center;gap:8px;padding:6px 8px;border-radius:12px;background:rgba(20,20,24,.58);backdrop-filter:saturate(120%) blur(2px);box-shadow:0 2px 10px rgba(0,0,0,.28);pointer-events:auto;z-index:2;max-width:calc(100vw - 16px);transition:opacity .18s ease}
#actions[hidden]{display:none!important}
:host([data-rl-bili-fullscreen]) #tools{display:none!important}
#actions:not(.visible):not(:focus-within){opacity:0;pointer-events:none;transition:none}
#actions.visible,#actions:focus-within{opacity:1;pointer-events:auto}
#actions #steps{position:static;transform:none;display:inline-flex;align-items:center;gap:8px;margin:0;visibility:visible}
#actions #steps[hidden]{display:none!important}
#actions #steps:not(.visible):not(:hover):not(:focus-within){visibility:visible}
#actions #ap{position:static;transform:none;margin:0;opacity:1;pointer-events:auto;display:inline-flex;align-items:center;gap:6px;padding:7px 10px;border-radius:10px;white-space:nowrap}
#actions #ap[hidden]{display:none!important}
#actions #ap i{margin:0;flex:0 0 auto}
#actions button:focus-visible,#actions #ap:focus-visible{outline:2px solid #a8c7fa;outline-offset:2px}
@media(prefers-reduced-motion:reduce){#actions{transition:none!important}}
@media(prefers-reduced-motion:reduce){#list .cue{transition:none}}
</style>
 <button id="launch" title="字幕一覧を開く" hidden>☰</button>

  <div id="actions" hidden>
 <div id="steps" hidden><button id="back" title="前の字幕">‹</button><button id="again" title="もう一度">↻</button><button id="forward" title="次の字幕">›</button></div>

 <button id="ap" hidden role="switch" aria-label="字幕ごとに自動停止" aria-checked="false"><i></i>AP</button>

  </div>

 <section id="tools"><nav><button id="all">字幕</button><button id="vocab">単語</button><button id="favorites">保存済み</button><button id="gear" title="設定">⚙</button><button id="lib" title="Ankiに書き出す">↗</button><button id="x" title="一覧を閉じる">×</button></nav><div id="settings" hidden><label>原文 <select id="lang"><option value="en">英語</option><option value="zh-Hans">中国語・簡体</option><option value="zh-Hant">中国語・繁体</option></select></label>
 <label>訳 <select id="target"><option value="ja">日本語</option><option value="en">英語</option><option value="zh-Hans">中国語・簡体</option><option value="zh-Hant">中国語・繁体</option><option value="ko">韓国語</option><option value="es">スペイン語</option><option value="fr">フランス語</option><option value="de">ドイツ語</option><option value="off">訳なし</option></select></label>
 <label>翻訳方式 <select id="translationMode"><option value="auto">自動（動画の字幕を優先）</option><option value="cc">動画の字幕（CC）</option><option value="machine">機械翻訳</option></select></label>
 <label><input type="checkbox" checked id="ruby">拼音</label>
<label>字幕サイズ
  <input type="range" id="captionScale" min="70" max="160" step="5" value="100">
  <output id="captionScaleValue">100</output>
</label>
<label>上下位置
  <input type="range" id="captionLift" min="-10" max="60" step="1" value="0">
  <output id="captionLiftValue">0</output>
</label>
<button type="button" id="resetCaption">字幕の表示を初期値に戻す</button>
 </div>
 <div id="list"></div><div id="info">字幕を準備しています…</div></section>
 <div id="stage"><div id="row" hidden><div id="words"><div id="original"><div id="line"></div><button id="save" title="お気に入りに保存" aria-label="お気に入りに保存">☆</button></div><div id="ja"></div></div></div></div>`;
 const shadowStyle=shadow.querySelector('style');
 if(shadowStyle)shadowStyle.textContent+=monoButtonCss+'\n#monoFallback{position:absolute;right:24px;bottom:96px;z-index:2;margin:0!important}';
 const el=id=>shadow.getElementById(id),info=t=>el('info').textContent=t;
 const video=()=>{
   const videos=[...document.querySelectorAll('video')].sort((a,b)=>b.clientWidth*b.clientHeight-a.clientWidth*a.clientHeight);
   if(source.kind==='youtube'){
     const main=videos.find(v=>v.clientWidth&&v.clientHeight&&v.closest('#movie_player'));
     if(main)return main;
   }
   return videos[0];
 };
 let lines=[],active=null,lang,target='ja',translationMode='auto',saved=new Set(),edited=false;
 let mode='all',entries=new Map(),hold=0,holdTimer=0,current=null,library=new Map();
 const list=el('list');
 list.onwheel=list.ontouchstart=()=>{hold=Date.now()+4500;clearTimeout(holdTimer);holdTimer=setTimeout(()=>{hold=0;follow()},4500)};
 let gapCue=null;
 function follow(){
 const next=entries.get(active||gapCue)?.row;
 if(current!==next){
   current?.classList.remove('playing','rl-last-cue');current?.removeAttribute?.('aria-current');
   current=next;current?.setAttribute('aria-current','true');
 }
 if(next){
   next.classList.toggle('playing',!!active);
   next.classList.toggle('rl-last-cue',!active);
 }
 if(next&&!el('tools').hidden&&Date.now()>hold&&typeof list.getBoundingClientRect==='function'&&typeof next.getBoundingClientRect==='function'){
 const lr=list.getBoundingClientRect(),rr=next.getBoundingClientRect();
 const top=list.scrollTop+(rr.top-lr.top)+rr.height/2-lr.height*.42;
 const smooth=typeof matchMedia==='function'&&!matchMedia('(prefers-reduced-motion: reduce)').matches;
 if(typeof list.scrollTo==='function')list.scrollTo({top,behavior:smooth?'smooth':'auto'});else list.scrollTop=top;
 }
 }
 let savedGroup='';
 function renderList(){
 list.replaceChildren();entries.clear();current=null;
 for(const name of ['all','vocab','favorites'])el(name).classList.toggle('selected',name===mode);
 if(mode==='favorites'){
   const allSaved=[...library.values()].reverse();
   const tabs=document.createElement('nav');
   for(const [g,name] of Object.entries({'':'すべて',zh:'中国語',en:'英語'})){
     const button=document.createElement('button');
     button.textContent=name;
     button.classList.toggle('selected',savedGroup===g);
     button.setAttribute('aria-pressed',String(savedGroup===g));
     button.onclick=()=>{savedGroup=g;renderList();list.scrollTop=0};
     tabs.append(button);
   }
   list.append(tabs);
   const records=allSaved.filter(c=>!savedGroup||c.lang?.toLowerCase().split(/[-_]/)[0]===savedGroup);
   if(!records.length)list.append('字幕の ☆ を押すと、ここに表示されます');
   for(const c of records){
     const b=document.createElement('button');b.className='word';
     b.style.whiteSpace='pre-line';
     b.textContent='★ '+c.text+'\n'+(c.ja?c.ja+'\n':'')+c.title+' · '+Math.floor(c.start/60)+':'+String(Math.floor(c.start%60)).padStart(2,'0');
     b.onclick=()=>{
       const dest=identifySource(c.url);
       if(!dest)return;
       if(dest.key===source.key)seek(c);
       else window.open(dest.url+(dest.kind==='youtube'?'&t='+Math.floor(c.start)+'s':''),'_blank','noopener');
     };
     list.append(b);
   }
   return;
 }
 let items=lines;
 if(mode==='vocab'){
 const words=new Map(),segmenter=new Intl.Segmenter(lang||'en',{granularity:'word'});
 for(const c of lines)for(const part of segmenter.segment(c.text)){
 if(!part.isWordLike)continue;
 const id=part.segment.toLowerCase();
 if(!words.has(id))words.set(id,{c,text:part.segment,count:0});
 words.get(id).count++;
 }
 for(const w of [...words.values()].sort((a,b)=>b.count-a.count)){
 const b=document.createElement('button');b.className='word';
 b.replaceChildren(phraseDom(w.text,lang,el('ruby').checked),document.createTextNode(' · '+w.count));
 b.onclick=()=>seek(w.c);list.append(b);
 }
 return;
 }
 for(const c of items){
 const row=document.createElement('div'),play=document.createElement('button'),b=document.createElement('button'),fav=document.createElement('button');
 row.className='cue';play.className='cuePlay';b.className='text';fav.className='pin';
 play.textContent='▶';play.title='ここから再生';play.setAttribute('aria-label','ここから再生　'+c.text);play.onclick=()=>seek(c);
 b.replaceChildren(phraseDom(c.text,lang,el('ruby').checked));
 b.title=c.ja||'ここから再生';
 b.onclick=()=>seek(c);
 fav.textContent=saved.has(key(c))?'★':'☆';fav.toggleAttribute('data-saved',saved.has(key(c)));fav.title='Anki用に保存';fav.onclick=()=>save(c);
 row.append(play,b,fav);list.append(row);entries.set(c,{row,play,fav});
 }
 if(!items.length&&mode==='favorites')list.textContent='この動画の字幕の ☆ を押して保存';
 follow();
 }
 let seekNumber=0;
 async function seek(c){
 const n=++seekNumber;
 hold=0;if(holdTimer)clearTimeout(holdTimer);
 const v=video();if(!v||!c||!Number.isFinite(c.start)||c.start<0)return info('動画または字幕の再生位置を確認してください');
 held=null;lastTime=null;
 try{
   if(source.kind==='netflix'){
     const r=await browser.runtime.sendMessage({type:'play-cue',key:source.key,start:c.start});
     if(!r?.ok)throw Error(r?.error||'Netflixプレーヤーに接続できません');
   }else{
     await globalThis.__rlCue11.start(v,c);
   }
   if(n!==seekNumber)return;
   if(el('info').textContent?.startsWith('再生エラー'))info('');
   follow();
 }catch(e){
   if(n===seekNumber)info('再生エラー　'+(e.message||String(e)));
 }
 }
 for(const name of ['all','vocab','favorites'])el(name).onclick=()=>{mode=name;hold=0;renderList()};
 el('gear').onclick=()=>el('settings').hidden=!el('settings').hidden;
 let sized=null,folded=false;
 const spacer=document.createElement('div');
let biliSticky=null,biliStickyPos='',biliStickyTop='';
function restoreBiliSticky(){
  if(!biliSticky)return;
  biliSticky.style.position=biliStickyPos;
  biliSticky.style.top=biliStickyTop;
  biliSticky=null;biliStickyPos='';biliStickyTop='';
}
function syncBiliSticky(on){
  if(!on){
    restoreBiliSticky();
    return;
  }
  const el=document.querySelector('.right-container-inner.scroll-sticky');
  if(!el){restoreBiliSticky();return}
  if(biliSticky&&biliSticky!==el)restoreBiliSticky();
  if(!biliSticky){biliSticky=el;biliStickyPos=el.style.position;biliStickyTop=el.style.top;}
  el.style.position='static';
  el.style.top='auto';
}
 for(const [id,delta] of [['forward',1],['again',0],['back',-1]]){
   el(id).onclick=e=>{
     e?.stopPropagation();
     if(e?.detail)el(id).blur();
     const v=video();if(!lines.length||!v)return;
     const i=active?lines.indexOf(active):lines.findLastIndex(c=>c.start<=v.currentTime);
     seek(lines[Math.max(0,Math.min(lines.length-1,i+delta))]);
   };
 }
 function restoreSize(){
 if(sized){
 sized.removeAttribute('data-rl-study-player');
 sized.style.removeProperty('--rl-width');
 sized=null;
 }
 }
 const ap=el('ap');
 let auto=false,apEdited=false,held=null,heldTime=0,watch=null,lastTime=null,awake=0;
 const rlKey='studyRl:'+source.kind;
 let rlUserToggled=false;
 function setAP(on){
   auto=!!on;held=null;lastTime=null;
   ap.setAttribute('aria-checked',String(auto));
   ap.title='字幕ごとに自動停止 • '+(auto?'ON':'OFF');
 }
 function wake(){awake=Date.now()+2800}
 document.addEventListener('pointermove',wake,true);
 ap.onclick=e=>{
   e.stopPropagation();wake();apEdited=true;setAP(!auto);
   browser.storage.local.set({studyAutoPause:auto});
   if(e.detail)ap.blur();
 };
 let sawSeekBar=false,monoBtn=null,monoFallback=null,monoStyle=null;
 const MONO_ON='#a8c7fa',MONO_OFF='#c7c7cc';
 const MONO_VOLUME_SELECTOR='[data-uia="control-volume"], [data-uia="control-mute"], [data-uia^="control-volume"], [data-uia^="control-mute"], [data-uia="volume-control"], [data-uia="control-audio"]';
 const MONO_YT_VOLUME_SELECTORS=['.ytp-volume-area','.ytp-volume-panel','.ytp-mute-button'];
 function monoActive(){return folded||!el('tools').hidden}
 function paintMonoButton(btn){
   if(!btn)return;
   const on=monoActive(),state=on?'ON':'OFF',color=on?MONO_ON:MONO_OFF;
   btn.setAttribute('aria-pressed',String(on));
   btn.title='RL字幕学習モード • '+state;
   btn.setAttribute('aria-label',btn.title);
   btn.dataset.state=state.toLowerCase();
   const stateEl=btn.querySelector('.rl-mono-state');
   if(stateEl&&stateEl.textContent!==state)stateEl.textContent=state;
   btn.style.color=color;
   if(stateEl)stateEl.style.color=color;
 }
 function syncMonoState(){paintMonoButton(monoBtn);paintMonoButton(monoFallback)}
 function showMonoButton(btn,shown){
   if(!btn)return;
   btn.hidden=!shown;
   btn.classList.toggle('visible',shown);
   btn.style.display=shown?'':'none';
   btn.style.opacity=shown?'1':'0';
 }
 function createMonoButton(native){
   const btn=document.createElement('button');
   btn.type='button';
   btn.className='rl-mono-button '+(native?'rl-mono-native':'rl-mono-fallback');
   if(!native)btn.id='monoFallback';
   const mark=document.createElement('span'),state=document.createElement('span');
   mark.className='rl-mono-mark';mark.textContent='RL';
   state.className='rl-mono-state';state.textContent='OFF';
   btn.append(mark,document.createTextNode(' '),state);
   for(const type of ['pointerdown','mousedown','keydown','keyup'])btn.addEventListener(type,e=>e.stopPropagation());
   btn.addEventListener('click',e=>{
     e.preventDefault();e.stopPropagation();
     toggleMono();
     if(e.detail&&typeof btn.blur==='function')btn.blur();
   });
   paintMonoButton(btn);
   return btn;
 }
 function setStudyEnabled(on){
   rlUserToggled=true;
   if(on)enableExport();else expand(false);
   browser.storage.local.set({[rlKey]:on}).catch(()=>info('オン・オフの設定を保存できませんでした'));
 }
 function toggleMono(){setStudyEnabled(!monoActive())}
 function isVolumeRelated(node,volume){
   if(node===volume||volume.contains(node)||node.contains(volume))return true;
   const uia=(node.getAttribute?.('data-uia')||'').toLowerCase();
   if(/^(?:control-(?:volume|mute|audio|sound)|volume|mute)/.test(uia))return true;
   const label=((node.getAttribute?.('aria-label')||'')+' '+(node.getAttribute?.('title')||'')+' '+(typeof node.className==='string'?node.className:'')).toLowerCase();
   return /(?:volume|mute|音量|消音|ミュート)/.test(label);
 }
 function findMonoVolume(){
   if(source.kind==='youtube'){
     const scope=document.querySelector('#movie_player') || document;
     for(const sel of MONO_YT_VOLUME_SELECTORS){
       const n=[...scope.querySelectorAll(sel)].find(el=>el.isConnected && !el.closest('.rl-mono-button'));
       if(n) return n;
     }
     return null;
   }
   for(const n of document.querySelectorAll(MONO_VOLUME_SELECTOR)){
     if(n.isConnected&&!n.closest('.rl-mono-button'))return n;
   }
   return null;
 }
 function volumeGroup(volume){
   let group=volume;
   for(let depth=0;depth<4;depth++){
     const parent=group.parentElement;
     if(!parent||['NAV','BODY','HTML','MAIN'].includes(parent.tagName))break;
     const uia=(parent.getAttribute?.('data-uia')||'').toLowerCase();
     if(/timeline|scrubber|progress|bottom-controls|controls-standard/.test(uia))break;
     const items=parent.querySelectorAll('button,a[href],input,select,[role="button"],[role="slider"],[data-uia]');
     if([...items].some(n=>!n.closest('.rl-mono-button')&&!isVolumeRelated(n,volume)))break;
     group=parent;
   }
   return group;
 }
 function ensureMonoStyle(){
   if(monoStyle?.isConnected)return;
   monoStyle=document.getElementById('rl-mono-style')||document.createElement('style');
   monoStyle.id='rl-mono-style';
   monoStyle.textContent=monoButtonCss;
   (document.head||document.documentElement).append(monoStyle);
 }
 function removeNativeMono(){
   if(monoBtn){monoBtn.remove();monoBtn=null}
   document.querySelectorAll('.rl-mono-native').forEach(n=>n.remove());
 }
 function removeFallbackMono(){
   if(monoFallback){monoFallback.remove();monoFallback=null}
 }
 function cleanupMono(){
   removeNativeMono();removeFallbackMono();
   if(monoStyle){monoStyle.remove();monoStyle=null}
   document.getElementById('rl-mono-style')?.remove();
 }
 function placeMonoFallback(btn,box,control){
   const r=box&&typeof box==='object'&&Number.isFinite(box.top)?box:control?.getBoundingClientRect?.();
   if(!r||!Number.isFinite(r.top))return;
   const right=Math.max(12,Math.round((innerWidth||0)-(Number.isFinite(r.right)?r.right:innerWidth||0)));
   const bottom=Math.min(Math.max(8,Math.round((innerHeight||0)-r.top+8)),Math.max(8,Math.round((innerHeight||0)-40)));
   btn.style.right=right+'px';
   btn.style.bottom=bottom+'px';
 }
 function syncMonoControls(shown,control,box){
   const volume=source.kind==='bilibili'?document.querySelector('.bpx-player-ctrl-volume'):findMonoVolume();
   const group=volume&&source.kind==='netflix'?volumeGroup(volume):volume;
   if(group&&group.parentNode){
     if(monoFallback)removeFallbackMono();
     ensureMonoStyle();
     if(!monoBtn)monoBtn=createMonoButton(true);
     const parent=group.parentNode;
     document.querySelectorAll('.rl-mono-native').forEach(n=>{if(n!==monoBtn)n.remove()});
     if(monoBtn.parentNode!==parent||monoBtn.previousElementSibling!==group)parent.insertBefore(monoBtn,group.nextSibling);
     paintMonoButton(monoBtn);
     showMonoButton(monoBtn,shown);
   }else{
     removeNativeMono();
     if(!monoFallback)monoFallback=createMonoButton(false);
     if(monoFallback.parentNode!==shadow)shadow.append(monoFallback);
     paintMonoButton(monoFallback);
     showMonoButton(monoFallback,shown);
     if(shown)placeMonoFallback(monoFallback,box,control);
   }
 }
 function visibleControl(node){
   if(!node?.getClientRects().length || node.closest('.ytp-autohide'))return null;
   for(let n=node;n;n=n.parentElement){
     const css=getComputedStyle(n);
     if(css.display==='none'||css.visibility==='hidden'||Number(css.opacity||1)<=.05)return null;
   }
   const box=node.getBoundingClientRect();
   return box.top<innerHeight && box.bottom>0 ? box : null;
 }
 function updateControls(v,requestLayout=true){
   const actions=el('actions');
   ap.hidden=!lines.length||(!folded&&el('tools').hidden);
   el('steps').hidden=actions.hidden=ap.hidden;
   const yt=source.kind==='youtube',bili=source.kind==='bilibili';
   const scope=v.closest(yt?'#movie_player':bili?'.bpx-player-container':'.watch-video--player-view')||document;
   const control=scope.querySelector(yt?'.ytp-chrome-bottom':bili?'.bpx-player-control-bottom':'.watch-video--bottom-controls-container,[data-uia="controls-standard"]')||
     document.querySelector(yt?'#movie_player .ytp-chrome-bottom':bili?'.bpx-player-control-bottom':'[data-uia="controls-standard"]');
   const timeline=scope.querySelector(yt?'.ytp-progress-bar-container':bili?'.bpx-player-progress-wrap':'[data-uia="timeline"],[data-uia="scrubber"],.watch-video--progress-bar');
   if(control||timeline)sawSeekBar=true;
   const controlsBox=visibleControl(control);
   const timelineBox=visibleControl(timeline);
   const shown=!!(controlsBox||timelineBox)||(!sawSeekBar&&Date.now()<awake);
   const edge=controlsBox||timelineBox?Math.round(Math.min(controlsBox?.top??Infinity,timelineBox?.top??Infinity)):null;
   if(edge!==seekTop){seekTop=edge;if(requestLayout)schedule()}
   el('launch').classList.toggle('visible',shown);
   syncMonoControls(shown,control||timeline,controlsBox||timelineBox);
    const showActions=shown&&!actions.hidden;
   if(actions.classList.contains('visible')!==showActions){actions.classList.toggle('visible',showActions);if(requestLayout)schedule()}
 }
 function checkBoundary(){
   const v=watch;
   if(!v||!auto||(!folded&&el('tools').hidden)||!lines.length||
      globalThis.__lrFirefoxRecorder||globalThis.__lrOriginalAudioCapture_v1||v.seeking||
      v.closest('.ad-showing,.ad-interrupting')){
     held=null;lastTime=null;return;
   }
   const t=v.currentTime;
   if(v.paused){
     if(held&&Math.abs(t-heldTime)>.08)held=null;
     lastTime=null;return;
   }
   held=null;
   if(lastTime!=null&&t>lastTime&&t-lastTime<.35){
     const ctl=globalThis.__rlCue11;
     const ended=active&&ctl.reached(active,lastTime,t)?active:
       (!active||lastTime>=active.end)?lines.find(c=>ctl.reached(c,lastTime,t)):null;
     if(ended&&ctl.autoPause(v,ended,lastTime,t)){held=ended;heldTime=t;lastTime=null;return}
   }
   lastTime=t;
 }
 const boundaryTimer=setInterval(checkBoundary,16);
 let captionScale=100,captionLift=0,displayEdited=false;
 function applyDisplay(scale,lift){
   captionScale=Number.isFinite(scale)?Math.max(70,Math.min(160,scale)):100;
   captionLift=Number.isFinite(lift)?Math.max(-10,Math.min(60,lift)):0;
   el('captionScale').value=captionScale;
   el('captionLift').value=captionLift;
   el('captionScaleValue').textContent=captionScale+'%';
   el('captionLiftValue').textContent=(captionLift>0?'+':'')+captionLift+'%';
   subSizeCache=null;schedule();
 }
 function saveDisplay(){
   browser.storage.local.set({captionScale,captionLift}).catch(()=>info('表示設定を保存できませんでした'));
 }
 for(const id of ['captionScale','captionLift']){
   el(id).oninput=()=>{displayEdited=true;applyDisplay(Number(el('captionScale').value),Number(el('captionLift').value))};
   el(id).onchange=saveDisplay;
 }
 el('resetCaption').onclick=()=>{displayEdited=true;applyDisplay(100,0);saveDisplay()};
 let subSizeCache=null,notifyPlayer=false,seekTop=null;
 let biliMiniLast=false;
 function biliMiniSuspended(v){
  if(source.kind!=='bilibili'||document.fullscreenElement)return false;
  const c = v?.closest?.('.bpx-player-container') || document.querySelector('.bpx-player-container');
  if(!c)return false;
  const mode=c.getAttribute('data-screen')||c.closest('[data-screen]')?.getAttribute('data-screen');
  if(mode==='mini')return true;
  if(mode==='web'||mode==='full')return false;
  const box=v.getBoundingClientRect();
  return getComputedStyle(c).position==='fixed'&&box.width<innerWidth*.55&&box.height<innerHeight*.55;
 }
 function suspendBiliMini(){
  const entering=!biliMiniLast;
  biliMiniLast=true;
  restoreSize();
  if(spacer.parentNode){
    const y=typeof window!=='undefined'?window.scrollY:undefined;
    const x=typeof window!=='undefined'?window.scrollX:undefined;
    spacer.remove();
    if(entering && typeof y==='number' && typeof window?.scrollTo==='function' && Math.abs((window.scrollY||0)-y)>2){
      try{ window.scrollTo({top:y,left:x||0,behavior:'auto'}); }catch{ window.scrollTo(x||0,y); }
    }
  }
  restoreBiliSticky();
  root.removeAttribute('data-rl-bili-dock');
  root.removeAttribute('data-rl-bili-caption');
  root.style.display='none';
 }
 function layout(v){
 const yt=source.kind==='youtube';
 const bili=source.kind==='bilibili';
 const player=v.closest(yt?'#movie_player':bili?'.bpx-player-container,#bilibili-player':'.watch-video--player-view, .watch-video')||document.fullscreenElement;
 if(sized&&sized!==player)restoreSize();
 const parent=player?.parentElement;
 const webFull=bili&&((player?.getAttribute('data-screen')||player?.closest('[data-screen]')?.getAttribute('data-screen'))==='web');
 const full=!!document.fullscreenElement||webFull;
 if(bili)root.toggleAttribute('data-rl-bili-fullscreen',!!full);
 if(biliMiniSuspended(v)){ suspendBiliMini(); return; }
 const measured=player?.getBoundingClientRect()||v.getBoundingClientRect();
 const parentRect=parent?.getBoundingClientRect();
 const rect=yt&&!full&&parentRect?.width>0&&parentRect.height>0&&Number.isFinite(parentRect.left)&&Number.isFinite(parentRect.top)&&
   (measured.width>parentRect.width+2||measured.height>parentRect.height+2||measured.left>=innerWidth)
   ?parentRect:measured;
 const right=Math.min(innerWidth,document.documentElement.clientWidth||innerWidth);
 const left=full?0:Math.max(0,rect.left);
 const span=right-left;
 if(span<=0||!rect.width||!rect.height)return;
 const natural=full?span:Math.min(span,(sized||yt&&folded)?(parentRect?.width||rect.width):rect.width);
 const top=full?0:rect.top,h=full?innerHeight:rect.height;
 const side=yt&&!full?document.querySelector('ytd-watch-flexy #secondary-inner')
   :bili&&!full?(document.querySelector('.right-container')||document.querySelector('.right-container-inner')):null;
 const sideBox=side?.getBoundingClientRect();
 const dock=sideBox?.width>=260&&sideBox.left>=left+natural-2&&sideBox.left+sideBox.width<=right+2&&sideBox.top<top+rect.height;
 const open=!el('tools').hidden&&!(bili&&full);
 const splitWidth=bili
   ? Math.min(350, Math.max(235,span*.335),span*.47)
   : Math.min(500/Math.max(1,window.devicePixelRatio||1),span*.535);
 const width=!open?0:dock?sideBox.width:Math.round(splitWidth);
 const available=dock?natural:span-width-(bili && open && !full ? 10 : 0);
 const keepFull = yt && folded && !full && !dock && player && (sized===player||natural>measured.width+1);
 const desiredWidth = keepFull ? natural : available;
 if (player && (keepFull || (open && !dock && natural > available + 1))) {
   sized=player;
   const px=desiredWidth+'px';
   if(player.style.getPropertyValue('--rl-width')!==px)player.style.setProperty('--rl-width',px);
   if(!player.hasAttribute('data-rl-study-player'))player.setAttribute('data-rl-study-player','');
 }else restoreSize();
 // The right rail can extend beyond a narrow viewport. Reserve its visible portion too.
 const reserveRail=bili&&open&&!!sideBox&&sideBox.width>0&&sideBox.left<right&&sideBox.left>=left+natural-2;
 if(bili)root.toggleAttribute('data-rl-bili-dock',reserveRail);
 if(reserveRail){
   syncBiliSticky(true);
   const inner=document.querySelector('.right-container-inner')||side;
   const up=inner?.querySelector?.('.up-panel-container, .up-info-container, .up-info--right')||side?.querySelector?.('.up-panel-container, .up-info-container, .up-info--right');
   const host=up?.parentElement||inner||side;
   if(host){
     if(spacer.parentNode!==host||spacer.previousElementSibling!==up){
       if(up&&up.parentElement===host)host.insertBefore(spacer,up.nextSibling);
       else host.prepend(spacer);
     }
     const upBottom=up?.getBoundingClientRect?.().bottom;
     const reserve=Math.max(0,Math.round(h + (Number.isFinite(upBottom) ? Math.max(0,Math.min(top-upBottom,120)) : 0)));
     spacer.style.display='block';
     spacer.style.width='100%';
     spacer.style.height=reserve+'px';
     spacer.style.marginBottom='12px';
     spacer.style.minHeight=reserve+'px';
     spacer.style.pointerEvents='none';
   }
 }else if(open&&dock){
   if(spacer.parentNode!==side)side.prepend(spacer);
   spacer.style.height=(h+14)+'px';
   spacer.style.display='';
   spacer.style.width='';
   spacer.style.minHeight='';
   spacer.style.pointerEvents='';
   syncBiliSticky(false);
 }else{
   if(spacer.parentNode)spacer.remove();
   syncBiliSticky(false);
 }
 const pane=el('tools').style;
 pane.top=top+'px';pane.height=h+'px';pane.width=width+'px';
 pane.left=(dock?Math.round(sideBox.left):right-width)+'px';
 pane.borderRadius=dock?'8px':bili&&!full?'8px 0 0 8px':'0';
 pane.background=bili?'#1e1f20':'';
 pane.boxSizing='border-box';
 const videoWidth=Math.min(natural,available);
 const menu=el('launch').style;
 menu.top=Math.max(0,top+Math.min(36,h*.07))+'px';menu.left=Math.max(0,Math.min(right-46,left+videoWidth-42))+'px';
 const base= Math.min(innerHeight,top+h);
 const nativeTop=seekTop===null?base:Math.min(base,seekTop);
 const actions=el('actions');
 const actionsTop=Math.max(top+8,nativeTop-(actions.offsetHeight||44)-10);
 actions.style.left=(left+videoWidth/2)+'px';
 actions.style.top=actionsTop+'px';
 const captionLimit=!actions.hidden&&(actions.classList.contains('visible')||actions.contains(shadow.activeElement))?actionsTop-10:nativeTop-12;
 const stage=el('stage').style;
 stage.left=(left+videoWidth/2)+'px';
 stage.width=Math.max(100,videoWidth-88)+'px';
 const defaultEdge=Math.min(base-Math.min(90,Math.max(42,h*.15)),nativeTop-22);
 const captionEdge=Math.min(captionLimit,Math.max(top+Math.min(100,h*.6),defaultEdge-h*captionLift/100));
 stage.top=captionEdge+'px';
 stage.transform='translate(-50%,-100%)';
 const words=el('words');
 let size=Math.min(34,Math.max(17,videoWidth*.028))*captionScale/100;
 const limit=Math.min(h*.67,Math.max(70,captionEdge-top-22));
 const key=videoWidth+'|'+limit+'|'+(active?active.start+'-'+active.end:'')+'|'+words.textContent;
  if(subSizeCache?.key!==key&&!el('row').hidden){
    stage.setProperty('--rl-font',size+'px');
    const max=limit;let lo=11,hi=Math.floor(size),best=size;
    if(words.offsetHeight>max){best=11;while(lo<=hi){const mid=(lo+hi)>>1;stage.setProperty('--rl-font',mid+'px');if(words.offsetHeight<=max){best=mid;lo=mid+1}else hi=mid-1}}
    size=best;stage.setProperty('--rl-font',size+'px');subSizeCache={key,size};
  }
 if(notifyPlayer){
   notifyPlayer=false;
   if(yt&&window.dispatchEvent)window.dispatchEvent(new Event('resize'));
 }

 }
 const expand=on=>{
   folded=false;
   el('tools').hidden=!on;el('launch').hidden=on;
   if(!on){el('actions').hidden=true;restoreSize();if(source.kind==='bilibili'){spacer.remove();restoreBiliSticky();root.removeAttribute('data-rl-bili-dock')}}else if(lines.length)follow();
   draw();
   if(watch){notifyPlayer=true;schedule()}
   syncMonoState();
 };
 expand(false);
 openFromToolbar=el('launch').onclick=()=>folded?expand(true):setStudyEnabled(true);
 function fold(){
   folded=true;el('tools').hidden=true;el('launch').hidden=false;
   if(source.kind!=='youtube'||document.fullscreenElement)restoreSize();
   draw();notifyPlayer=true;schedule();syncMonoState();
 }
 el('x').onclick=()=>lines.length?fold():setStudyEnabled(false);
 enableExport=()=>{
   if(!folded&&el('tools').hidden)expand(true);
   if(!lines.length&&!subtitleLoader.loading)subtitleLoader.load();
 };

 const key=c=>'fav:'+source.key+':'+lang+':'+c.start+(target==='ja'?'':':'+target);
 const changed=(changes,area)=>{
 if(area!=='local')return;
 for(const [k,v] of Object.entries(changes))if(k.startsWith('fav:')){
   if(v.newValue){saved.add(k);library.set(k,v.newValue)}else{saved.delete(k);library.delete(k)}
 }
 if(mode==="favorites")renderList();else for(const [c,{fav}] of entries)fav.textContent=saved.has(key(c))?"★":"☆";star();
 };
 browser.storage.onChanged.addListener(changed);
 const modeKey='studyTranslationMode:'+source.kind;
 const langKey=source.kind==='bilibili'?'studyLang:bilibili':'studyLang';
 browser.storage.local.get(null).then(data=>{
 if(!displayEdited)applyDisplay(data.captionScale,data.captionLift);
 if(!apEdited)setAP(data.studyAutoPause);
 saved=new Set(Object.keys(data).filter(k=>k.startsWith('fav:')));
 library=new Map([...saved].map(k=>[k,data[k]]));
 if(mode==='favorites')renderList();
 const machineOption=el('translationMode').querySelector?.('[value="machine"]');
 if(machineOption)machineOption.textContent=source.kind!=='youtube'?'機械翻訳（要ローカルLibreTranslate）':'機械翻訳（YouTube）';
 if(!edited){el('target').value=data.studyTarget||'ja';el('lang').value=data[langKey]??(source.kind==='bilibili'?'zh-Hans':'en');translationMode=data[modeKey]||'auto';el('translationMode').value=translationMode}
 star();
 void autoStart();
 async function autoStart(){
   const adShowing=()=>source.kind==='youtube'&&!!document.getElementById('movie_player')?.matches('.ad-showing, .ad-interrupting');
   if(data[rlKey]===false||rlUserToggled)return;
   const allowed=await browser.runtime.sendMessage({type:'study-start'}).catch(()=>null);
   if(!allowed?.enabled||rlUserToggled||edited||!root.isConnected)return;
   expand(true);
   const limit=Date.now()+15000;
   while(!video()?.readyState&&Date.now()<limit&&root.isConnected&&!edited&&!rlUserToggled)await new Promise(r=>setTimeout(r,250));
   while(adShowing()&&root.isConnected&&!edited&&!rlUserToggled&&identifySource(location.href)?.key===source.key)await new Promise(r=>setTimeout(r,250));
   if(!rlUserToggled&&!edited&&root.isConnected&&(folded||!el('tools').hidden)&&identifySource(location.href)?.key===source.key&&!adShowing())await subtitleLoader.load();
 }
 });
 function star(){
 const yes=active&&saved.has(key(active));
 el('save').textContent=yes?'★':'☆';
 el('save').setAttribute('aria-pressed',String(!!yes));
 el('save').title=yes?'保存済み':'お気に入りに保存';
 }
 function mount(){(document.fullscreenElement||document.body).append(root)}
 mount();
 let raf=0,lastLayout=0,queuedAt=0;
 el('actions').addEventListener('focusin',schedule);
 el('actions').addEventListener('focusout',schedule);
 const ro=typeof ResizeObserver==='function'?new ResizeObserver(schedule):null;
 function schedule(){
   if(raf)return;
   if(typeof requestAnimationFrame!=='function'){refresh();return}
   queuedAt=Date.now();
   raf=requestAnimationFrame(refresh);
 }
 function refresh(){
 raf=0;
 lastLayout=Date.now();
 const v=video();
 if(!v||!root.isConnected)return;
 if(root.parentNode!==(document.fullscreenElement||document.body))mount();
 if(biliMiniSuspended(v)){ suspendBiliMini(); return; }
 const returning=biliMiniLast;
 biliMiniLast=false;
 const r=v.getBoundingClientRect();
 root.style.display=r&&r.width&&r.bottom>0&&r.top<innerHeight?'block':'none';
 updateControls(v,false);
 if(r)layout(v);
 if(returning){draw();follow()}
 }
 function observe(v){
 ro?.disconnect();
 if(!ro||!v)return;
 ro.observe(v);
 const p=v.closest('#movie_player');if(p){ro.observe(p);if(p.parentElement)ro.observe(p.parentElement)}
 }
 window.addEventListener('resize',schedule);
 window.addEventListener('scroll',schedule,{passive:true});
 document.addEventListener('fullscreenchange',schedule);
 const timer=setInterval(()=>{
 if(!root.isConnected||identifySource(location.href)?.key!==source.key){if(holdTimer)clearTimeout(holdTimer);restoreSize();spacer.remove();restoreBiliSticky();cleanupMono();clearInterval(timer);clearInterval(boundaryTimer);document.removeEventListener('pointermove',wake,true);window.removeEventListener('resize',schedule);window.removeEventListener('scroll',schedule);document.removeEventListener('fullscreenchange',schedule);if(typeof cancelAnimationFrame==='function'&&raf)cancelAnimationFrame(raf);ro?.disconnect();browser.storage.onChanged.removeListener(changed);root.remove();return}
 const v=video();
 if(!v){root.style.display='none';if(source.kind==='bilibili'){root.removeAttribute('data-rl-bili-dock');spacer.remove();restoreBiliSticky();restoreSize()}return}
 if(watch!==v){watch=v;lastTime=null;held=null;observe(v);schedule()}
 checkBoundary();
 if(raf&&Date.now()-queuedAt>=100){
   cancelAnimationFrame(raf);refresh();
 }else if(!ro||Date.now()-lastLayout>500)schedule();
 updateControls(v);
 const t=v.currentTime;
 const c=held??lines.findLast(c=>c.start<=t&&t<c.end)??null;
 const previous=c?null:lines.findLast(line=>line.start<=t)??null;
 if(active!==c||gapCue!==previous){
   const changed=active!==c;
   active=c;gapCue=previous;
   if(changed){draw();firstFrame=c?frame():null}
   follow();
 }
 },100);
 function draw(){
 if(active)el('line').replaceChildren(phraseDom(active.text,lang,el('ruby').checked));else el('line').replaceChildren();
 el('ja').textContent=active?.ja||'';
 const enabled=(folded||!el('tools').hidden) && lines.length>0;
 el('row').hidden=!enabled||!active;
 root.toggleAttribute('data-has-cues',enabled);
 if(source.kind==='bilibili')root.toggleAttribute('data-rl-bili-caption',!biliMiniSuspended(watch||video()) && enabled && !!active);
 star();
 if(watch&&active)schedule();
 }
 const nativeCueCache = new Map();
 // Firefox can throttle timers on video pages. Check visible UI on animation frames too.
 const ytSleep = ms => new Promise(resolve=>{
   const until=performance.now()+ms;
   let frame;
   const timer=setTimeout(done,ms);
   function done(){clearTimeout(timer);if(frame)cancelAnimationFrame(frame);resolve()}
   function tick(){if(performance.now()>=until)done();else frame=requestAnimationFrame(tick)}
   if(typeof requestAnimationFrame==='function')frame=requestAnimationFrame(tick);
 });
 async function ytWaitFor(pred, {timeout=8000, interval=120} = {}) {
   const start = Date.now();
   while (true) {
     if(!root.isConnected||!monoActive()||identifySource(location.href)?.key!==source.key)return null;
     const v = pred();
     if (v) return v;
     if(Date.now()-start>=timeout)return null;
     await ytSleep(interval);
   }
 }
 function ytVisible(el) {
   if (!el || !el.isConnected) return false;
   const r = el.getClientRects?.();
   if (!r || !r.length) return false;
   const style = getComputedStyle(el);
   return style.display !== 'none' && style.visibility !== 'hidden' && Number(style.opacity || 1) > 0.05;
 }
 function ytPanel() {
   const panels=[...document.querySelectorAll('ytd-engagement-panel-section-list-renderer')];
   return panels.find(p=>p.getAttribute('visibility')==='ENGAGEMENT_PANEL_VISIBILITY_EXPANDED' && p.querySelector('transcript-segment-view-model')) ||
     panels.find(p=>p.getAttribute('target-id')==='PAmodern_transcript_view');
 }
 function ytPanelRows(panel) {
   return panel ? Array.from(panel.querySelectorAll('transcript-segment-view-model')) : [];
 }
 function ytPanelOpen(panel = ytPanel()) {
   if (!panel) return false;
   const vis = panel.getAttribute('visibility');
   if (vis === 'ENGAGEMENT_PANEL_VISIBILITY_HIDDEN') return false;
   return ytPanelRows(panel).length > 0 && (vis==='ENGAGEMENT_PANEL_VISIBILITY_EXPANDED' || ytVisible(panel));
 }
 function ytMenuLanguage(el) {
   // YouTube sometimes lays out the label and value without a line break.
   const text=String(el?.innerText || el?.textContent || '').trim();
   return text.match(/^(?:言語|Language)\s*[:：]?\s*(.+)$/u)?.[1]?.trim() || '';
 }
 function ytFindButton(labels) {
   const all = Array.from(document.querySelectorAll('button,yt-button-shape button,[role="button"]'));
   return all.find(btn => labels.includes(String(btn?.innerText ?? btn?.textContent ?? '').trim())) || null;
 }
 function ytCurrent() {
   return source.kind==='youtube' && root.isConnected && monoActive() &&
     identifySource(location.href)?.key===source.key && !(video()?.closest('.ad-showing,.ad-interrupting'));
 }
 function ytReadRows() {
   return parseYtTranscriptRows(ytPanelRows(ytPanel()).map(row=>({
     time:row.querySelector('.ytwTranscriptSegmentViewModelTimestamp')?.textContent,
     text:row.querySelector('span[role="text"]')?.textContent
   })), video()?.duration);
 }
 async function ytStableRows(previous) {
   // A language change updates the menu before it replaces the old rows.
   const signature=rows=>JSON.stringify(rows.map(c=>[c.start,c.text]));
   const before=previous && signature(previous);
   return ytWaitFor(()=>{
     const cues=ytReadRows();
     return cues.length && (!before || signature(cues)!==before) ? cues : null;
   },{timeout:8000});
 }
 const ytSettings='button[aria-label="文字起こしの設定"],button[aria-label="Transcript settings"]';
 async function ytLanguageItem() {
  const button=ytPanel()?.querySelector(ytSettings);
  if (!button || !ytCurrent()) return null;
  button.click();
  const item=await ytWaitFor(()=>[...document.querySelectorAll('yt-transcript-settings-view-model yt-list-item-view-model')]
   .find(el=>ytMenuLanguage(el)),{timeout:3000});
  if(!item && ytCurrent()) ytPanel()?.querySelector(ytSettings)?.click();
  return item;
 }
 async function ytSwitchLanguage(item,labels,previous) {
  if (!item || !ytCurrent())return {cues:null,switched:false};
  item.click();
  const option=await ytWaitFor(()=>[...document.querySelectorAll('yt-sheet-view-model yt-list-item-view-model')]
   .find(el=>labels.includes(String(el.innerText || el.textContent).trim())),{timeout:2500});
  if (!option || !ytCurrent()){
   if(ytCurrent()) ytPanel()?.querySelector(ytSettings)?.click();
   return {cues:null,switched:false};
  }
  option.click();
  const cues=await ytStableRows(previous);
  return {cues,switched:true};
 }
 async function readYouTubeTranscript(language) {
   const desired=ytTranscriptLanguageLabels(language);
   if(!desired || !ytCurrent())throw Error('文字起こしを利用できません');
   if(nativeCueCache.has(language))return nativeCueCache.get(language);
   const wasOpen=ytPanelOpen();
   if(!wasOpen){
     const show=await ytWaitFor(()=>ytFindButton(['文字起こしを表示','Show transcript']));
     if(!show || !ytCurrent())throw Error('文字起こしが見つかりません');
     show.click();
   }
   let original=null,switched=false;
   try {
     if(!await ytWaitFor(()=>ytPanelOpen()))throw Error('文字起こしを開けません');
     const initial=await ytStableRows();
     if(!initial)throw Error('文字起こしが空です');
     const item=await ytLanguageItem();
     original=ytMenuLanguage(item);
     if(!original||!ytCurrent()){
      if(item && ytCurrent()) ytPanel()?.querySelector(ytSettings)?.click();
      throw Error('文字起こしの言語を確認できません');
     }
     const originalCode=['en','ja','zh-Hans','zh-Hant','ko','fr','es','de'].find(k=>ytTranscriptLanguageLabels(k).includes(original));
     if(originalCode)nativeCueCache.set(originalCode,initial);
     let cues=initial;
     if(!desired.includes(original)){
      const next=await ytSwitchLanguage(item,desired,initial);
      if(next?.switched) switched=true;
      if(!next?.cues)throw Error('指定言語の文字起こしがありません');
      cues=next.cues;
     } else {
      ytPanel()?.querySelector(ytSettings)?.click();
     }
     if(!ytCurrent())throw Error('動画が変わりました');
     nativeCueCache.set(language,cues);
     return cues;
   } finally {
     if(switched && original && ytCurrent()){
       try {
         const item=await ytLanguageItem();
         if(item && ytMenuLanguage(item)!==original)await ytSwitchLanguage(item,[original],ytReadRows());
         else if(item)ytPanel()?.querySelector(ytSettings)?.click();
       } catch {}
     }
     if(!wasOpen && root.isConnected && identifySource(location.href)?.key===source.key){
       ytPanel()?.querySelector('button[aria-label="閉じる"], button[aria-label="Close"]')?.click();
     }
   }
 }
 async function track(language,from='',forceTranslate=false){
  const canNative = () => !forceTranslate && ytCurrent() && (translationMode==='auto'||translationMode==='cc'||(translationMode==='machine'&&!from));
  try {
   const r=await browser.runtime.sendMessage({type:'study',language,from,forceTranslate,translationMode:from?translationMode:'cc'});
   const cues=(r.cues||parseCaptionDocument(r.text,r.format)).filter(c=>c.end>c.start&&c.text.trim());
   if(!cues.length)throw Error('字幕が空です');
   return cues;
  } catch (e) {
   if (!canNative()) throw e;
   try {
    return await readYouTubeTranscript(language);
   } catch {
    throw e;
   }
  }
 }
 const subtitleLoader=createLoader(fetchSubtitles,()=>root.isConnected);
 async function fetchSubtitles(id){
 
 edited=true;lang=el('lang').value;target=el('target').value;translationMode=el('translationMode').value;lines=[];active=null;held=null;gapCue=null;draw();info('字幕を取得中…');
 el('list').replaceChildren();entries.clear();
 try{
 await browser.storage.local.set({[langKey]:lang,studyTarget:target,[modeKey]:translationMode});
 const currentVideo=()=>id===subtitleLoader.revision&&root.isConnected&&identifySource(location.href)?.key===source.key;
 const orig=await retryTrack(()=>track(lang),currentVideo);
 orig.sort((a,b)=>a.start-b.start);lines=pair(orig,[]);renderList();draw();
 const local=translationMode==='machine'&&source.kind!=='youtube';
 async function translated(language){
   if(!local)return track(language,lang);
   const result=[];
   for(let i=0;i<orig.length;i+=16){
     if(!currentVideo())throw Error('動画が変わりました');
     const batch=orig.slice(i,i+16);
     info('機械翻訳中 '+i+' / '+orig.length);
     const texts=await browser.runtime.sendMessage({type:'local-translation',language,from:lang,texts:batch.map(c=>c.text)});
     if(!currentVideo())return [];
     result.push(...batch.map((c,j)=>({...c,text:texts[j]})));
     if(language===target){
       batch.forEach((c,j)=>{lines[i+j].ja=texts[j]});
       draw();
     }
   }
   return result;
 }
 let ja=[],failure='';
 if(target!=='off'){
   info('翻訳先の字幕を確認中…');
   try{
     if(target===lang)ja=orig;
     else if(local)ja=await translated(target);
     else ja=await retryTrack(async attempt=>{
       if(attempt)info('翻訳字幕を再取得中…');
       const force=attempt===2&&translationMode==='auto'&&source.kind==='youtube';
       const cues=await track(target,lang,force);
       if(!orig.some(c=>cues.some(j=>Math.min(c.end,j.end)-Math.max(c.start,j.start)>.15)))throw Error('字幕の時刻が一致しません');
       return cues;
     },currentVideo);
   }catch(err){failure=err.message}
 }
 if(!currentVideo())return;
 if(!local||target===lang){
   const paired=pair(orig,ja);
   lines.forEach((line,i)=>{line.ja=paired[i].ja});
 }
 draw();renderList();
 if(target!=='ja'&&(!local||target!=='off'&&!failure)){
   try{
     const jp=pair(orig,await translated('ja'));
     lines.forEach((line,i)=>line.japanese=jp[i].ja);
   }catch{}
 }
 if(!currentVideo())return;
 await fillContext();

 info(ja.length||target==='off'?'':'翻訳字幕を取得できません。'+(failure||'⚙ から言語を変更できます'));
 }catch(e){if(id===subtitleLoader.revision)info(e.message)}
 };
 el('line').onclick=()=>{if(active)seek(active)};
 el('ruby').onchange=()=>{draw();renderList()};
 el('lib').onclick=()=>browser.runtime.sendMessage({type:'library'});
 el('target').onchange=el('lang').onchange=el('translationMode').onchange=()=>{
   edited=true;
   if(subtitleLoader.loading){
     lines=[];active=null;gapCue=null;held=null;draw();renderList();info('字幕を切り替えています…');
   }
   return subtitleLoader.load();
 };
 let firstFrame=null;
 function frame(){
 const v=video();
 if(!v||v.mediaKeys||!v.videoWidth)return null;
 try{
 const canvas=document.createElement('canvas');canvas.width=480;canvas.height=Math.round(480*v.videoHeight/v.videoWidth);
 canvas.getContext('2d').drawImage(v,0,0,480,canvas.height);
 return canvas.toDataURL('image/jpeg',.78).split(',')[1];
 }catch{return null}
 }
 el('save').onclick=()=>save(active);
 function contextFor(c){
   const i=lines.findIndex(x=>x.start===c.start&&x.text===c.text);
   if(i<0)return {};
   const render=x=>x?phrase(x.text,lang,true):'';
   return {previous:render(lines[i-1]),next:render(lines[i+1]),html:render(lines[i]),
     japanese:target==='ja'?lines[i].ja:lines[i].japanese||''};
 }
 async function fillContext(){
   const existing=await browser.storage.local.get(lines.map(key));
   const updates={};
   for(const c of lines){
     const k=key(c),old=existing[k];
     if(!old||old.text!==c.text||old.end!==c.end)continue;
     if(old.previous!=null&&old.next!=null&&old.japanese)continue;
     const extra=contextFor(c);
     updates[k]={...old,...extra,japanese:old.japanese||extra.japanese||''};
   }
   if(Object.keys(updates).length)await browser.storage.local.set(updates);
 }
 async function save(c){
 if(!c||source.key!==identifySource(location.href)?.key)return;
 try{
 const ja=c.ja,k=key(c);if(saved.has(k))return;
 const item={...c,savedAt:Date.now(),ja,lang,target,url:source.url,title:document.title,...contextFor(c),images:[]};
 if(c===active)item.images=[...new Set([firstFrame,frame()].filter(Boolean))];
 await browser.storage.local.set({[k]:item});
 saved.add(k);if(entries.has(c))entries.get(c).fav.textContent='★';star();info('★ 保存しました • Anki ↗ で書き出し');
 }catch(e){expand(true);info(e.message)}
 };
}
})();
