import {watchFrames,hideControls} from './src/frames.mjs';
import {frameArea} from './src/pictures.mjs';
import './src/backup-worker.mjs';
import {identifySource,validateSegment} from './src/source.mjs';
import {readBilibiliTrack, parseBilibiliSubtitleBody} from './src/bilibili.mjs';
import {readBilibiliNativeSubtitle} from './src/bili-native.mjs';
import {playerOperation} from './src/player.mjs';
import {mediaMetadata} from './src/metadata.mjs';
let creating, busy=false, currentJob=null, cancelled=false, autoSession=null;
const PREBUFFER_MS=250, OUTPUT_TAIL_MS=550;
const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
import {encodeWav,trimSamples} from './src/audio.mjs';
import {putClip} from './src/store.mjs';
import {validateLoopbackSegments,createRecorderClient,cueFrameBounds,readCuePcm,isSilentClip} from './src/loopback.mjs';

async function captureAudio(type){
  const key='__lrFirefoxRecorder';
  let state=globalThis[key];
  try {
    if(type==='abort'){state?.close();return {}}
    if(type==='finish'){
      if(!state)throw Error('録音が終了しています');
      if(state.recorder.state==='recording')state.recorder.stop();
      const bytes=await Promise.race([state.done,new Promise((_,reject)=>setTimeout(()=>reject(Error('録音の確定がタイムアウトしました')),5000))]);
      state.close();
      if(!bytes?.byteLength)throw Error(state.failure||'録音データが空です');
      return {bytes};
    }
    state?.close();
    state=null;
    const area=v=>v.getBoundingClientRect().width*v.getBoundingClientRect().height;
    const pickVideo=()=>{
      const preferred=[...document.querySelectorAll('.watch-video video, #movie_player video')];
      const pool=preferred.length?preferred:[...document.querySelectorAll('video')];
      return pool.filter(v=>v.readyState>=2).sort((a,b)=>area(b)-area(a))[0];
    };
    const readyDeadline=Date.now()+4000;
    let video=pickVideo();
    while(!video && Date.now()<readyDeadline){
      await new Promise(r=>setTimeout(r,150));
      video=pickVideo();
    }
    if(!video)throw Error('動画の準備がタイムアウトしました。録音できません。');
    if(!video.captureStream && !video.mozCaptureStream)throw Error('この動画では captureStream を利用できないため録音できません。');
    let stream;
    try{stream=(video.captureStream??video.mozCaptureStream).call(video)}
    catch(e){
      if(['SecurityError','NotAllowedError'].includes(e.name))throw Error('Firefoxが録音を拒否しました（'+e.name+'）');
      if(e.name==='NotSupportedError'&&/EME-protected/i.test(e.message))throw Error('Firefoxが録音を拒否しました。EMEで保護された動画の音声は取得できません（NotSupportedError）。');
      throw Error('captureStream: '+e.name+' '+e.message);
    }
    let timer,recorder;
    state=globalThis[key]={close(){
      clearTimeout(timer);
      if(recorder?.state==='recording')recorder.stop();
      stream.getTracks().forEach(t=>t.stop());
      if(globalThis[key]===state)delete globalThis[key];
    }};
    timer=setTimeout(state.close,155000);
    const deadline=Date.now()+2000;
    while(!stream.getAudioTracks().length && Date.now()<deadline)await new Promise(r=>setTimeout(r,50));
    const tracks=stream.getAudioTracks().filter(t=>t.readyState==='live');
    if(!tracks.length)throw Error('再生できる音声トラックがありません。');
    const mimeType=['audio/ogg;codecs=opus','audio/webm;codecs=opus'].find(t=>MediaRecorder.isTypeSupported(t));
    recorder=state.recorder=new MediaRecorder(new MediaStream([tracks[0]]),mimeType?{mimeType}:{});
    state.done=new Promise(resolve=>{
      const pieces=[];
      recorder.ondataavailable=e=>{if(e.data.size)pieces.push(e.data)};
      recorder.onerror=e=>{state.failure=e.error?.message||'録音エラー';resolve(null)};
      recorder.onstop=()=>new Blob(pieces,{type:recorder.mimeType}).arrayBuffer().then(resolve,()=>resolve(null));
    });
    await new Promise((resolve,reject)=>{
      const startTimer=setTimeout(()=>reject(Error('録音の開始がタイムアウトしました')),3000);
      recorder.addEventListener('start',()=>{clearTimeout(startTimer);resolve()},{once:true});
      recorder.addEventListener('error',e=>{clearTimeout(startTimer);reject(Error(e.error?.message||'録音エラー'))},{once:true});
      try{recorder.start()}catch(e){clearTimeout(startTimer);reject(e)}
    });
    return {};
  } catch(e){state?.close();return {error:e.message}}
}
async function record(type,data){
  if(type==='status'){
    const {source}=await browser.storage.session.get('source');
    const tab=source && await browser.tabs.get(source.tabId).catch(()=>null);
    return {connected:!!tab && identifySource(tab.url)?.key===identifySource(source.url)?.key,tabId:tab?.id};
  }
  if(!currentJob || currentJob.loopback)return {};
  const [{result}]=await browser.scripting.executeScript({target:{tabId:currentJob.tabId},func:captureAudio,args:[type]});
  if(!result || result.error)throw Error(result?.error || '録音に失敗しました');
  if(type!=='finish')return {};
  const decoder=new OfflineAudioContext(1,1,48000);
  const audio=await decoder.decodeAudioData(result.bytes);
  const rate=audio.sampleRate;
  const mono=new Float32Array(audio.length);
  for(let channel=0;channel<audio.numberOfChannels;channel++){
    const input=audio.getChannelData(channel);
    for(let i=0;i<mono.length;i++)mono[i]+=input[i]/audio.numberOfChannels;
  }
  const chunks=[mono];
  const duration=(data.ended-data.started)/1000;
  const recorded=chunks.reduce((n,c)=>n+c.length,0)/rate;
  const offset=Math.max(0,recorded-duration-.1);
  const available=recorded-offset;
  if(available<duration-.04)throw Error('録音不足 '+available.toFixed(2)+'秒 / 再生 '+duration.toFixed(2)+'秒');
  const samples=trimSamples(chunks,rate,offset,Math.min(available,duration+.3));
  if(samples.length/rate<Math.max(.1,duration-.2))throw Error('録音が短すぎます。');
  const wav=encodeWav(samples,rate);
  if(wav.rms<.0001 || wav.peak<.001)throw Error('無音のため元の音声を保持しました。');
  await putClip(data.jobId,{blob:new Blob([wav.bytes],{type:'audio/wav'}),duration:wav.duration,rms:wav.rms});
  return {jobId:data.jobId,duration:wav.duration,rms:wav.rms};
}
async function player(tabId,operation,data) {
  const tab=await browser.tabs.get(tabId);
  const world=identifySource(tab.url)?.kind==='netflix'?'MAIN':'ISOLATED';
  if(operation==='prepare')await browser.scripting.executeScript({target:{tabId},world,files:['cue.js']});
  const result=await browser.scripting.executeScript({target:{tabId},world,func:playerOperation,args:[operation,data ?? {}]});
  const first=result[0];
  if (!first || first.result==null) throw new Error('動画操作に失敗しました。タブを再接続してください。');
  if (first.result.error) throw new Error(first.result.error);
  return first.result;
}
async function panel() {
  const {panelTabId}=await browser.storage.session.get('panelTabId');
  const contexts=(await browser.tabs.query({})).filter(t=>t.url===browser.runtime.getURL('panel.html')).map(t=>({tabId:t.id}));
  const existing=contexts.find(c=>c.tabId===panelTabId) ?? contexts[0];
  if (existing) {
    try {const tab=await browser.tabs.update(existing.tabId,{active:true});await browser.windows.update(tab.windowId,{focused:true});return;} catch {}
  }
  const tab=await browser.tabs.create({url:'panel.html'});
  await browser.storage.session.set({panelTabId:tab.id});
}
async function panelAlive(tabId){
  if(!Number.isInteger(tabId)) return true;
  try {await browser.tabs.get(tabId);return true;} catch {return false;}
}
async function releaseHost(session,recorder=session?.recorder){
  if(session && session.recorder===recorder) session.recorder=null;
  if(recorder) await recorder.abort().catch(()=>{});
}
async function openRecorder(session){
  if(session?.recorder && !session.recorder.closed) return session.recorder;
  let port;
  try {port=browser.runtime.connectNative('rl_study.recorder');}
  catch(e){throw new Error('RL Recorder に接続できません。インストールとネイティブメッセージングの許可を確認してください。'+(e?.message?' ('+e.message+')':''));}
  const recorder=createRecorderClient(port);
  if(session) session.recorder=recorder;
  return recorder;
}
async function resetHost(recorder){
  if(!recorder || recorder.closed) return false;
  try {const reply=await recorder.request('reset');return reply?.ok===true;}
  catch {return false;}
}
async function waitForPlayable(tabId,key,guard){
  const deadline=Date.now()+20000;
  let last='動画の準備ができていません';
  while(Date.now()<deadline){
    await guard();
    const tab=await browser.tabs.get(tabId).catch(()=>null);
    if(!tab) throw new Error('動画タブが閉じられました。');
    if(identifySource(tab.url)?.key===key){
      try {
        const result=await browser.scripting.executeScript({target:{tabId},world:'MAIN',func:mediaMetadata,args:['probe','']});
        if(result[0]?.result?.ready) return tab;
        last=result[0]?.error?.message||result[0]?.result?.error||last;
      } catch(e) {last=e.message;}
    } else last='動画URLが一致しません';
    await wait(300);
  }
  throw new Error('動画準備でタイムアウト • '+last);
}
async function preparePlayable(tabId,key,start,end,guard){
  let last;
  for(let attempt=0;attempt<3;attempt++){
    await waitForPlayable(tabId,key,guard);
    try {return await player(tabId,'prepare',{start,end,loopback:true});}
    catch(e){
      last=e;
      if(!/動画が見つかりません|動画プレイヤー|準備|切り替|接続が切れ|タイムアウト/.test(e?.message||'')) throw e;
      await wait(350);
    }
  }
  throw last;
}
browser.action.onClicked.addListener(async tab=> {
  if (busy || autoSession) {await panel();return;}
  try {
    if (identifySource(tab.url)) {
      await browser.storage.session.set({source:{tabId:tab.id,url:tab.url,title:tab.title},connectionError:null});
      await browser.action.setBadgeText({text:'ON'});
      await browser.action.setBadgeBackgroundColor({color:'#167764'});
      if(await browser.tabs.sendMessage(tab.id,{type:'toggle'}).catch(()=>false))return;
    }
  } catch(e) {
    await browser.storage.session.set({source:null,connectionError:e.message});
    await browser.action.setBadgeText({text:'!'});
  }
  await panel();
});
async function loopbackAll(message,sender){
  if (busy) throw new Error('別の取得が進行中です。');
  const segments=validateLoopbackSegments(message.segments, validateSegment);
  const offsetMs=message.offsetMs === undefined ? 0 : message.offsetMs;
  if (!Number.isFinite(offsetMs) || offsetMs < -500 || offsetMs > 500) throw new Error('WASAPI同期調整は -500〜500 ミリ秒の範囲で指定してください。');
  const padding=message.padding??0;
  if(!Number.isFinite(padding)||padding<0||padding>2)throw Error('延長時間は0〜2秒で指定してください');
  const shots=segments.map((s,i)=>({...s,snapshot:message.segments[i].snapshot===true}));
  const session=autoSession;
  const panelTabId=session?.panelTabId ?? sender?.tab?.id;
  const {source}=await browser.storage.session.get('source');
  const tabId=session?.tabId ?? source?.tabId;
  if (!Number.isInteger(tabId)) throw new Error('動画を開いて拡張機能ボタンで接続してください。');
  let tab=await browser.tabs.get(tabId).catch(()=>null);
  if (!tab) throw new Error('動画タブを取得できません。書き出しをやり直してください。');
  if (identifySource(tab.url)?.key!==segments[0].key) throw new Error('接続中の動画がカードのURLと一致しません。該当する動画で再接続してください。');
  if (!session) {
    const status=await record('status');
    if (!status.connected || status.tabId!==tab.id) throw new Error('音声の接続が切れました。動画タブで拡張機能を押し直してください。');
  }
  const permitted=await browser.permissions.contains({permissions:['nativeMessaging']}).catch(()=>false);
  if (!permitted) throw new Error('PC全体の音声取得には nativeMessaging の許可が必要です。書き出し画面の「PC全体の音声（WASAPI）」を有効にして許可してください。');
  const jobIds=segments.map(()=>crypto.randomUUID());
  let lastEnd=-Infinity;
  for (const segment of segments) if (segment.end>lastEnd) lastEnd=segment.end;
  if(busy || (session && (session!==autoSession || cancelled))) throw Error('取得が停止したか別の録音が進行中です。');
  const job={tabId:tab.id,loopback:true,abortHost:null};
  busy=true;cancelled=false;currentJob=job;
  const check=()=>{if(cancelled) throw new Error('取得を停止しました。');};
  const guard=async()=>{
    check();
    if(session && autoSession!==session) throw new Error('取得を停止しました。');
    if(panelTabId && !(await panelAlive(panelTabId))){cancelled=true;throw new Error('取得を停止しました。');}
  };
  let stage='タブの切り替え';
  let results=segments.map(()=>({error:'取得を完了できませんでした。'}));
  let restoreControls,recorder=null,keepHost=false,hostFailure=false,priorBadge='',priorTabMuted=false,tabMuteKnown=false;
  try {
    await guard();
    priorBadge=await browser.action.getBadgeText({}).catch(()=> '');
    await browser.action.setBadgeText({text:'REC'});
    await browser.tabs.update(tab.id,{active:true});
    await browser.windows.update(tab.windowId,{focused:true});
    await guard();
    stage='開始時刻への移動';
    // One capture for the whole group: exact first start through exact last end.
    const prepared=await preparePlayable(tab.id,segments[0].key,segments[0].start,lastEnd+padding,guard);
    for(const s of segments)s.end=Math.min(s.end+padding,prepared?.end??Infinity);
    const shoot=shots.some(s=>s.snapshot)&&session?.panelTabId===sender?.tab?.id&&!!session&&
      await browser.permissions.contains({origins:['<all_urls>']}).catch(()=>false);
    await guard();
    if(shoot)restoreControls=await hideControls(tab.id,segments[0].kind).catch(()=>null);
    stage='録音の準備';
    const tabState=await browser.tabs.get(tab.id);
    priorTabMuted=Boolean(tabState.mutedInfo?.muted);
    tabMuteKnown=true;
    recorder=await openRecorder(session);
    job.abortHost=()=>recorder.abort();
    let started;
    try {started=await recorder.request('start');}
    catch(e){hostFailure=true;throw new Error('録音ホストを開始できません。RL Recorder のインストールと許可を確認してください。('+e.message+')');}
    if(!Number.isFinite(started.epochMs) || !Number.isFinite(started.rate) || started.rate<=0) {hostFailure=true;throw new Error('録音ホストの開始情報が不正です。');}
    await guard();
    // The host is recording before playback starts; keep a short prebuffer.
    await browser.tabs.update(tab.id,{muted:false});
    await wait(Math.max(PREBUFFER_MS,50-offsetMs));
    await guard();
    stage='動画再生';
    const controller=new AbortController();
    const pictures=restoreControls?watchFrames(tab.id,shots,controller.signal).catch(()=>[]):Promise.resolve([]);
    let played;
    try{played=await player(tab.id,'play')}finally{controller.abort()}
    
    check();
    if(!Number.isFinite(played.started) || !Number.isFinite(played.startMedia) || !Number.isFinite(played.ended) || !Number.isFinite(played.endMedia))
      throw new Error('再生開始・停止時刻を確認できません。');
    const timing={epochMs:started.epochMs,rate:started.rate,started:played.started+offsetMs,startMedia:played.startMedia,ended:played.ended,endMedia:played.endMedia};
    // AP has paused at the group end; keep capturing for output latency.
    await wait(Math.max(0,played.ended+OUTPUT_TAIL_MS-Date.now()));
    check();
    stage='録音の停止';
    let stopped;
    try {stopped=await recorder.request('stop');}
    catch(e){hostFailure=true;throw e;}
    const images=shoot?await Promise.race([pictures,wait(650).then(()=>[])]):[];
    if(!Number.isInteger(stopped.frames) || stopped.frames<0) {hostFailure=true;throw new Error('録音ホストの停止情報が不正です。');}
    check();
    stage='音声の切り出し';
    results=segments.map(()=>({error:'音声を切り出せませんでした。'}));
    for(let i=0;i<segments.length;i++) {
      try {
        await guard();
        const {startFrame,frames}=cueFrameBounds(segments[i],timing);
        if(startFrame<0) throw new Error('録音の開始位置が不足しています。もう一度取得してください。');
        if(startFrame+frames>stopped.frames) throw new Error('録音が途中で終了しました。もう一度取得してください。');
        const pcm=await readCuePcm(recorder,startFrame,frames,stopped.frames);
        await guard();
        const wav=encodeWav(pcm,timing.rate);
        if(isSilentClip(wav)) throw new Error('無音のため元の音声を保持しました。');
        await putClip(jobIds[i],{blob:new Blob([wav.bytes],{type:'audio/wav'}),duration:wav.duration,rms:wav.rms});
        results[i]={jobId:jobIds[i],duration:wav.duration,rms:wav.rms,images:images[i]||[]};
      } catch(e) {
        hostFailure ||= recorder.closed;
        results[i]={error:cancelled?'取得を停止しました。':e.message};
        if(cancelled) break;
      }
    }
    if(cancelled) {
      for(let i=0;i<results.length;i++) if(!results[i].jobId) results[i]={error:'取得を停止しました。'};
      throw new Error('取得を停止しました。');
    }
    // All reads are complete. Reset keeps the same native host ready for the next group.
    if(hostFailure) await releaseHost(session,recorder);
    else if(session) keepHost=await resetHost(recorder);
    if(!keepHost && recorder) await releaseHost(session,recorder);
    recorder=null;
    return {results};
  } catch(e) {
    hostFailure=true;
    const text=cancelled?'取得を停止しました。':stage+' • '+(e?.message||String(e));
    results=results.map(r=>r.jobId?r:{error:text});
    return {results};
  } finally {
    await restoreControls?.().catch(()=>{});
    if(!keepHost) {
      if(recorder) await releaseHost(session,recorder);
      else if(hostFailure && session?.recorder) await releaseHost(session);
    }
    await player(tab.id,'restore').catch(()=>{});
    if(tabMuteKnown) await browser.tabs.update(tab.id,{muted:priorTabMuted}).catch(()=>{});
    if(currentJob===job) currentJob=null;
    busy=false;
    await browser.action.setBadgeText({text:cancelled || (session && session!==autoSession) ? "" : priorBadge}).catch(()=>{});
  }
}
async function handle(message,sender) {
  if(message.type==='enable-export-subtitles'){
    const {studyTabId,source}=await browser.storage.session.get(['studyTabId','source']);
    const tabs=(await browser.tabs.query({currentWindow:true})).filter(t=>t.id!==autoSession?.tabId&&t.url&&identifySource(t.url));
    const tab=tabs.find(t=>t.id===studyTabId)||tabs.find(t=>t.id===source?.tabId)||tabs.sort((a,b)=>b.lastAccessed-a.lastAccessed)[0];
    if(tab)await browser.tabs.sendMessage(tab.id,{type:message.type});
    return {enabled:!!tab};
  }
  if(message.type==='picture'){
    const session=autoSession;
    if(!session||session.id!==message.sessionId||session.panelTabId!==sender.tab?.id||busy||cancelled)throw Error('画像取得を停止しました');
    const {tabId}=session;
    const cue=validateSegment(message.segment);
    const guard=async()=>{
      const tab=await browser.tabs.get(tabId);
      if(cancelled||session!==autoSession||!tab.active||identifySource(tab.url)?.key!==cue.key)throw Error('対象の動画タブを確認できません');
    };
    await guard();
    if(!await browser.permissions.contains({origins:['<all_urls>']}))throw Error('タブ撮影の許可がありません');
    if(busy||cancelled||session!==autoSession)throw Error('画像取得を停止しました');
    let cleanup;
    const edge=Math.min(.04,(cue.end-cue.start)*.1);
    const point=message.second?cue.end-edge:cue.start+edge;
    busy=true;currentJob={tabId,loopback:true};
    try{
      await preparePlayable(tabId,cue.key,point,cue.end,guard);
      cleanup=await hideControls(tabId,cue.kind);
      await wait(200);
      await guard();
      const [{result:rect}]=await browser.scripting.executeScript({target:{tabId},world:cue.kind==='netflix'?'MAIN':'ISOLATED',func:frameArea});
      if(!rect)throw Error('映像の表示を確認できません');
      await guard();
      const image=await browser.tabs.captureTab(tabId,{rect,format:'jpeg',quality:90,scale:Math.min(1,640/rect.width)});
      await guard();
      return {image};
    }finally{
      await cleanup?.().catch(()=>{});
      await player(tabId,'restore').catch(()=>{});
      currentJob=null;busy=false;
    }
  }

  if(message.type==='auto-start') {
    if(busy || autoSession)throw new Error('コンバートが進行中です。');
    cancelled=false;
    autoSession={id:crypto.randomUUID(),tabId:null,panelTabId:sender?.tab?.id,recorder:null};
    try {
      
      const tab=await browser.tabs.create({url:'about:blank',active:false});
      autoSession.tabId=tab.id;
      const deadline=Date.now()+15000;
      while(Date.now()<deadline) {if((await browser.tabs.get(tab.id)).status==='complete')break;await new Promise(r=>setTimeout(r,150));}
      if(cancelled)throw new Error('コンバートを停止しました。');
      return {sessionId:autoSession.id,tabId:tab.id};
    } catch(error) {
      const session=autoSession;
      await releaseHost(session).catch(()=>{});
      await record('disconnect').catch(()=>{});
      if(session?.tabId)await browser.tabs.remove(session.tabId).catch(()=>{});
      if(autoSession===session)autoSession=null;throw error;
    }
  }
  if(message.type==='auto-ready') {
    if(!autoSession || message.sessionId!==autoSession.id || cancelled)throw new Error('自動取得が停止しました。');
    autoSession.panelRecorderReady=true;
    return {};

  }
  if(message.type==='auto-open') {
    if(!autoSession || message.sessionId!==autoSession.id)throw new Error('自動取得のセッションがありません。');
    const source=identifySource(message.url);if(!source)throw new Error('対応外の動画URLです。');
    const tabId=autoSession.tabId;
    if(cancelled)throw new Error('コンバートを停止しました。');
    const current=await browser.tabs.get(tabId);
    if(identifySource(current.url)?.key!==source.key) {
      await browser.scripting.executeScript({target:{tabId},world:'MAIN',func:mediaMetadata,args:['restore']}).catch(()=>{});
      await browser.tabs.update(tabId,{url:source.url,active:true});
    }
    const deadline=Date.now()+50000;let ready=false,lastReason='';
    while(Date.now()<deadline) {
      if(cancelled)throw new Error('コンバートを停止しました。');
      try {
        const tab=await browser.tabs.get(tabId);
        if(identifySource(tab.url)?.key===source.key) {
          const result=await browser.scripting.executeScript({target:{tabId},world:'MAIN',func:mediaMetadata,args:['probe',message.language??'']});
          if(result[0]?.result?.ready){ready=true;break;}
          lastReason=result[0]?.error?.message||result[0]?.result?.error||'動画のメタデータが未取得';
        }else{
          lastReason=tab.url?'動画URLが一致しません':'動画タブのURLを取得できません。サイトの権限を確認してください';
        }
      } catch(e){lastReason=e.message}
      await new Promise(resolve=>setTimeout(resolve,400));
    }
    if(!ready)throw new Error('動画準備でタイムアウト • '+lastReason);
    const tab=await browser.tabs.get(tabId);
    await browser.storage.session.set({source:{tabId,url:tab.url,title:tab.title},connectionError:null});
    return readTrack(tabId,source,message);

  }
  if(message.type==='auto-finish') {
    if(!autoSession || message.sessionId!==autoSession.id)return {};
    const session=autoSession;
    try {
      await browser.scripting.executeScript({target:{tabId:session.tabId},world:'MAIN',func:mediaMetadata,args:['restore']}).catch(()=>{});
      await record('disconnect').catch(()=>{});
      await browser.tabs.remove(session.tabId).catch(()=>{});
    } finally {
      await releaseHost(session).catch(()=>{});
      if(autoSession===session)autoSession=null;
      await browser.storage.session.remove(['source','connectionError']).catch(()=>{});
      await browser.action.setBadgeText({text:''}).catch(()=>{});
    }
    return {};
  }
  if (message.type==='status') {
    const stored=await browser.storage.session.get(['source','connectionError']);
    let actual;
    try {actual=await record('status');} catch {actual={connected:false};}
    return {...stored,connected:Boolean(actual.connected && actual.tabId===stored.source?.tabId),busy};
  }
  if (message.type==='disconnect') {
    if (busy) throw new Error('取得を停止してから接続を解除してください。');
    try {await record('disconnect');} catch {}
    await browser.storage.session.remove(['source','connectionError']);
    await browser.action.setBadgeText({text:''});return {};
  }
  if (message.type==='cancel') {
    cancelled=true;
    const job=currentJob;
    if (job?.loopback) job.abortHost?.();
    if (job) await player(job.tabId,'abort').catch(()=>{});
    await record('abort').catch(()=>{});
    if(autoSession) {
      const session=autoSession;
      await releaseHost(session).catch(()=>{});
      if(session.tabId) {
        await browser.scripting.executeScript({target:{tabId:session.tabId},world:'MAIN',func:mediaMetadata,args:['restore']}).catch(()=>{});
        await browser.tabs.remove(session.tabId).catch(()=>{});
      }
      if(autoSession===session)autoSession=null;
      await browser.storage.session.remove(['source','connectionError']).catch(()=>{});
      await browser.action.setBadgeText({text:''}).catch(()=>{});
    }
    return {};
  }
  if (message.type==='loopback') return await loopbackAll(message,sender);
  if (message.type==='capture') {
    if (busy) throw new Error('別の取得が進行中です。');
    const segment=validateSegment(message.segment);
    const {source}=await browser.storage.session.get('source');
    if (!source) throw new Error('動画を開いて拡張機能ボタンで接続してください。');
    const tab=await browser.tabs.get(source.tabId);
    if (identifySource(tab.url)?.key!==segment.key) throw new Error('接続中の動画がカードのURLと一致しません。該当する動画で再接続してください。');
    const status=await record('status');
    if (!status.connected || status.tabId!==tab.id) throw new Error('音声の接続が切れました。動画タブで拡張機能を押し直してください。');
    const jobId=crypto.randomUUID();busy=true;cancelled=false;currentJob={tabId:tab.id};
    const check=()=>{if(cancelled) throw new Error('取得を停止しました。');};
    let stage='タブの切り替え';
    try {
      await browser.action.setBadgeText({text:'REC'});
      await browser.tabs.update(tab.id,{active:true});
      await browser.windows.update(tab.windowId,{focused:true});
      stage='開始時刻への移動';
      await player(tab.id,'prepare',{start:segment.start,end:segment.end});check();
      stage='録音開始';
      await record('arm');check();
      stage='動画再生';
      const timing=await player(tab.id,'play');check();
      stage='録音データの保存';
      if (identifySource((await browser.tabs.get(tab.id)).url)?.key!==segment.key) throw new Error('取得中に動画が切り替わりました。');
      const result=await record('finish',{...timing,jobId});check();
      return result;
    } catch(e) {
      await record('abort').catch(()=>{});throw Error(stage+' • '+e.message);
    } finally {
      await player(tab.id,'restore').catch(()=>{});
      busy=false;currentJob=null;
      await browser.action.setBadgeText({text:'ON'});
    }
  }
  throw new Error('不明な操作です。');
}
browser.runtime.onMessage.addListener((message,sender,reply)=> {
  if (message.target!=='background' || sender.id!==browser.runtime.id || sender.url!==browser.runtime.getURL('panel.html')) return;
  handle(message,sender).then(result=>reply({ok:true,...result})).catch(error=>reply({ok:false,error:error.message}));return true;
});
browser.runtime.onConnect.addListener(port=> {
  if (port.name==='panel-keepalive') port.onMessage.addListener(()=>{});
});
browser.tabs.onRemoved.addListener(async tabId=>{
  const session=autoSession;
  if(!session || tabId!==session.panelTabId)return;
  cancelled=true;
  const job=currentJob;
  if(job?.loopback)job.abortHost?.();
  await releaseHost(session).catch(()=>{});
  if(session.tabId) {
    await browser.scripting.executeScript({target:{tabId:session.tabId},world:'MAIN',func:mediaMetadata,args:['restore']}).catch(()=>{});
    await browser.tabs.remove(session.tabId).catch(()=>{});
  }
  if(autoSession===session)autoSession=null;
  await browser.storage.session.remove(['source','connectionError']).catch(()=>{});
  await browser.action.setBadgeText({text:''}).catch(()=>{});
});
async function readTrack(tabId,source,message){
    if(source?.kind==='bilibili'){
      if(message?.needCaptions || message?.study){
        try {
          const res = await browser.scripting.executeScript({
            target: {tabId},
            world: 'ISOLATED',
            func: readBilibiliNativeSubtitle,
            args: [source, String(message.language ?? '')]
          });
          const native = res?.[0]?.result;
          if (native && typeof native === 'object' && !Array.isArray(native) && Array.isArray(native.body) && typeof native.lang === 'string') {
            const cues = parseBilibiliSubtitleBody({body: native.body});
            if (cues.length) return {cues};
          }
        } catch {}
      }
      return await readBilibiliTrack(source,message);
    }
    const mode=message.study?message.translationMode:'auto';
    const force=mode==='machine'||(mode!=='cc'&&message.forceTranslate===true);
    const result=await browser.scripting.executeScript({target:{tabId},world:'MAIN',func:mediaMetadata,args:[message.study?'study':message.needCaptions?'captions':'audio',message.language??'',mode==='cc'?'':message.from||'',force]});
    const meta=result[0]?.result;
    if(!message.study && cancelled)throw new Error('コンバートを停止しました。');
    if(!meta || meta.error)throw new Error(meta?.error ?? '字幕の取得に失敗しました。');
    if(meta.cues)return {cues:meta.cues};
    if(!message.needCaptions)return {};
    if(meta.text)return {text:meta.text,format:meta.format};
    const failures=new Set(meta.failures ?? []);
    const fetchDeadline=AbortSignal.timeout(15000);
    for(const address of (meta.urls ?? []).slice(0,4)) {
      try {
        const u=new URL(address);
        const allowed=source.kind==='youtube'
          ? u.origin==='https://www.youtube.com' && u.pathname==='/api/timedtext'
          : /(?:^|\.)nflx(?:video|img)\.net$/.test(u.hostname) || u.hostname==='www.netflix.com';
        if(u.protocol!=='https:' || u.username || u.password || !allowed){failures.add('字幕URLが対応範囲外です');continue;}
        const response=await fetch(u.href,{credentials:'omit',redirect:'error',signal:fetchDeadline});
        if(!response.ok){failures.add(`拡張機能側 HTTP ${response.status}`);continue;}
        const text=await response.text();
        if(text.length>15*1024*1024){failures.add('拡張機能側の応答が大きすぎます');continue;}
        if(!text.trim()){failures.add('拡張機能側の応答が空です');continue;}
        if(meta.format==='json3') {
          const events=JSON.parse(text).events;
          if(!Array.isArray(events) || !events.some(event=>event?.segs?.some(seg=>seg.utf8?.trim()) && event.dDurationMs>0)) {
            failures.add('拡張機能側の応答に字幕がありません');continue;
          }
        }
        return {text,format:meta.format};
      } catch(error) {
        failures.add(fetchDeadline.aborted?'拡張機能側の通信がタイムアウト':error instanceof SyntaxError?'拡張機能側の応答がJSONではありません':'拡張機能側の通信に失敗');
        if(fetchDeadline.aborted)break;
      }
    }
    const detail=failures.size?`（${[...failures].join('・')}）`:'';
    throw new Error(`字幕ファイルを取得できません${detail}。手動の開始・終了時刻があれば取得できます。`);
}
// Netflix keeps its playback session in the page's main world.
async function netflixCueOperation(movieId,seconds){
  try{
    if(!Number.isFinite(seconds)||seconds<0||location.pathname.split('/')[2]!==movieId)
      throw Error('動画または再生位置が変わりました');
    const api=globalThis.netflix?.appContext?.state?.playerApp?.getAPI?.()?.videoPlayer;
    const players=(api?.getAllPlayerSessionIds?.()||[]).map(id=>api.getVideoPlayerBySessionId(id)).filter(Boolean);
    const player=players.find(p=>String(p.getMovieId?.())===movieId)||
      (players.length===1&&players[0].getMovieId?.()==null?players[0]:null);
    const ctl=globalThis.__rlCue11;
    if(!player||!ctl?.seek||!ctl?.play)throw Error('Netflixの再生準備ができていません。動画を再生してから再試行してください');
    if(!player.seek || !player.play)throw Error('Netflixの再生準備を待ってください。');
    await ctl.seek(player,{start:seconds},player);
    if(location.pathname.split('/')[2]!==movieId)throw Error('動画が変更されました');
    await ctl.play(player,player);
    return {ok:true};
  }catch(e){return {error:String(e.message||e)}}
}
async function netflixCue(tabId,movieId,seconds){
  try{
    await browser.scripting.executeScript({target:{tabId},world:'MAIN',files:['cue.js']});
    const result=await browser.scripting.executeScript({target:{tabId},world:'MAIN',func:netflixCueOperation,args:[movieId,seconds]});
    return result[0]?.result||{error:'Netflixの再生操作に失敗しました'};
  }catch(e){return {error:String(e.message||e)}}
}
browser.runtime.onMessage.addListener((msg,sender)=>{
  const source=identifySource(sender.tab?.url);
  if(!source || sender.id!==browser.runtime.id)return;
  if(msg.type==='play-cue'&&source.kind==='netflix'&&sender.frameId===0&&source.key===msg.key&&Number.isFinite(msg.start)){
    return netflixCue(sender.tab.id,source.id,msg.start);
  }
  if(msg.type==='local-translation'&&(source.kind==='netflix'||source.kind==='bilibili'))return translateLocal(msg);
  if(msg.type==='study-start')return Promise.resolve({enabled:sender.tab.id!==autoSession?.tabId});
  if(msg.type==='library')return browser.storage.session.set({studyTabId:sender.tab.id}).then(()=>panel());
  if(msg.type==='study' && ['zh-Hans','zh-Hant','ja','en','ko','es','fr','de'].includes(msg.language))
    return readTrack(sender.tab.id,source,{...msg,study:true,needCaptions:true});
});
async function translateLocal({texts,from,language}){
  const codes=new Map([['zh-Hans','zh'],['zh-Hant','zt'],...['en','ja','ko','es','fr','de'].map(x=>[x,x])]);
  if(!codes.has(from)||!codes.has(language)||!Array.isArray(texts)||texts.length>16||!texts.every(x=>typeof x==='string'&&x.length<=8000))throw Error('翻訳対象を確認してください');
  const response=await fetch('http://127.0.0.1:5000/translate',{
    method:'POST',credentials:'omit',redirect:'error',signal:AbortSignal.timeout(45000),
    headers:{'Content-Type':'application/json'},
    body:JSON.stringify({q:texts,source:codes.get(from),target:codes.get(language),format:'text'})
  }).catch(()=>{throw Error('このPCでLibreTranslate（127.0.0.1:5000）を起動し、拡張機能のアクセス権を確認してください')});
  if(!response.ok)throw Error('LibreTranslate HTTP '+response.status+'（対応言語を確認してください）');
  const {translatedText}=await response.json();
  if(!Array.isArray(translatedText)||translatedText.length!==texts.length||!translatedText.every(x=>typeof x==='string'&&x.trim()))throw Error('LibreTranslateの応答が不完全です');
  return translatedText;
}
export {handle,loopbackAll,netflixCue};


