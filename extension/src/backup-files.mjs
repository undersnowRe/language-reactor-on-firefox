const uuid=/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;
export function descriptor(obj){
 if(obj?.format!=='RLStudy'||obj.version!==1||!uuid.test(obj.id))throw Error('RL-Study.json を選択してください');
 return {format:'RLStudy',version:1,id:obj.id};
}
const asText=bytes=>new TextDecoder().decode(bytes);
export const bytes=obj=>new TextEncoder().encode(JSON.stringify(obj));
export const parse=data=>JSON.parse(asText(data));
async function host(msg){
 const result=await browser.runtime.sendNativeMessage('org.rlstudy.backup',msg);
 if(!result?.ok)throw Error(result?.error||'補助アプリに接続できません');
 return result.value;
}
export async function nativeRoot(op){
 const result=await host({op});
 return {...descriptor(result),folder:result.folder};
}
function base64(data){
 let s='';
 for(let i=0;i<data.length;i+=32768)s+=String.fromCharCode(...data.subarray(i,i+32768));
 return btoa(s);
}
export async function files(c){
 if(c.backend==='native'){
   const call=(op,name,extra)=>host({op,name,id:c.id,...extra});
   const names=new Set(await call('list'));
   return {names,async read(name){
     const parts=[];
     for(let offset=0;offset<268435456;offset+=393216){
       const part=atob(await call('read',name,{offset}));
       parts.push(Uint8Array.from(part,x=>x.charCodeAt(0)));
       if(part.length<393216)return new Uint8Array(await new Blob(parts).arrayBuffer());
     }
     throw Error('ファイルが大きすぎます');
   },async write(name,data){await call('write',name,{data:base64(data)});names.add(name)},
   remove:name=>call('remove',name)};
 }
 throw Error('保存先を選択してください');
}
