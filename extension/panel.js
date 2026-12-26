import {jpeg} from './src/pictures.mjs';
import {Apkg,audioSlots} from './src/apkg.mjs';
import {recordingBatch} from './src/deck.mjs';
import {retryCue} from './src/retry.mjs';
import {identifySource,parseTime,validateSegment,plainText} from './src/source.mjs';
import {getClip,deleteClip} from './src/store.mjs';
import {automaticPlan,parseCaptionDocument,matchCaption} from './src/captions.mjs';
import {readAudio,saveAudio} from './src/backup-audio.mjs';
import {planLoopback} from './src/group.mjs';
const $=id=>document.getElementById(id);
async function hasNativePermission() {
  try {return await browser.permissions.contains({permissions:['nativeMessaging']})===true;}
  catch {return false;}
}
browser.tabs.getCurrent().then(tab=>browser.storage.session.set({panelTabId:tab.id})).catch(()=>{});
let deck=null,filename='',session={},page=0,busy=false,stop=false;
const perPage=25,previewUrls=new Set();
const SQLPromise=initSqlJs({locateFile:file=>browser.runtime.getURL(`vendor/${file}`)});
SQLPromise.catch(e=>notice(`SQLiteを読み込めません: ${e.message}`,'error'));
let port;
function keepAlive() {
  try {port ??= browser.runtime.connect({name:'panel-keepalive'});port.postMessage({ping:Date.now()});}catch{port=null;}
}
setInterval(keepAlive,20000);keepAlive();
async function rpc(type,data={}) {
  const r=await browser.runtime.sendMessage({target:'background',type,...data});
  if (!r?.ok) throw new Error(r?.error ?? '拡張機能との通信に失敗しました。');
  return r;
}
function notice(text,type='') {$('notice').textContent=text;$('notice').className=`notice ${type}`;}
function el(tag,props={},text) {const n=document.createElement(tag);for(const [key,value] of Object.entries(props)){if(key.startsWith('aria-'))n.setAttribute(key,value);else n[key]=value;}if(text!=null)n.textContent=text;return n;}
function valid(row) {try {validateSegment(row);return row.audioIndex>=0;}catch{return false;}}
function filtered() {
  const query=$('search').value.toLowerCase(),key=$('filter').value;
  return deck?.rows.filter(r=>(key==='all' || (key==='unknown' ? !identifySource(r.url) : identifySource(r.url)?.key===key)) && (!query || `${r.preview} ${r.id}`.toLowerCase().includes(query))) ?? [];
}
function sourceKey() {return session.connected ? identifySource(session.source?.url)?.key : null;}
function pendingRows() {return deck?.rows.filter(r=>r.selected && valid(r) && identifySource(r.url)?.key===sourceKey()) ?? [];}
function updateButtons() {
  const rows=deck?.rows ?? [],n=pendingRows().length;
  const plan=automaticPlan(rows,deck?.changed);
  $('convert').disabled=!plan.count || busy;
  $('convert').textContent=plan.count?`全 ${plan.count} 件をコンバート`:'コンバート';
  $('autoSummary').textContent=!deck?'APKGを選ぶと、自動処理の対象を確認します。':`${rows.length} 件中 ${plan.count} 件を自動処理します。${plan.blocked.length?` ${plan.blocked.length} 件は情報の補完が必要です。`:deck.changed.size?' 取得済みの音声は保持します。':' 時刻は字幕から自動補完します。'}`;
  $('summary').textContent=`${rows.length} ノート · ${deck?.changed.size ?? 0} 件取得済み`;
  $('selectionCount').textContent=`選択 ${rows.filter(r=>r.selected).length} 件 / この動画で取得可能 ${n} 件`;
  $('capture').textContent=`接続中の動画を取得 (${n})`;
  $('capture').disabled=!n || busy;
  $('export').disabled=!deck?.changed.size || busy;
  const visible=filtered().slice(page*perPage,(page+1)*perPage);
  $('selectPage').checked=visible.length>0 && visible.every(r=>r.selected);
  $('selectPage').indeterminate=visible.some(r=>r.selected) && !visible.every(r=>r.selected);
}
async function downloadDeck(partial=false,source=deck) {
  const bytes=await source.export(p=>{$('progressText').textContent=`音声付きAPKGを作成しています… ${Math.round(p)}%`;});
  const url=URL.createObjectURL(new Blob([bytes],{type:'application/octet-stream'}));
  const suffix=partial?'-partial-original-audio.apkg':'-original-audio.apkg';
  const a=el('a',{href:url,download:(source.direct?'RL-Study':filename).replace(/\.apkg$/i,'')+suffix});document.body.append(a);a.click();a.remove();if(source.direct)await rememberExport(source);setTimeout(()=>URL.revokeObjectURL(url),60000);
}
async function acceptRecording(row,result,source=deck) {
  const clip=await getClip(result.jobId);
  if(!clip?.blob)throw new Error('録音した音声が見つかりません。');
  try {await source.replace(row,row.fieldIndex,new Uint8Array(await clip.blob.arrayBuffer()),row.audioIndex);}finally {await deleteClip(result.jobId);}
  // Best-effort saveAudio for source.direct, don't fail conversion on cache errors
  if(source.direct) {
    try {await saveAudio(row.item,clip.blob);
    const key=row.item.key;
    if(key){
      const latest=(await browser.storage.local.get(key))[key];
      if(latest)await browser.storage.local.set({[key]:{...latest,lastPadding:row.item.padding||0}});
    }}
    catch(e){await browser.storage.local.set({rlStatus:{error:'音声の端末保存に失敗しました。'+e.message}}).catch(()=>{})}
  }
  row.selected=false;
}
const diagnostic=$('diagnostics');
$('notice').after(diagnostic);
browser.storage.local.get('lastConversion').then(({lastConversion})=>{
 if(!$('history').textContent)$('history').textContent=lastConversion||'ログはありません';
});
function logConversion(rows,reason='',loopback=false){
 const messages=rows.map((r,i)=>[i+1,identifySource(r.url)?.key||'URL不明',r.start+'–'+r.end+'秒',r.status,...(r.captureErrors||[])].join('  '));
 const lastConversion=[new Date().toLocaleString(),'RL Study '+browser.runtime.getManifest().version,loopback?'WASAPI / 補正 '+$('offsetMs').value+'ms':'Firefox',reason,...messages].filter(Boolean).join('\n');
 $('history').textContent=lastConversion;
 diagnostic.open=!!reason||rows.some(r=>r.status.startsWith('失敗'));
 return browser.storage.local.set({lastConversion}).catch(()=>$('history').textContent+='\nログの保存に失敗しました');
}
async function convertAll(batch=deck) {
  if(busy || !batch)return;
  // WASAPI loopback is opt-in and fail closed: never fall back to Firefox capture without permission.
  if(batch.loopback && !(await hasNativePermission()))
    throw new Error('Windows WASAPI録音には「ネイティブメッセージング」の許可が必要です。エクスポート画面で許可してください。');
  // Cached blob pre-load for batch.direct: load blobs via readAudio, fill batch.changed via batch.replace
  if(batch.direct) {
    lock(true,false);
    $('progressText').textContent='保存済みの音声を確認しています…';
    let allCached=true;
    try {
      for(const row of batch.rows) {
        const blob=row.item.snapshot?null:await readAudio(row.item).catch(()=>null);
        if(blob) {
          try{await batch.replace(row,row.fieldIndex,new Uint8Array(await blob.arrayBuffer()),row.audioIndex)}
          catch{allCached=false}
        } else {
          allCached=false;
        }
      }
    if(allCached) {
      await downloadDeck(false,batch);
      notice('コンバート完了。キャッシュから音声を読み込みました。', 'success');
      return; // no player
    }
    }finally {lock(false)}
  }
  const plan=automaticPlan(batch.rows,batch.changed);
  const attempted=[...plan.blocked.map(x=>x.row),...plan.groups.flatMap(g=>g.rows)];
  let reason='';
  for(const r of attempted)r.status='待機中';
  if(!plan.count){
    for(const x of plan.blocked)x.row.status='失敗: '+x.reason;
    await logConversion(attempted,'変換対象なし');
    throw new Error('自動取得できるカードがありません。動画ID・字幕・音声欄を確認してください。');
  }
  stop=false;lock(true,true);let sessionId=null,completed=0,failed=plan.blocked.length,sharingComplete=false;

  for(const {row,reason} of plan.blocked)row.status=`失敗: ${reason}`;
  try {
    $('progressText').textContent=batch.loopback?'動画とRL Recorderを準備しています…':'Firefoxで動画を準備しています…';
    if(batch.loopback)notice('PC全体の音声をRL Recorderで録音します。通知音や他のアプリの音が混ざらないよう、録音中は通知を切ってください。');
    else notice('動画をミュートで自動再生し、元の音声を録音します。動画タブを前面にしてください。');
    const setup=await rpc('auto-start');sessionId=setup.sessionId;


    await rpc('auto-ready',{sessionId});
    sharingComplete=true;$('shareHelp').hidden=true;
    // Opt-in only: Windows WASAPI loopback groups adjacent rows and retries only failed rows (max 2 retries).
    const captureLoopback=async(rows,g)=>{
      const offsetMs=$('offsetMs').valueAsNumber;
      if(!Number.isFinite(offsetMs)||offsetMs < -500 || offsetMs > 500)
        throw new Error('WASAPI同期調整は -500〜500 ミリ秒の数値で入力してください。');
      let pending=rows.map(row=>({row,error:null}));
      for(let retry=0;retry<=2 && pending.length && !stop;retry++){
        const {groups,oversized,invalid}=planLoopback(pending.map(item=>item.row));
        if(oversized.length || invalid.length){
          const oversizedSet=new Set(oversized),invalidSet=new Set(invalid);
          pending=pending.filter(({row})=>{
            if(oversizedSet.has(row)){row.status='失敗: 118秒を超える区間はWindows WASAPI録音で取得できません。';failed++;return false;}
            if(invalidSet.has(row)){row.status='失敗: 録音区間が不正です。';failed++;return false;}
            return true;
          });
          if(retry===0 && !groups.length && !pending.length)break;
        }
        if(!pending.length)break;
        if(retry>0)$('progressText').textContent=`再試行 ${retry}/2 • 動画 ${g+1} / ${plan.groups.length} • ${pending.length} 件`;
        const failedRows=[];
        for(const groupPlan of groups){
          if(stop)break;
          if(!(await hasNativePermission())){
            const message='ネイティブメッセージングの許可が取り消されたため、Windows WASAPI録音を続行できません。';
            for(const {row} of pending)if(row.status==='待機中')row.status='失敗: '+message;
            throw new Error(message);
          }
          for(const row of groupPlan.rows)row.status='取得中';
          if(retry===0)$('progressText').textContent=`${completed+failed+1} / ${plan.count+plan.blocked.length} 件目 · 動画 ${g+1} / ${plan.groups.length} · ${(groupPlan.rows[0].preview||'').slice(0,40)}`;
          let response;
          try {
            response=await rpc('loopback',{segments:groupPlan.segments.map((s,i)=>({...s,snapshot:!!groupPlan.rows[i].item?.snapshot})),offsetMs,padding:batch.padding??0});
          } catch(e) {
            if(stop)break;
            for(const row of groupPlan.rows)failedRows.push({row,error:e.message});
            continue;
          }
          const results=Array.isArray(response?.results)?response.results:null;
          if(stop){
            for(const result of results ?? [])if(result?.jobId)await deleteClip(result.jobId).catch(()=>{});
            break;
          }
          if(!results || results.length!==groupPlan.rows.length){
            if(results)for(const result of results)if(result?.jobId)await deleteClip(result.jobId).catch(()=>{});
            for(const row of groupPlan.rows)failedRows.push({row,error:'録音結果の件数が一致しません。'});
            continue;
          }
          for(let i=0;i<groupPlan.rows.length;i++){
            if(stop){
              for(let j=i;j<results.length;j++)if(results[j]?.jobId)await deleteClip(results[j].jobId).catch(()=>{});
              break;
            }
            const row=groupPlan.rows[i],result=results[i];
            if(!result || typeof result.error==='string' || !result.jobId){
              if(result?.jobId)await deleteClip(result.jobId).catch(()=>{});
              failedRows.push({row,error:typeof result?.error==='string'?result.error:'録音結果がありません。'});
              continue;
            }
            if(!Number.isFinite(result.rms) || result.rms<.0001){
              await deleteClip(result.jobId).catch(()=>{});
              failedRows.push({row,error:'無音のため録音できませんでした。'});
              continue;
            }
            try {
              if(row.item?.snapshot){
                const photos=[];
                for(const url of result.images||[]){
                  try{
                    if(!url.startsWith('data:image/jpeg;base64,'))continue;
                    const img=await jpeg(await (await fetch(url)).blob(),true);
                    if(img&&!photos.includes(img))photos.push(img);
                  }catch{}
                }
                if(photos.length){
                  row.item.images=photos;
                  await persistImages(row.item,photos).catch(()=>{});
                }else row.item.pictureError='撮影できなかったため、元の画像を保持しました';
              }
              await acceptRecording(row,result,batch);
              row.status='取得済み';completed++;
            } catch(e) {
              failedRows.push({row,error:e.message});
            }
          }
          updateButtons();
        }
        if(stop)break;
        if(!failedRows.length){pending=[];break;}
        for(const {row,error} of failedRows)(row.captureErrors??=[]).push('試行'+(retry+1)+' '+error);
        for(const {row,error} of failedRows){
          if(/ブロック/.test(error)){row.status='失敗: '+error;failed++;}
        }
        pending=failedRows.filter(({error})=>!/ブロック/.test(error));
        if(retry===2){
          for(const {row,error} of pending){row.status=`失敗: ${error}`;failed++;}
          pending=[];
          break;
        }
        for(const {row,error} of pending)row.status=`失敗: ${error}（再試行待ち）`;

      }
      if(stop)for(const {row} of pending)if(row.status==='取得中' || row.status==='待機中')row.status='停止しました';
    };
    for(let g=0;g<plan.groups.length && !stop;g++) {
      const group=plan.groups[g];
      $('progressText').textContent=`動画 ${g+1} / ${plan.groups.length} を開いて字幕を確認しています…`;
      let cues=[],groupError=null,timedGroupError=null;
      const needsTiming=row=>parseTime(row.start)==null || parseTime(row.end)==null;
      const needCaptions=group.rows.some(needsTiming);
      try {
        const meta=await rpc('auto-open',{sessionId,url:group.url,language:group.language,needCaptions});
        if(needCaptions)cues=meta.cues ?? parseCaptionDocument(meta.text,meta.format);
      }catch(e){
        groupError=e;
        timedGroupError=e;
        if(!stop && needCaptions && group.rows.some(row=>!needsTiming(row))) {
          try {
            await rpc('auto-open',{sessionId,url:group.url,language:group.language,needCaptions:false});
            timedGroupError=null;
          }catch(error){timedGroupError=error;}
        }
      }
      if(stop)break;
      const prepared=[];
      for(const row of group.rows) {
        try {
          const error=needsTiming(row)?groupError:timedGroupError;
          if(error)throw error;
          if(needsTiming(row))Object.assign(row,matchCaption(row,cues));
          validateSegment(row);prepared.push(row);
        }catch(e){row.status=`失敗: ${e.message}`;failed++;}
      }
      prepared.sort((a,b)=>parseTime(a.start)-parseTime(b.start));
      if(batch.loopback){
        await captureLoopback(prepared,g);
        updateButtons();
        continue;
      }
      let protectedReason='';
      for(const row of prepared) {
        if(stop)break;
        if(protectedReason){
          row.status='失敗: 同じ動画のため録音を省略 • '+protectedReason;
          failed++;continue;
        }
        row.status='取得中';
        $('progressText').textContent=`${completed+failed+1} / ${plan.count+plan.blocked.length} 件目 · 動画 ${g+1} / ${plan.groups.length} · ${row.preview.slice(0,40)}`;
        try {
          const result=await retryCue(
            ()=>rpc('capture',{segment:{url:row.url,start:row.start,end:row.end,fieldIndex:row.fieldIndex}}),
            ()=>stop,
            (n,reason)=>{$('progressText').textContent=`再試行 ${n}/3 • ${row.start}秒 • ${reason}`});
          if(stop){await deleteClip(result.jobId);break;}
          await acceptRecording(row,result,batch);row.status='取得済み';completed++;
        }catch(e){
          if(e.message.includes('Firefoxが録音を拒否しました'))protectedReason=e.message;
          row.status=`失敗: ${e.message}`;failed++;
        }
        updateButtons();
      }
    }
    if(stop&&batch.direct)notice("取得を停止しました。ファイルは保存していません。");
    else if(stop)notice(`コンバートを停止しました。今回の取得成功 ${completed} 件。取得済み音声は手動で書き出せます。`);
    else if(batch.changed.size) {
      $('cancel').disabled=true;
      await downloadDeck(failed>0,batch);
      notice(failed?`一部の取得に失敗しました。今回成功 ${completed} 件 / 失敗 ${failed} 件。成功分のAPKGを partial の名前で保存しました。${batch.direct?"失敗したカードは含めていません。":"失敗したカードは元の音声のままです。"}`:`コンバート完了。${batch.changed.size} 件の元音声を埋め込んだAPKGを保存しました。Ankiに読み込んでください。`,failed?'error':'success');
    } else notice(`取得できませんでした（${failed} 件）。${attempted.find(r=>r.status.startsWith('失敗'))?.status||''}`,'error');
  }catch(error) {
    reason=error.message;
    notice(error.message,'error');


  }finally {
    if(attempted.some(r=>r.status?.includes('ブロック')&&r.status.includes('再生'))){
      $('notice').textContent+=' Firefoxで対象サイトを開き、アドレスバーの自動再生アイコンから「音声と動画を許可」を選んで再試行してください。';
    }
    await logConversion(attempted,reason||(stop?'停止':''),batch.loopback);
    if(sessionId)await rpc('auto-finish',{sessionId}).catch(()=>{});

    lock(false);if(deck)render();await browser.tabs.getCurrent().then(tab=>browser.tabs.update(tab.id,{active:true})).catch(()=>{});
  }
}
function rebuildFilter() {
  const previous=$('filter').value,keys=new Map();
  for(const row of deck.rows) {const s=identifySource(row.url);if(s)keys.set(s.key,`${s.kind==='youtube'?'YouTube':s.kind==='bilibili'?'Bilibili':'Netflix'} · ${s.id}${s.part?' P'+s.part:''}`);}
  $('filter').replaceChildren(el('option',{value:'all'},'すべての動画'),...Array.from(keys,([key,label])=>el('option',{value:key},label)),el('option',{value:'unknown'},'URLのないカード'));
  if([...$('filter').options].some(o=>o.value===previous))$('filter').value=previous;
}
async function refresh(silent=false) {
  try {
    session=await rpc('status');
    const connected=session.connected;
    $('connectionBadge').textContent=connected?'接続中':'未接続';
    $('connectionBadge').className=`pill ${connected?'connected':''}`;
    $('sourceTitle').textContent=connected?(session.source.title || session.source.url):'YouTube / Netflix / Bilibiliを開いて接続';
    $('sourceInfo').textContent=connected?`接続先: ${identifySource(session.source.url)?.url ?? session.source.url}`:'動画を一度再生し、そのタブでツールバーの拡張機能ボタンを押すと接続できます。';
    $('disconnect').disabled=!connected;
    if(session.connectionError)notice(`接続エラー: ${session.connectionError}`,'error');
    else if(!silent)notice(connected?'動画が接続されています。取得するカードの範囲と音声欄を確認してください。':'動画タブで拡張機能ボタンを押すと接続できます。');
    updateButtons();
  } catch(e) {if(!silent)notice(e.message,'error');}
}
function lock(value,cancellable=false) {busy=value;$('prepare').disabled=value;$('controls').disabled=value;$('running').hidden=!value;$('cancel').disabled=!cancellable;updateButtons();}
function audioPicker(row) {
  const select=el('select',{'aria-label':`ノート${row.id}の置換音声`});
  select.append(el('option',{value:'-1:-1'},'置き換える音声を選択'));
  row.fields.forEach((field,i)=> {
    const slots=audioSlots(field);
    slots.forEach((slot,j)=>select.append(el('option',{value:`${i}:${j}`},`${row.names[i]} · ${slot.filename}`)));
    if(!slots.length && !plainText(field).trim() && !/<img\b/i.test(field))select.append(el('option',{value:`${i}:0`},`${row.names[i]}（空の欄に追加）`));
  });
  select.value=`${row.fieldIndex}:${row.audioIndex}`;
  if(select.selectedIndex<0)select.value='-1:-1';
  select.addEventListener('change',()=>{[row.fieldIndex,row.audioIndex]=select.value.split(':').map(Number);updateButtons();});
  return select;
}
function render() {
  for(const url of previewUrls)URL.revokeObjectURL(url);previewUrls.clear();
  const rows=filtered(),pages=Math.max(1,Math.ceil(rows.length/perPage));page=Math.min(page,pages-1);
  $('rows').replaceChildren();
  for(const row of rows.slice(page*perPage,(page+1)*perPage)) {
    const card=el('article',{className:'row'}),checkArea=el('div',{className:'row-check'}),check=el('input',{type:'checkbox',checked:row.selected,'aria-label':`ノート${row.id}を選択`});
    check.addEventListener('change',()=>{row.selected=check.checked;updateButtons();});checkArea.append(check);
    const body=el('div');body.append(el('div',{className:'row-title'},row.preview || '（テキストなし）'),el('div',{className:'row-meta'},`NOTE ${row.id}`),el('div',{className:`state ${row.status==='取得済み'?'done':row.status.startsWith('失敗')?'failed':''}`},row.status));
    const detail=el('details'),summary=el('summary',{},'元のフィールドを確認');detail.append(summary,el('pre',{},row.fields.map((f,i)=>`${row.names[i]}\n${f}`).join('\n\n')));body.append(detail);
    const area=el('div',{className:'editor-area'}),editor=el('div',{className:'editor'});
    function input(label,key,extraClass='') {
      const wrap=el('label',{className:extraClass},label),n=el('input',{value:row[key]??'',type:'text',placeholder:key==='url'?'https://www.youtube.com/watch?v=…':'秒数 / 01:23.500','aria-label':`${label} ノート${row.id}`});
      n.addEventListener('input',()=>{row[key]=n.value;updateButtons();});
      n.addEventListener('change',()=>{if(key==='url')rebuildFilter();});wrap.append(n);editor.append(wrap);
    }
    input('動画URL','url','url');input('開始','start');input('終了','end');
    const audioLabel=el('label',{className:'audio'},'置き換える音声');audioLabel.append(audioPicker(row));editor.append(audioLabel);area.append(editor);
    const buttons=el('div',{className:'row-buttons'});
    function btn(label,fn) {const b=el('button',{className:'secondary',type:'button'},label);b.addEventListener('click',()=>Promise.resolve(fn()).catch(e=>notice(e.message,'error')));buttons.append(b);return b;}
    btn('動画を開く',async()=> {
      const s=identifySource(row.url);if(!s)throw new Error('動画URLを入力してください。');
      const url=new URL(s.url),t=parseTime(row.start);if(s.kind!=='netflix' && t!=null)url.searchParams.set('t',String(Math.max(0,Math.floor(t-1))));
      await browser.tabs.create({url:url.href});notice('開いた動画を一度再生してから、そのタブで拡張機能ボタンを押してください。');
    });
    const player=el('audio',{controls:true,className:'preview-audio',hidden:true});
    async function play(blob) {if(!blob)throw new Error('再生できる音声がありません。');const url=URL.createObjectURL(blob);previewUrls.add(url);player.src=url;player.hidden=false;await player.play();}
    btn('元の音声',async()=> {if(row.fieldIndex<0)throw new Error('音声欄を選んでください。');await play(await deck.originalAudio(row,row.fieldIndex,row.audioIndex));});
    if(deck.changed.has(row.id))btn('取得した音声',()=>play(new Blob([deck.changed.get(row.id).bytes],{type:'audio/wav'})));
    btn('この音声を取得',()=>run([row]));
    area.append(buttons,player);card.append(checkArea,body,area);$('rows').append(card);
  }
  $('pageInfo').textContent=`${page+1} / ${pages} ページ · ${rows.length} 件`;
  $('prev').disabled=page===0;$('next').disabled=page>=pages-1;updateButtons();
}
async function run(rows) {
  if(busy)return;
  stop=false;lock(true,true);let success=0,failed=0;
  try {
    await refresh(true);
    if(!session.connected)throw new Error('先に動画タブで拡張機能ボタンを押して接続してください。');
    for(const row of rows) {
      const s=validateSegment(row);
      if(row.audioIndex<0)throw new Error('置き換える音声を選択してください。');
      if(s.key!==sourceKey())throw new Error('このカードの動画を開き、拡張機能ボタンで接続してください。');
    }
    if(!rows.length)throw new Error('取得するカードを選択してください。');
    notice('動画タブを前面にして元音声を取得しています。停止する場合はこの画面の「取得を停止」を押してください。');
    for(let i=0;i<rows.length;i++) {
      if(stop)break;
      const row=rows[i];row.status='取得中';
      $('progressText').textContent=`${i+1} / ${rows.length} 件目を取得中 · ${row.preview.slice(0,45)}`;
      try {
        const r=await rpc('capture',{segment:{url:row.url,start:row.start,end:row.end,fieldIndex:row.fieldIndex}});
        if(stop){await deleteClip(r.jobId);break;}
        await acceptRecording(row,r);success++;
      } catch(e) {row.status=`失敗: ${e.message}`;failed++;}
    }
    notice(`${stop?'停止しました。':'取得が終了しました。'} 今回の成功 ${success} 件 / 失敗 ${failed} 件。${deck.changed.size?'取得した音声を試聴し、修正版APKGを書き出してください。':'各カードの失敗理由を確認してください。'}`,failed?'error':'success');
  } finally {lock(false);render();await browser.tabs.getCurrent().then(tab=>browser.tabs.update(tab.id,{active:true})).catch(()=>{});}
}
$('file').addEventListener('change',async()=> {
  const file=$('file').files[0];if(!file)return;
  if(deck?.changed.size && !confirm('まだ書き出していない取得済み音声があります。別のAPKGを開きますか？')){$('file').value='';return;}
  $('shareHelp').hidden=true;$('retryShare').hidden=true;
  lock(true);$('progressText').textContent='APKGを読み込んでいます…';
  try {
    if(file.size>300*1024*1024)throw new Error('APKGは300MB以下に分割してください。');
    const next=await Apkg.load(await file.arrayBuffer(),await SQLPromise,JSZip);
    deck?.close();deck=next;filename=file.name;page=0;
    for(const row of deck.rows)row.selected=valid(row);
    $('filename').textContent=filename;$('fileinfo').textContent=`${deck.rows.length} ノート / ${(file.size/1024/1024).toFixed(1)} MB`;
    $('workspace').hidden=false;rebuildFilter();render();
    const missing=automaticPlan(deck.rows,deck.changed).blocked.length;
    const tts=Object.values(deck.models).some(m=>(m.tmpls??[]).some(t=>/\{\{tts\b/.test(`${t.qfmt}\n${t.afmt}`)));
    notice(tts?'このAPKGにはテンプレート内のTTSがあります。このツールではそのTTSを停止できません。Ankiのノート型を確認してください。':`${deck.rows.length} ノートを読み込みました。「コンバート」で動画の切り替えから録音・保存まで自動で進みます。${missing?` ${missing} 件は情報の補完が必要です。`:''}`,tts?'error':'');
  } catch(e) {notice(e.message,'error');} finally {$('file').value='';lock(false);}
});
$('refresh').addEventListener('click',()=>refresh());
$('disconnect').addEventListener('click',()=>rpc('disconnect').then(()=>refresh()).catch(e=>notice(e.message,'error')));
$('filter').addEventListener('change',()=>{page=0;render();});$('search').addEventListener('input',()=>{page=0;render();});
$('prev').addEventListener('click',()=>{page--;render();});$('next').addEventListener('click',()=>{page++;render();});
$('selectPage').addEventListener('change',()=>{for(const row of filtered().slice(page*perPage,(page+1)*perPage))row.selected=$('selectPage').checked;render();});
$('selectConnected').addEventListener('click',()=> {
  if(!sourceKey())return notice('先に動画を接続してください。','error');
  for(const row of deck.rows)row.selected=identifySource(row.url)?.key===sourceKey() && !deck.changed.has(row.id);
  $('filter').value=sourceKey();page=0;render();
});
$('applyUrl').addEventListener('click',()=> {
  if(!sourceKey())return notice('先に動画を接続してください。','error');
  let n=0;for(const row of deck.rows)if(row.selected && !row.url.trim()){row.url=identifySource(session.source.url).url;n++;}
  rebuildFilter();render();notice(`${n} 件の空のURLに接続中の動画URLを設定しました。各カードの時刻を確認してください。`);
});
$('capture').addEventListener('click',()=>run(pendingRows()).catch(e=>notice(e.message,'error')));
$('convert').addEventListener('click',()=>convertAll().catch(e=>notice(e.message,'error')));
$('retryShare').addEventListener('click',()=>convertAll().catch(e=>notice(e.message,'error')));
$('cancel').addEventListener('click',async()=> {stop=true;$('progressText').textContent='停止しています…';await rpc('cancel').catch(e=>notice(e.message,'error'));});
$('export').addEventListener('click',async()=> {
  lock(true);$('progressText').textContent='修正版APKGを作成しています…';
  try {
    await downloadDeck();
    notice(`${deck.changed.size} 件の元音声を埋め込んだAPKGを書き出しました。Ankiで開いてください。`,'success');
  } catch(e) {notice(e.message,'error');} finally {lock(false);}
});
browser.storage.onChanged.addListener((changes,area)=> {if(area==='session' && ('source'in changes || 'connectionError'in changes))refresh(true);});
window.addEventListener('focus',()=>refresh(true));
window.addEventListener('beforeunload',event=> {if(deck?.changed.size || busy){event.preventDefault();event.returnValue='';}});
refresh(true);

let records=[], visible=[], direction=-1;
let group='';
const labels={'':'すべて',zh:'中国語',en:'英語'};
const matchesGroup=(c,g)=>!g||c.lang?.toLowerCase().split(/[-_]/)[0]===g;
const picked=new Set(), dialog=$('exportDialog');
async function rememberExport(source){
 const flags={};
 for(const {item,id} of source.rows)if(source.changed.has(id)){
   flags['exported:'+item.key]=item.savedAt||1;
 }
 await browser.storage.local.set(flags);
 for(const c of records)if(flags['exported:'+c.key]===(c.savedAt||1))c.exported=true;
}
async function favorites(){
 const stored=await browser.storage.local.get(null);
 records=Object.entries(stored).filter(([k])=>k.startsWith('fav:')).reverse().map(([key,c])=>{
   const src=identifySource(c.url);
   return {...c,key,src,platform:src?.kind==='youtube'?'YouTube':src?.kind==='bilibili'?'Bilibili':src?'Netflix':'不明',
    japanese:stored['question:'+key]??(c.japanese||((c.target||'ja')==='ja'?c.ja:'')||''),
    exported:stored['exported:'+key]===(c.savedAt||1)};
 });
 refreshGroups();
}
function refreshGroups(){
 const tabs=$('languages');
 tabs.replaceChildren();
 for(const [g,name] of Object.entries(labels)){
   const count=records.filter(c=>matchesGroup(c,g)).length;
   const button=el('button',{'aria-pressed':String(group===g)},name+'  '+count);
   button.onclick=()=>{
     if(group===g)return;
     group=g;
     $('origin').value='';
     refreshGroups();
     tabs.children[Object.keys(labels).indexOf(g)].focus();
   };
   tabs.append(button);
 }
 const subset=records.filter(c=>matchesGroup(c,group));
 const menu=$('origin'), prior=menu.value;
 menu.replaceChildren(new Option('すべてのソース',''));
 for(const p of new Set(subset.map(c=>c.platform)))menu.add(new Option(p,p));
 for(const [url,title] of new Map(subset.map(c=>[c.url,c.title])))if(url)menu.add(new Option(title||url,url));
 menu.value=prior;if(menu.selectedIndex<0)menu.selectedIndex=0;
 drawLibrary();
}
function updateCount(){
 const n=visible.filter(c=>picked.has(c.key)).length;
 $('selected').textContent=n?n+' 件選択中':'表示中の '+visible.length+' 件が対象';
 Object.assign($('checkVisible'),{checked:n>0&&n===visible.length,indeterminate:n>0&&n<visible.length,disabled:!visible.length});
 if(dialog.open)reportExport();
}
function drawLibrary(){
 const query=$('findPhrase').value.trim().toLowerCase(),origin=$('origin').value;
 visible=records.filter(c=>matchesGroup(c,group)&&(!origin||origin===c.platform||origin===c.url)&&
  [c.text,c.japanese,c.title].join(' ').toLowerCase().includes(query))
  .sort((a,b)=>direction*((a.savedAt||0)-(b.savedAt||0)));
 $('total').textContent=records.length;
 const list=$('favorites'),groups=new Map();
 list.textContent=visible.length?'':records.length?'該当するフレーズはありません':'まだ保存されていません';
 for(const c of visible){
   const day=c.savedAt?new Date(c.savedAt).toLocaleDateString('ja-JP',{dateStyle:'long'}):'保存日不明';
   if(!groups.has(day))groups.set(day,[]);
   groups.get(day).push(c);
 }
 for(const [day,items] of groups){
   const heading=el('div',{className:'date'},day);
   heading.append(el('span',{},items.length+' 件'));list.append(heading);
   for(const c of items)list.append(entryFor(c));
 }
 updateCount();
}

async function persistImages(item,images){
 const saved=(await browser.storage.local.get(item.key))[item.key];
 if(saved)await browser.storage.local.set({[item.key]:{...saved,images}});
}
function imageButton(c){
 const button=el('button',{type:'button',className:'picture-button'},c.images?.length?'画像 '+c.images.length+'枚・変更':'画像を追加');
 button.onclick=()=>{
   const pick=document.createElement('input');
   pick.type='file';pick.multiple=true;pick.accept='image/png,image/jpeg,image/webp';
   pick.onchange=async()=>{
    try{
     const files=Array.from(pick.files);
     if(!files.length)return;
     if(files.length>2||files.some(f=>f.size>12000000||!['image/png','image/jpeg','image/webp'].includes(f.type)))throw Error('12MB以下のJPEG・PNG・WebPを1〜2枚選んでください');
     const images=await Promise.all(files.map(f=>jpeg(f)));
     await persistImages(c,images);
     notice('画像を保存しました。再出力するときは新規のみの絞り込みを解除してください。','success');
    }catch(e){notice(e.message,'error')}
   };
   pick.click();
 };
 return button;
}
async function fillPictures(items){
 const plan=automaticPlan(recordingBatch(items,SQLPromise,JSZip).rows);
 if(!plan.count)return;
 stop=false;lock(true,true);
 let sessionId,n=0;
 try{
  ({sessionId}=await rpc('auto-start'));
  await rpc('auto-ready',{sessionId});
  for(const group of plan.groups){
   if(stop)break;
   try{await rpc('auto-open',{sessionId,url:group.url,language:group.language,needCaptions:false})}
   catch(e){for(const row of group.rows)row.item.pictureError=e.message;continue}
   for(const row of group.rows){
    if(stop)break;
    const item=row.item, refreshed=[];
    $('progressText').textContent='画像を取得中 '+(++n)+' / '+plan.count;
    for(const second of [false,true]){
     if(stop)break;
     try{
      const {image}=await rpc('picture',{sessionId,second,segment:{url:row.url,start:row.start,end:row.end,fieldIndex:row.fieldIndex}});
      const data=await jpeg(await (await fetch(image)).blob(),true);
      if(data&&!refreshed.includes(data))refreshed.push(data);
      if(!data)item.pictureError='黒画面または映像なし';
     }catch(e){item.pictureError=e.message}
    }
    if(refreshed.length){item.images=refreshed;await persistImages(item,refreshed).catch(()=>{})}
   }
  }
 }finally{
  if(sessionId)await rpc('auto-finish',{sessionId}).catch(()=>{});
  lock(false);
 }
}
function entryFor(c){
 const row=el('div',{className:'entry'});
 const box=el('input',{type:'checkbox',checked:picked.has(c.key),id:'select-'+c.key,'aria-label':c.text});
 box.onchange=()=>{if(box.checked)picked.add(c.key);else picked.delete(c.key);updateCount()};
 const timed=c.src && c.src.kind!=='netflix';
 const play=el('button',{className:'play',disabled:!c.src,title:timed?'この位置から再生':'元動画を開く'},'▶');
 let clip,clipUrl='';
 const audio=el('audio',{controls:true,className:'preview-audio',hidden:true});
 const stopAudio=()=>{if(clipUrl)URL.revokeObjectURL(clipUrl);clipUrl='';audio.removeAttribute('src');audio.hidden=true;};
 play.onclick=async()=>{
   if(!audio.hidden){stopAudio();return;}
   try{
     clip??=await readAudio({...c,padding:c.lastPadding||0})||await readAudio(c);
     if(!clip)throw new Error('音声がまだ取得されていません。');
     stopAudio();
     clipUrl=URL.createObjectURL(clip);audio.src=clipUrl;audio.hidden=false;await audio.play();
   }catch(e){
     stopAudio();
     if(!c.src)return notice(e.message,'error');
     const url=new URL(c.src.url);
     if(timed)url.searchParams.set('t',String(Math.floor(c.start)));
     await browser.tabs.create({url:url.href});
   }
 };
 audio.onended=stopAudio;
 const phrase=el('label',{className:'phrase',htmlFor:box.id});
 const sounds=c.lang?.startsWith('zh')?pinyinPro.pinyin(c.text,{type:'array',nonZh:'spaced'}):[];
 Array.from(c.text).forEach((ch,i)=>{
   if(sounds[i]&&/\p{Script=Han}/u.test(ch)){
     const ruby=el('ruby',{},ch);ruby.append(el('rt',{},sounds[i]));phrase.append(ruby);
   }else phrase.append(ch);
 });
 const input=el('textarea',{rows:1,value:c.japanese,placeholder:'日本語訳を入力','aria-label':'表面の日本語訳'});
 input.oninput=()=>{c.japanese=input.value.trim()};
 input.onchange=()=>browser.storage.local.set({['question:'+c.key]:c.japanese});
 const origin=el('div',{className:'origin',title:c.title||''});
 origin.append(imageButton(c),el('b',{},c.platform),c.title||'');
 const del=el('button',{className:'remove',title:'削除'},'×');
 del.onclick=()=>{if(confirm('このフレーズを削除しますか？')){
  picked.delete(c.key);browser.storage.local.remove([c.key,'question:'+c.key,'exported:'+c.key]);
 }};
 row.append(box,play,phrase,input,origin,del,audio);return row;
}
$('findPhrase').oninput=$('origin').onchange=drawLibrary;
$('order').onclick=()=>{direction*=-1;$('order').textContent=direction===1?'日付 ↑':'日付 ↓';drawLibrary()};
$('checkVisible').onchange=e=>{
 for(const c of visible)if(e.target.checked)picked.add(c.key);else picked.delete(c.key);
 drawLibrary();
};
function reportExport(){
 const checked=visible.filter(c=>picked.has(c.key));
 const items=(checked.length?checked:visible).filter(c=>!$('fresh').checked||!c.exported);
 $('language').textContent='原文の言語　'+labels[group];
 const missing=items.filter(c=>!c.japanese.trim()).length;
 $('report').textContent=(checked.length?'選択中':'表示中')+'のうち '+items.length+' 件'+(missing?'　一覧で日本語訳を入力してください（'+missing+' 件）':'');
 $('startExport').disabled=!items.length||!!missing||busy;
 return items;
}
$('fresh').onchange=reportExport;
let probeId=0;
async function checkRecorder(request=false){
 const id=++probeId,status=$('recorderStatus');
 status.textContent='RL Recorder を確認中…';
 let ok=false,allowed=false,timer;
 try{
  if(request)await browser.permissions.request({permissions:['nativeMessaging']});
  allowed=await hasNativePermission();
  if(allowed){
   const reply=await Promise.race([browser.runtime.sendNativeMessage('rl_study.recorder',{op:'reset'}),
    new Promise(resolve=>{timer=setTimeout(resolve,4000)})]);
   ok=reply?.ok===true;
  }
 }catch{}finally{clearTimeout(timer)}
 if(id===probeId){
  status.textContent=ok?'WASAPI · 連携済み':allowed?'未連携 · RL Recorder が応答しません':'未連携 · Firefox の許可が必要です';
  status.dataset.connected=String(ok);
  $('recorderHelp').hidden=ok;
  $('recorderHelp').open=!ok;
 }
 return ok;
}
$('checkRecorder').onclick=()=>checkRecorder(true);
$('prepare').onclick=()=>{
 if(busy)return;
 reportExport();dialog.showModal();
 rpc('enable-export-subtitles').catch(()=>{$('report').textContent+='　動画タブを再読み込みすると字幕を再開できます。'});
 checkRecorder();
};
$('dismiss').onclick=$('closeDialog').onclick=()=>dialog.close();
$('startExport').onclick=async()=>{
 const items=reportExport().map(c=>({...c,images:c.images||[]}));
 if($('startExport').disabled)return;
 const wasapi=$('wasapi').checked;
 $('startExport').disabled=true;
 let snap=false;
 try{
  const access={origins:['<all_urls>']};
  await browser.permissions.request(wasapi?{...access,permissions:['nativeMessaging']}:access).catch(()=>false);
  if(wasapi&&!await checkRecorder())return;
  snap=await browser.permissions.contains(access);
 }finally{$('startExport').disabled=false}
 if(!dialog.open)return;
 dialog.close();
 try{
  if(!snap)notice('撮影の許可がないため、保存済みの画像のみを使います。');
  const padding=wasapi?1:0;
  for(const item of items){
   item.padding=padding;
   item.snapshot=wasapi&&snap;
  }
  if(snap && !wasapi){
   await fillPictures(items);
   if(stop){notice('画像取得を停止しました。');return}}
  const batch=recordingBatch(items,SQLPromise,JSZip);
  if(wasapi){batch.loopback=true;batch.padding=padding;}
  await convertAll(batch);
  const missing=items.filter(c=>!c.images.length||c.snapshot&&c.pictureError);
  if(snap&&missing.length&&!stop){
   const info='画像取得失敗 '+missing.length+'件。'+(missing[0].pictureError||'映像を取得できませんでした。')+' 一覧で画像を追加できます。';
   $('history').textContent+='\n'+info;diagnostic.open=true;
   await browser.storage.local.set({lastConversion:$('history').textContent});
  }
 }catch(e){notice(e.message,'error')}
};
browser.storage.onChanged.addListener((changes,area)=>{if(area==='local'&&Object.keys(changes).some(k=>k.startsWith('fav:')||k.startsWith('question:fav:')||k.startsWith('exported:fav:')))favorites()});
favorites();
