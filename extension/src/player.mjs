// Injected in ISOLATED world on YouTube; MAIN on Netflix for its playback controls.
// Imported card HTML is never executed.
export async function playerOperation(operation, data = {}) {
  try {
  const stateKey = '__lrOriginalAudioCapture_v1';
  const ctl=globalThis.__rlCue11;
  function adPlaying() {return Boolean(document.querySelector('.html5-video-player.ad-showing, .html5-video-player.ad-interrupting'));}
  function mediaIdentity() {
    const u=new URL(location.href);
    if (/netflix\.com$/.test(u.hostname)) return `netflix:${/^\/watch\/(\d+)/.exec(u.pathname)?.[1]}`;
    if (/bilibili\.com$/.test(u.hostname)) {
      let id=/^\/(?:[a-z]{2}(?:-[a-z]{2})?\/)?video\/((?:BV[0-9A-Za-z]+|av\d+))\/?/i.exec(u.pathname)?.[1] || u.pathname;
      if (/^av\d+$/i.test(id)) id = id.toLowerCase();
      if (/^bv/i.test(id)) id = "BV"+id.slice(2);
      const p=/^\d+$/.test(u.searchParams.get('p') || '') ? u.searchParams.get('p') : '1';
      return `bilibili:${id}?p=${p}`;
    }
    return `youtube:${u.searchParams.get('v') ?? u.pathname}`;
  }
  function pause(state) {
    ctl.pause(state.video,state.driver);
  }
  function restore(state) {
    if (!state) return;
    if(state.pending){state.cancel();return;}
    pause(state);
    state.video.playbackRate=state.previous.rate;
    state.video.muted=state.previous.muted;
    state.video.volume=state.previous.volume;
    if (state.loopback && Number.isFinite(state.previous.time)) {
      try {
        const duration=state.video.duration;
        const target=Math.max(0,Number.isFinite(duration)?Math.min(state.previous.time,duration):state.previous.time);
        if (state.driver?.seek) Promise.resolve(state.driver.seek(target*1000)).catch(()=>{});
        if(!state.driver?.seek)state.video.currentTime=target;
      } catch {}
    }
    delete globalThis[stateKey];
  }
  if (operation === 'abort') {
    const s=globalThis[stateKey];
    if(s?.cancel) s.cancel(new Error('取得を停止しました。'));
    else restore(s);
    return {ok:true};
  }
  if (operation === 'restore') {restore(globalThis[stateKey]);return {ok:true};}
  if (operation === 'prepare') {
    restore(globalThis[stateKey]);
    if (adPlaying()) throw new Error('広告が再生中です。広告が終わってから取得してください。');
    const loopback=Boolean(data.loopback);
    // A Netflix track change can replace the video after the metadata probe.
    const identity=mediaIdentity();
    const pending={pending:true,cancel(){pending.cancelled=true;}};
    globalThis[stateKey]=pending;
    let video,driver;
    const until=Date.now()+12000;
    try{
      for(;;){
        if(pending.cancelled || globalThis[stateKey]!==pending)throw Error('取得を停止しました。');
        if(identity!==mediaIdentity())throw Error('動画が変更されました。');
        const area=v=>{const r=v.getBoundingClientRect();return r.width*r.height};
        const candidate=[...document.querySelectorAll('video')]
          .filter(v=>v.isConnected!==false && v.readyState>=1 && Number.isFinite(v.duration) && v.duration>0 && !v.error)
          .sort((a,b)=>area(b)-area(a))[0];
        driver=null;
        const netflix=identity.startsWith('netflix:');
        if(netflix){
          try{
            const api=globalThis.netflix?.appContext?.state?.playerApp?.getAPI?.()?.videoPlayer;
            const players=(api?.getAllPlayerSessionIds?.()||[]).map(id=>api.getVideoPlayerBySessionId(id)).filter(Boolean);
            driver=players.find(p=>String(p.getMovieId?.())===identity.split(':')[1]) ||
              (players.length===1 && players[0].getMovieId?.()==null?players[0]:null);
          }catch{}
        }
        if(candidate && candidate===video && (!netflix || (driver?.seek && driver?.play)))break;
        video=candidate;
        if(Date.now()>=until)throw Error('動画プレイヤーの準備が12秒以内に完了しませんでした。再生制限やログイン状態を確認してください。');
        await new Promise(resolve=>setTimeout(resolve,100));
      }
    }finally{if(globalThis[stateKey]===pending)delete globalThis[stateKey];}
    if (!video) throw new Error('動画が見つかりません。動画を一度再生してから接続してください。');
    const validLoopback=loopback && Number.isFinite(data.start) && Number.isFinite(data.end) && data.start>=0 && data.start<video.duration && data.end>data.start;
    if (!Number.isFinite(video.duration) || (loopback ? !validLoopback : data.end > video.duration+0.3)) throw new Error('指定した時刻が動画の範囲外です。ライブ配信には対応していません。');
    const previous={rate:video.playbackRate,muted:video.muted,volume:video.volume,...(loopback?{time:video.currentTime}:{})};
    const state={video,driver,previous,identity:mediaIdentity(),start:data.start,end:Math.min(data.end,video.duration),...(loopback?{loopback:true}:{})};
    globalThis[stateKey]=state;
    pause(state); video.playbackRate=1; video.muted=true;
    try {
      await new Promise((resolve,reject) => {
        const limit=Date.now()+20000;
        const timer=setInterval(()=> {
          if (!video.isConnected) finish(new Error('動画プレイヤーが置き換わりました。'));
          else if (Date.now()>limit) finish(new Error('指定時刻への移動が完了しません。ページを再読み込みして再接続してください。'));
          else if (!video.seeking && video.readyState>=2 && Math.abs(video.currentTime-data.start)<0.25) finish();
        },50);
        function finish(error) {clearInterval(timer);state.cancel=null;error?reject(error):resolve();}
        state.cancel=error=>finish(error);
        Promise.resolve(ctl.seek(video,state,state.driver)).catch(error=>finish(error));
      });
      return loopback ? {time:video.currentTime,url:location.href,start:state.start,end:state.end} : {time:video.currentTime,url:location.href};
    } catch(e) {restore(state);throw e;}
  }
  const state=globalThis[stateKey];
  if (!state) throw new Error('動画の準備が失われました。再接続してください。');
  if (operation === 'play') {
    const video=state.video;
    const loopback=Boolean(state.loopback);
    return await new Promise((resolve,reject)=> {
      let retried=false,started=null, startMedia=null,finished=false;
      const requested=Date.now(), preparedTime=video.currentTime;
      const deadline=Date.now()+Math.min(145000, (state.end-state.start)*1000+20000);
      function cleanup() {finished=true;clearInterval(timer);video.removeEventListener('playing',onPlaying);if (loopback) video.removeEventListener('waiting',onWaiting);state.cancel=null;}
      function fail(error) {if(finished)return;cleanup();pause(state);reject(error);}
      function onPlaying() {if(!loopback && started===null) {started=Date.now();startMedia=video.currentTime;}if(loopback) video.muted=false;}
      function onWaiting() {if(started!==null && !video.paused) fail(new Error('バッファリングを検出しました。もう一度取得してください。'));}
      const timer=setInterval(()=> {
        if (mediaIdentity()!==state.identity) return fail(new Error('取得中に動画ページが変わりました。'));
        if (Date.now()>deadline) return fail(new Error('再生が進みません。自動一時停止をOFFにして再試行してください。'));
        if (adPlaying()) return fail(new Error('広告を検出したため、この音声は保存しませんでした。'));
        if (video.error || !video.isConnected) return fail(new Error('動画プレイヤーの接続が切れました。'));
        if(loopback && video.muted) video.muted=false;
        if(started===null && !video.paused && video.currentTime>(loopback?preparedTime:state.start)+.005){
          started=Date.now();startMedia=video.currentTime;
        }
        if(!retried && loopback && state.identity.startsWith('netflix:') && started===null &&
           video.paused && !video.seeking && Date.now()-requested>700){
          retried=true;
          video.play().catch(e=>{
            if(!finished && started===null && e.name==='NotAllowedError')fail(Error('Firefoxが音声付き再生をブロックしました。'));
          });
        }
        if(started===null && Date.now()-requested>6000)return fail(Error('再生開始を確認できません'));
        if (started===null) return;
        const endMedia=video.currentTime, ended=Date.now();
        if (ctl.autoPause ? ctl.autoPause(video,state,state.start,endMedia,state.driver) : ctl.reached(state,state.start,endMedia)) {
          if(!ctl.autoPause)pause(state);
          cleanup();return resolve({started,ended,startMedia,endMedia});
        }
        if (video.paused) return fail(new Error('途中で一時停止しました。Language Reactorの自動一時停止をOFFにしてください。'));
        if (video.playbackRate!==1) return fail(new Error('取得中に再生速度が変わりました。'));
        if (loopback) {
          if (video.seeking) return fail(new Error('再生中のシークを検出しました。もう一度取得してください。'));
          const elapsed=Date.now()-started;
          if (elapsed>1000 && Math.abs((video.currentTime-startMedia)-elapsed/1000)>0.35) return fail(new Error('再生のずれまたはバッファリングを検出しました。もう一度取得してください。'));
        } else if (Date.now()-started>1200 && Math.abs((video.currentTime-startMedia)-(Date.now()-started)/1000)>0.65) return fail(new Error('バッファリングまたはシークを検出しました。もう一度取得してください。'));
      },20);
      state.cancel=fail;
      video.addEventListener('playing',onPlaying);
      if (loopback) {
        video.addEventListener('waiting',onWaiting);
        video.muted=false;video.volume=1;
      } else video.muted=true;
      ctl.play(video,state.driver).catch(e=>fail(e.name==='NotAllowedError'?new Error(loopback?'Firefoxが音声付き再生をブロックしました。対象サイトの自動再生で「音声と動画を許可」を選択してください。':'Firefoxがミュートでの自動再生もブロックしました。'):e));
    });
  }
  throw new Error('不明なプレイヤー操作です。');
  } catch(error) {return {error:error.message};}
}
