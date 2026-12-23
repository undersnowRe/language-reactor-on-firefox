// Runs in the media page's MAIN world.
export async function mediaMetadata(operation,language='',from='',forceTranslate=false) {
  try {
    const settingsKey='__lrOriginalAudioSettings_v2';
    if(operation==='restore') {
      const saved=globalThis[settingsKey],toggle=document.querySelector('#autoPause.lln-toggle');
      if(saved?.autoPause && toggle){toggle.checked=true;toggle.dispatchEvent(new Event('change',{bubbles:true}));}
      delete globalThis[settingsKey];return {};
    }
    const video=[...document.querySelectorAll('video')].sort((a,b)=>b.clientWidth*b.clientHeight-a.clientWidth*a.clientHeight)[0];
    if(operation==='probe')return {ready:Boolean(video?.readyState>=1 && Number.isFinite(video.duration))};
    if(!video)throw new Error('動画が見つかりません。ログインや再生制限の表示を確認してください。');
    const autoPause=document.querySelector('#autoPause.lln-toggle');
    if(operation!=='study' && autoPause?.checked) {
      globalThis[settingsKey] ??= {autoPause:true};
      autoPause.checked=false;autoPause.dispatchEvent(new Event('change',{bubbles:true}));
    }
    const normalize=lang=>String(lang??'').toLowerCase().replace(/_/g,'-').replace(/^cmn(?=-|$)/,'zh').replace(/zh-tw|zh-hk/g,'zh-hant').replace(/zh-cn|zh-sg/g,'zh-hans');
    function score(lang,audio=false) {
      const desired=normalize(language),actual=normalize(lang);
      if(!desired)return 1;
      if(actual===desired)return 100;
      if(actual.split('-')[0]!==desired.split('-')[0])return 0;
      if(!audio && ((desired.includes('hant') && actual.includes('hans')) || (desired.includes('hans') && actual.includes('hant'))))return 0;
      return 50;
    }
    function nativeCues() {
      const tracks=[...video.textTracks].filter(t=>t.cues?.length && score(t.language)>0).sort((a,b)=>score(b.language)-score(a.language));
      const track=tracks[0];
      return track ? [...track.cues].map(c=>({start:c.startTime,end:c.endTime,text:c.text ?? ''})) : null;
    }
    const isNetflix=/^(?:www\.)?netflix\.com$/.test(location.hostname);
    if(!isNetflix) {
      if(operation==='audio')return {};
      const player=document.getElementById('movie_player');
      const response=player?.getPlayerResponse?.() ?? globalThis.ytInitialPlayerResponse;
      const tracks=response?.captions?.playerCaptionsTracklistRenderer?.captionTracks ?? [];
      const videoId=new URL(location.href).searchParams.get('v');
      if(operation==='study' && videoId && response?.videoDetails?.videoId && response.videoDetails.videoId!==videoId)
        throw Error('動画の字幕を切り替えています');
      if(!forceTranslate&&!from){const cues=nativeCues();if(cues)return {cues};}
      const urls=[];
      const failures=new Set();
      const matching=tracks.filter(t=>t.baseUrl && score(t.languageCode)>0)
        .sort((a,b)=>score(b.languageCode)-score(a.languageCode) || Number(a.kind==='asr')-Number(b.kind==='asr'));
      const translate=operation==='study' && from && (forceTranslate || !matching.length);
      if(translate){
        matching.length=0;
        const candidates=tracks.filter(t=>t.baseUrl && t.isTranslatable!==false &&
          normalize(t.languageCode).split('-')[0]===normalize(from).split('-')[0]);
        candidates.sort((a,b)=>Number(normalize(b.languageCode)===normalize(from))-Number(normalize(a.languageCode)===normalize(from)));
        matching.push(...candidates);
        if(!matching.length)throw Error('この原文字幕はYouTubeの自動翻訳に対応していません。');
      }
      const captured=()=>globalThis.__lrOriginalYoutubeCaptions_v1?.read(videoId,language,translate?matching[0].languageCode:'');
      const cached=captured();if(cached?.length)return {cues:cached};
      // Let the real player request its captions. A bare baseUrl can return an
      // empty 200 even though the player's normal caption request succeeds.
      if(globalThis.__lrOriginalYoutubeCaptions_v1 && player?.setOption && matching.length) {
        let previous,restore=false;
        try {
          previous=player.getOption?.('captions','track')??{};restore=true;
          player.loadModule?.('captions');
          const until=Date.now()+12000;let selected=false;
          while(Date.now()<until) {
            const loaded=captured();if(loaded?.length)return {cues:loaded};
            const available=player.getOption?.('captions','tracklist')??[];
            const target=available.filter(t=>score(t.languageCode)>0).sort((a,b)=>score(b.languageCode)-score(a.languageCode)||Number(a.kind==='asr')-Number(b.kind==='asr'))[0];
            if(!selected && (target || Date.now()>until-10000)) {
              const source=available.find(t=>t.languageCode===matching[0].languageCode && t.kind===matching[0].kind)??matching[0];
              const translationLanguage=(player.getOption?.('captions','translationLanguages')??[]).find(t=>normalize(t.languageCode)===normalize(language))??{languageCode:language};
              const track=translate?{...source,translationLanguage}:target??matching[0];
              player.setOption('captions','track',{...track});
              player.setOption('captions','reload',true);selected=true;
            }
            await new Promise(resolve=>setTimeout(resolve,200));
          }
          failures.add('プレイヤー側の字幕を受信できません');
        }catch{failures.add('プレイヤー側の字幕読込に失敗');}
        finally {if(restore)try{player.setOption('captions','track',previous);}catch{}}
      }
      for(const track of matching.slice(0,4)) {
        let url;
        try {url=new URL(track.baseUrl,location.href);} catch {continue;}
        if(url.origin!=='https://www.youtube.com' || url.pathname!=='/api/timedtext' || url.username || url.password)continue;
        url.searchParams.set('fmt','json3');
        if(translate)url.searchParams.set('tlang',language);
        if(urls.includes(url.href))continue;
        urls.push(url.href);
      }
      // Try within the active YouTube session before requesting from the worker.
      const deadline=AbortSignal.timeout(10000);
      for(const url of urls) {
        try {
          const response=await fetch(url,{credentials:'same-origin',redirect:'error',signal:deadline});
          if(!response.ok){failures.add(`ページ側 HTTP ${response.status}`);continue;}
          const text=await response.text();
          if(text.length>15*1024*1024){failures.add('ページ側の応答が大きすぎます');continue;}
          if(!text.trim()){failures.add('ページ側の応答が空です');continue;}
          const events=JSON.parse(text).events;
          if(!Array.isArray(events) || !events.some(event=>event?.segs?.some(seg=>seg.utf8?.trim()) && event.dDurationMs>0)) {
            failures.add('ページ側の応答に字幕がありません');continue;
          }
          return {text,format:'json3'};
        } catch(error) {
          failures.add(deadline.aborted?'ページ側の通信がタイムアウト':error instanceof SyntaxError?'ページ側の応答がJSONではありません':'ページ側の通信に失敗');
          if(deadline.aborted)break;
        }
      }
      if(urls.length)return {urls,format:'json3',failures:[...failures]};
      throw new Error('対象言語のYouTube字幕が見つかりません。字幕がない動画は時刻の入力が必要です。');
    }
    if(forceTranslate&&from)throw Error('Netflixでは動画の字幕（CC）を選択してください。');
    const app=globalThis.netflix?.appContext?.state?.playerApp;
    const manager=app?.getAPI?.()?.videoPlayer;
    const sessionIds=manager?.getAllPlayerSessionIds?.() ?? [];
    const movieId=/\/watch\/(\d+)/.exec(location.pathname)?.[1];
    let sessionId=sessionIds.at(-1),player;
    for(const id of sessionIds) {const p=manager.getVideoPlayerBySessionId(id);if(String(p?.getMovieId?.())===movieId){player=p;sessionId=id;break;}}
    player ??= sessionId ? manager.getVideoPlayerBySessionId(sessionId) : null;
    if(!player) {const cues=nativeCues();if(cues)return {cues};throw new Error('Netflixのプレイヤーを取得できません。ログイン状態を確認してください。');}
    const audioTracks=player.getAudioTrackList?.() ?? [];
    if(operation!=='study' && language && audioTracks.length) {
      const matches=audioTracks.filter(t=>score(t.bcp47 ?? t.language,true)>0 && !/assistive|description/i.test(t.rawTrackType ?? t.type ?? ''));
      matches.sort((a,b)=>score(b.bcp47??b.language,true)-score(a.bcp47??a.language,true) || Number(Boolean(b.isOriginal))-Number(Boolean(a.isOriginal)));
      if(!matches.length)throw new Error(`Netflixにカードの言語 (${language}) の音声トラックがありません。`);
      await Promise.resolve(player.setAudioTrack?.(matches[0]));
    }
    if(operation==='audio')return {};
    const tracks=(player.getTimedTextTrackList?.() ?? []).filter(t=>!t.isNoneTrack && !t.isForcedNarrative && !t.isImageBased && score(t.bcp47)>0);
    tracks.sort((a,b)=>score(b.bcp47)-score(a.bcp47));
    const track=tracks[0];
    if(!track) {const cues=nativeCues();if(cues)return {cues};throw new Error(`Netflixに対象言語 (${language||'未指定'}) の字幕がありません。`);}
    const previousText=operation==='study'?player.getTimedTextTrack?.():null;
    try {
    await Promise.resolve(player.setTimedTextTrack?.(track));
    const limit=Date.now()+35000;
    while(Date.now()<limit) {
      const root=app.getState?.()?.videoPlayer?.cadmiumPlayerRepository?.playersById?.[sessionId];
      const stack=[{value:root,depth:0}],seen=new WeakSet();let visited=0;
      while(stack.length && visited++<30000) {
        const {value,depth}=stack.pop();
        if(!value || typeof value!=='object' || depth>24 || seen.has(value) || value instanceof ArrayBuffer || ArrayBuffer.isView(value))continue;
        seen.add(value);
        if(value.type==='timedtext' && String(value.trackId)===String(track.trackId) && Array.isArray(value.urls)) {
          const urls=value.urls.map(u=>u?.url).filter(u=>typeof u==='string' && u.startsWith('https://'));
          if(urls.length)return {urls,format:'ttml'};
        }
        for(const key of Object.keys(value)) {try {const child=value[key];if(child && typeof child==='object')stack.push({value:child,depth:depth+1});}catch{}}
      }
      const cues=nativeCues();if(cues)return {cues};
      await new Promise(resolve=>setTimeout(resolve,400));
    }
    throw new Error('Netflixの字幕データを取得できません。時刻を手動で指定するか、字幕付きで再生できる状態か確認してください。');
    } finally {
      if(previousText && previousText!==track){
        try{await player.setTimedTextTrack?.(previousText)}catch{}
      }
    }
  } catch(error) {return {error:error.message};}
}
