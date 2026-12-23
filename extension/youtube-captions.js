// Observe only caption responses loaded by YouTube itself. No requests, cookies,
// headers, signed URLs, or responses from other endpoints are retained.
(() => {
  const key='__lrOriginalYoutubeCaptions_v1';
  if(globalThis[key])return;
  const cache=new Map(),requests=new WeakMap(),listening=new WeakSet();
  const normalize=s=>String(s??'').toLowerCase().replace(/_/g,'-').replace(/zh-tw|zh-hk/g,'zh-hant').replace(/zh-cn|zh-sg/g,'zh-hans');
  function identity(address) {
    try {
      const u=new URL(address,location.href),videoId=u.searchParams.get('v');
      if(u.origin!==location.origin || u.pathname!=='/api/timedtext' || !/^[\w-]{11}$/.test(videoId??''))return null;
      const target=u.searchParams.get('tlang'),source=normalize(u.searchParams.get('lang'));
      return {videoId,language:normalize(target||source),from:target?source||'unknown':''};
    }catch{return null;}
  }
  function remember(id,text) {
    if(!id || typeof text!=='string' || !text.trim() || text.length>15*1024*1024)return;
    try {
      let cues;
      if(text.trimStart().startsWith('{')) {
        const events=JSON.parse(text).events;
        if(!Array.isArray(events))return;
        cues=events.filter(e=>e.segs && Number(e.dDurationMs)>0).map(e=>({start:Number(e.tStartMs)/1000,end:(Number(e.tStartMs)+Number(e.dDurationMs))/1000,text:e.segs.map(s=>s.utf8??'').join('')}));
      }else if(text.trimStart().startsWith('<')) {
        const doc=new DOMParser().parseFromString(text,'application/xml');
        if(doc.querySelector('parsererror'))return;
        cues=[...doc.querySelectorAll('p[t], text[start]')].map(p=> {
          const milliseconds=p.hasAttribute('t'),start=Number(p.getAttribute(milliseconds?'t':'start'))/(milliseconds?1000:1);
          const duration=Number(p.getAttribute(milliseconds?'d':'dur'))/(milliseconds?1000:1);
          const clone=p.cloneNode(true);for(const br of clone.querySelectorAll('br'))br.replaceWith(doc.createTextNode('\n'));
          return {start,end:start+duration,text:clone.textContent};
        });
      }
      cues=cues?.filter(c=>Number.isFinite(c.start)&&c.start>=0&&Number.isFinite(c.end)&&c.end>c.start&&c.text.trim());
      if(!cues?.length || cues.length>25000)return;
      const name=id.videoId+'|'+id.language+'|'+id.from;cache.delete(name);cache.set(name,{...id,cues});
      while(cache.size>8)cache.delete(cache.keys().next().value);
    }catch{} // Observing a response must never interrupt the player.
  }
  Object.defineProperty(globalThis,key,{configurable:true,value:{read(videoId,language,from='') {
    const wanted=normalize(language);
    const original=normalize(from);
    const exact=cache.get(videoId+'|'+wanted+'|'+original);if(exact)return exact.cues;
    // Regionless Chinese must not substitute a known opposite script.
    return [...cache.values()].reverse().find(c=>c.videoId===videoId && c.from===original && (!wanted || c.language===wanted || c.language.split('-')[0]===wanted.split('-')[0] && !(wanted.includes('hant')&&c.language.includes('hans')) && !(wanted.includes('hans')&&c.language.includes('hant'))))?.cues ?? null;
  }}});
  const originalFetch=globalThis.fetch;
  if(originalFetch)globalThis.fetch=function(...args) {
    const id=identity(typeof args[0]==='string'||args[0] instanceof URL?args[0]:args[0]?.url);
    const promise=Reflect.apply(originalFetch,this,args);
    if(id)promise.then(response=> {
      if(response.ok)response.clone().text().then(text=>remember(id,text)).catch(()=>{});
    },()=>{}).catch(()=>{});
    return promise;
  };
  if(globalThis.XMLHttpRequest) {
    const proto=XMLHttpRequest.prototype,open=proto.open;
    proto.open=function(method,address,...rest) {
      requests.set(this,identity(address));
      if(!listening.has(this)) {
        listening.add(this);this.addEventListener('load',()=> {
          try {
            if(this.status>=200 && this.status<300)remember(requests.get(this),this.responseType==='json'?JSON.stringify(this.response):this.responseText);
          }catch{}
        });
      }
      return Reflect.apply(open,this,[method,address,...rest]);
    };
  }
})();
