let pending;
function open() {
  if (!pending) pending = new Promise((resolve,reject) => {
    const r = indexedDB.open('lr-original-audio',1);
    r.onupgradeneeded=()=>r.result.createObjectStore('clips');
    r.onsuccess=()=>resolve(r.result); r.onerror=()=>reject(r.error);
  });
  return pending;
}
async function run(mode, fn) {
  const db=await open();
  return new Promise((resolve,reject) => {
    const tx=db.transaction('clips',mode), req=fn(tx.objectStore('clips'));
    let result;
    req.onsuccess=()=>{result=req.result;};
    tx.oncomplete=()=>resolve(result); tx.onerror=()=>reject(tx.error); tx.onabort=()=>reject(tx.error ?? new Error('保存を中断しました。'));
  });
}
export const putClip=(key,value)=>run('readwrite',s=>s.put(value,key));
export const getClip=key=>run('readonly',s=>s.get(key));
export const deleteClip=key=>run('readwrite',s=>s.delete(key));
