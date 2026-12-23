import {plainText} from './source.mjs';
export function normalizeSentence(text) {
  return plainText(String(text).replace(/<rt\b[^>]*>[^]*?<\/rt>/gi,'')).normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu,'');
}
export function captionClock(value,tickRate=10000000,frameRate=30) {
  const s=String(value ?? '').trim();
  const unit=/^(\d+(?:\.\d+)?)(h|m|s|ms|t|f)$/.exec(s);
  if(unit) return Number(unit[1])*({h:3600,m:60,s:1,ms:.001,t:1/tickRate,f:1/frameRate}[unit[2]]);
  const clock=/^(?:(\d+):)?(\d{2}):(\d{2})(?:[.,](\d+))?$/.exec(s);
  return clock ? Number(clock[1]||0)*3600+Number(clock[2])*60+Number(clock[3])+Number(`0.${clock[4]||0}`) : null;
}
export function parseCaptionDocument(text,format='') {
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
export function matchCaption(row,cues) {
  const target=normalizeSentence(row.sentence || row.preview);
  if(!target)throw new Error('カードに字幕テキストがありません。');
  const candidates=[];
  for(let i=0;i<cues.length;i++) {
    let combined='';
    for(let n=0;n<3 && i+n<cues.length;n++) {
      if(n && cues[i+n].start-cues[i+n-1].end>1)break;
      combined+=normalizeSentence(cues[i+n].text);
      if(combined===target)candidates.push({index:i,start:cues[i].start,end:cues[i+n].end});
      if(combined.length>=target.length)break;
    }
  }
  if(!candidates.length)throw new Error('動画の字幕に一致するセリフが見つかりません。字幕言語または時刻を確認してください。');
  let choice;
  if(candidates.length===1)choice=candidates[0];
  else {
    const hint=row.subtitleIndex;
    const near=hint==null?[]:candidates.filter(c=>Math.abs(c.index-hint)<=1);
    if(near.length===1)choice=near[0];
    else {
      const context=(row.context ?? '').split('\n').map(normalizeSentence).filter(Boolean);
      const pos=context.indexOf(target),before=pos>0?context[pos-1]:null,after=pos>=0?context[pos+1]:null;
      const aligned=candidates.filter(c=>(before && normalizeSentence(cues[c.index-1]?.text??'')===before) || (after && normalizeSentence(cues[c.index+1]?.text??'')===after));
      if(aligned.length===1)choice=aligned[0];
    }
  }
  if(!choice)throw new Error('同じセリフが複数あり、場面を特定できません。時刻を入力してください。');
  if(choice.end-choice.start>120)throw new Error('一致した字幕が120秒を超えています。');
  return {start:choice.start,end:choice.end};
}
export function automaticPlan(rows,changed=new Map()) {
  const groups=new Map(),blocked=[];
  for(const row of rows) {
    if(changed.has(row.id)||/^\[sound:lr_original_[0-9]+_[a-f0-9]+\.wav\]$/.test(row.fields?.[row.fieldIndex]??''))continue;
    let reason='';
    if(row.hasTemplateTts)reason='ノート型テンプレート内のTTSは未対応です。';
    else if(!row.url)reason='動画IDがありません。';
    else if(row.fieldIndex<0 || row.audioIndex<0)reason='置き換える音声を選択してください。';
    else if((row.start==null || row.end==null || row.start==='' || row.end==='') && !row.sentence)reason='字幕または時刻がありません。';
    if(reason){blocked.push({row,reason});continue;}
    const key=`${row.url}|${row.language||''}`;
    if(!groups.has(key))groups.set(key,{url:row.url,language:row.language||'',rows:[]});
    groups.get(key).rows.push(row);
  }
  return {groups:[...groups.values()],blocked,count:[...groups.values()].reduce((sum,g)=>sum+g.rows.length,0)};
}
