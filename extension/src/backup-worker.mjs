import {sync,relevant,retrieve} from './sync.mjs';
const local=browser.storage.local;
const setup=browser.runtime.getURL('backup.html');
const alarm='rl-backup';
let pending=Promise.resolve(),delay;
function queue(restore,manual=false){
 const job=pending.then(async()=>{
   const {rlConfig:c,rlStatus:status}=await local.get(['rlConfig','rlStatus']);
   if(!c?.backend||!manual&&!c.auto)return;
   try{
     const result=await sync(c,restore);
     await local.set({rlStatus:result});
     return result;
   }catch(e){
     await local.set({rlStatus:{...status,error:e.message}});
     throw e;
   }
 });
 pending=job.catch(()=>{});
 return job;
}
function trigger(){queue().catch(()=>{})}
async function configure(){
 const {rlConfig:c}=await local.get('rlConfig');
 if(c?.backend&&c.auto)browser.alarms.create(alarm,{periodInMinutes:3});
 else await browser.alarms.clear(alarm);
}
browser.runtime.onInstalled.addListener(async()=>{
 const {rlConfig}=await local.get('rlConfig');
 if(!rlConfig)await browser.tabs.create({url:setup});
 else await configure();
});
browser.runtime.onStartup.addListener(()=>{configure();trigger()});
browser.alarms.onAlarm.addListener(a=>{if(a.name===alarm)trigger()});
browser.storage.onChanged.addListener((changes,area)=>{
 if(area!=='local')return;
 if(changes.rlConfig)configure();
 if(Object.keys(changes).some(k=>relevant(k)||k.startsWith('ready:'))){
   clearTimeout(delay);delay=setTimeout(trigger,1500);
 }
});
browser.runtime.onMessage.addListener((msg,sender)=>{
 if(!msg.backup||sender.id!==browser.runtime.id)return;
 if(msg.backup==='audio'&&sender.url===browser.runtime.getURL('panel.html')){
   return local.get('rlConfig').then(({rlConfig})=>retrieve(rlConfig,msg.name)).catch(e=>({error:e.message}));
 }
 if(sender.url!==setup||msg.backup!=='sync')return;
 return queue(msg.restore,true).catch(e=>({error:e.message}));
});
