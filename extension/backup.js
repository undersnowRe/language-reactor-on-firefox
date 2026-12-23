import {nativeRoot} from './src/backup-files.mjs';
const $=id=>document.getElementById(id),local=browser.storage.local;
let {rlConfig:current,rlStatus:status}=await local.get(['rlConfig','rlStatus']);
let selected=current;
function tell(message,error=false){
 $('status').textContent=message;$('status').dataset.error=error;
}
function render(){
 $('path').textContent=selected?.backend?selected.folder+' ／ RL-Study.json':'保存先はこのPCです';
 $('save').disabled=!selected?.backend;
 $('now').disabled=!current?.backend||current!==selected;
 $('history').replaceChildren();
 for(const name of status?.history||[])$('history').add(new Option(name.slice(-13,-5)+'　端末 '+name.slice(6,14),name));
 $('restore').disabled=$('now').disabled||!$('history').value;
 if(status?.error)tell('同期保留中　'+status.error,true);
 else if(status?.time)tell('最終保存 '+new Date(status.time).toLocaleString()+'　フレーズ '+status.count+' 件 ／ 音声 '+status.clips+' 件');
}
if(current){$('audio').checked=current.audio!==false;$('auto').checked=current.auto!==false;$('images').checked=current.images!==false}
render();
async function run(action){
 document.querySelectorAll('button').forEach(b=>b.disabled=true);
 try{await action();render()}catch(e){render();tell(e.message,true)}
 finally{for(const id of ['choose','new','local'])$(id).disabled=false}
}
for(const id of ['choose','new'])$(id).onclick=()=>run(async()=>{
 if(!await browser.permissions.request({permissions:['nativeMessaging']}))throw Error('補助アプリへの接続許可が必要です');
 const root=await nativeRoot(id);
 selected={...root,backend:'native'};
 status=null;tell('保存先を確認し、「設定を保存して同期」を押してください。');
});
$('local').onclick=()=>run(async()=>{
 await local.set({rlConfig:{backend:null},rlStatus:null});
 selected=current=status=null;tell('フォルダ同期を停止しました。このPCのみで利用できます。');
});
async function sync(restore){
 tell('フォルダを確認しています…');
 status=await browser.runtime.sendMessage({backup:'sync',restore});
}
$('save').onclick=()=>run(async()=>{
 const {rlDevice=crypto.randomUUID()}=await local.get('rlDevice');
 selected=current={...selected,device:rlDevice,audio:$('audio').checked,auto:$('auto').checked,images:$('images').checked};
 await local.set({rlConfig:current,rlDevice,rlStatus:null});
 await sync();
});
$('now').onclick=()=>run(()=>sync());
$('restore').onclick=()=>{if(confirm('選択した日のお気に入りと設定を優先して統合しますか？'))run(()=>sync($('history').value))};
browser.storage.onChanged.addListener((changes,area)=>{
 if(area==='local'&&changes.rlStatus&&selected===current){status=changes.rlStatus.newValue;render()}
});
