import {getClip,putClip} from './store.mjs';
export async function digest(value){
 const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(value)));
 return Array.from(new Uint8Array(bytes),x=>x.toString(16).padStart(2,'0')).join('');
}
export async function audioName(c){
 return 'audio-'+await digest([c.url,c.lang,c.start,c.end,c.text,...(c.padding?[c.padding]:[])])+'.wav';
}
export async function saveAudio(item,blob){
 const name=await audioName(item);
 await putClip(name,{blob});
 await browser.storage.local.set({['ready:'+name]:blob.size});
}
export async function readAudio(item){
 const name=await audioName(item);
 let clip=await getClip(name);
 if(!clip){
   const {rlConfig:c}=await browser.storage.local.get('rlConfig');
   if(c?.audio&&c.backend) {
     const reply=await browser.runtime.sendMessage({backup:'audio',name});
     if(reply?.error)throw Error(reply.error);
     clip=await getClip(name);
   }
 }
 return clip?.blob||null;
}
