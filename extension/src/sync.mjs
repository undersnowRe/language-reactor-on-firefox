import {files,bytes,parse} from './backup-files.mjs';
import {digest,audioName} from './backup-audio.mjs';
import {getClip,putClip} from './store.mjs';
import {identifySource} from './source.mjs';
const local=browser.storage.local;
const pattern=/^state-([0-9a-f-]{36})-(\d{8})\.json$/;
const setting=/^study(?:Lang|Target|AutoPause|TranslationMode:(?:youtube|netflix|bilibili))$/;
export const relevant=k=>setting.test(k)||/^(?:question:|exported:)?fav:/.test(k);
const today=()=>new Date().toISOString().slice(0,10).replaceAll('-','');
const fail=()=>{throw Error('バックアップのデータ形式が不正です。上書きを中止しました')};
function check(k,v){
 if(!relevant(k))fail();
 if(v===null)return;
 if(k.startsWith('fav:')){
   if(!v||typeof v.text!=='string'||!identifySource(v.url)||!['zh-Hans','zh-Hant','en'].includes(v.lang)||
      !Number.isFinite(v.start)||!Number.isFinite(v.end)||v.end<=v.start)fail();
   if(v.target&&!['ja','zh-Hans','zh-Hant','en','de','fr','ko','es','off'].includes(v.target))fail();
   for(const t of [v.html,v.previous,v.next])if(t!=null&&(typeof t!=='string'||/[<]/.test(t.replace(/<\/?(?:ruby|rt)>/g,''))))fail();
   if(v.images&&(!Array.isArray(v.images)||v.images.some(i=>typeof i!=='string'||/[^A-Za-z0-9+/=]/.test(i))))fail();
 }else if(!['boolean','number','string'].includes(typeof v))fail();
}
function unpack(data,id){
 const s=parse(data);
 if(s.id!==id||s.version!==1||!Array.isArray(s.rows))fail();
 for(const [k,v,t,d] of s.rows){
   check(k,v);
   if(!Number.isSafeInteger(t)||t>Date.now()+86400000||typeof d!=='string')fail();
 }
 return s.rows;
}
export function merge(map,rows){
 for(const r of rows){
   const p=map.get(r[0]);
   if(!p||r[2]>p[2]||r[2]===p[2]&&r[3]>p[3])map.set(r[0],r);
 }
}
export async function sync(config,restore){
 const io=await files(config),id=config.id,device=config.device;
 const key='rlIndex:'+id;
 const all=await local.get(null),index=all[key]||{},map=new Map(),now=Date.now();
 const names=[...io.names].filter(n=>pattern.test(n)).sort((a,b)=>b.localeCompare(a));
 const own='state-'+device+'-'+today()+'.json';
 const latest=new Map();
 for(const name of names){
   const owner=pattern.exec(name)[1];
   if(!latest.has(owner))latest.set(owner,name);
 }
 if(restore&&!names.includes(restore))fail();
 for(const k of new Set([...Object.keys(all).filter(relevant),...Object.keys(index)])){
   const v=all[k]??null,prev=index[k],hash=await digest(v);
   check(k,v);
   const same=prev?.hash===hash;
   const t=same?prev.t:prev?Math.max(prev.t+1,now):v?.savedAt||(all[key]?now:1);
   map.set(k,[k,v,t,same?prev.d:device]);
 }
 let old;
 for(const name of latest.values()){
   const rows=unpack(await io.read(name),id);
   if(name===own)old=rows;
   merge(map,rows);
 }
 if(restore)for(const [k,v] of unpack(await io.read(restore),id)){
   if(v!==null)map.set(k,[k,v,Math.max(now,(map.get(k)?.[2]||0)+1),device]);
 }
 const rows=[...map.values()].sort((a,b)=>a[0]<b[0]?-1:a[0]>b[0]?1:0);
 const outgoing=[];
 const next={},updates={},removals=[],audio=new Set();
 for(const [k,incoming,t,d] of rows){
   let v=incoming;
   if(v&&k.startsWith('fav:')){
     const localImages=all[k]?.images||[];
     if(config.images===false||(!v.images?.length&&localImages.length))v={...v,images:localImages};
   }
   const publish=v&&k.startsWith('fav:')&&config.images===false?{...v,images:[]}:v;
   outgoing.push([k,publish,t,d]);
   const hash=await digest(v);
   next[k]={hash,t,d};
   if(hash!==await digest(all[k]??null)){
     if(v===null)removals.push(k);else updates[k]=v;
   }
   if(v&&k.startsWith('fav:'))audio.add(await audioName(v));
 }
 const current=await local.get(null);
 if(JSON.stringify(current.rlConfig)!==JSON.stringify(config))throw Error('保存先を変更しました。再同期してください');
 for(const k of Object.keys(next))if(JSON.stringify(current[k])!==JSON.stringify(all[k]))throw Error('編集中のため次回再試行します');
 if(removals.length)await local.remove(removals);
 await local.set({...updates,[key]:next});
 if(JSON.stringify(outgoing)!==JSON.stringify(old))await io.write(own,bytes({id,version:1,rows:outgoing}));
 if(config.audio)for(const name of audio){
   if(io.names.has(name))continue;
   const clip=await getClip(name);
   if(clip?.blob)await io.write(name,new Uint8Array(await clip.blob.arrayBuffer()));
 }
 const previous=names.filter(n=>n.startsWith('state-'+device+'-')&&n!==own);
 for(const name of previous.slice(6))await io.remove(name);
 return {time:Date.now(),count:audio.size,clips:[...audio].filter(n=>io.names.has(n)).length,
   history:[own,...names.filter(n=>n!==own&&!previous.slice(6).includes(n))].sort((a,b)=>b.slice(-13).localeCompare(a.slice(-13)))};
}
export async function retrieve(c,name){
 if(!c?.backend||!c.audio||!/^audio-[0-9a-f]{64}\.wav$/.test(name))return false;
 const io=await files(c);
 if(!io.names.has(name))return false;
 const data=await io.read(name);
 if(data.length<=44||String.fromCharCode(...data.slice(0,4))!=='RIFF'||String.fromCharCode(...data.slice(8,12))!=='WAVE')fail();
 await putClip(name,{blob:new Blob([data],{type:'audio/wav'})});
 return true;
}
