import {identifySource} from './source.mjs';

function getWorldForKind(kind) {
  return kind === 'netflix' ? 'MAIN' : 'ISOLATED';
}

async function getVideoMetadata(tabId, world) {
  const [result] = await browser.scripting.executeScript({
    target: {tabId},
    world,
    func: () => {
      const v = globalThis.__lrOriginalAudioCapture_v1?.video;
      if (!v?.isConnected || v.seeking || v.readyState<2) return null;

      // Visible connected video: bounded rect with non-zero dimensions
      const r = v.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) return null;

      // Playing and not paused
      if (v.paused || v.ended) return null;

      // currentTime advancing - compare with last known
      const currentTime = v.currentTime;

      // getVideoPlaybackQuality if available
      let totalVideoFrames = 0;
      if (v.getVideoPlaybackQuality) {
        const q = v.getVideoPlaybackQuality();
        totalVideoFrames = q.totalVideoFrames ?? 0;
      }

      return {
        currentTime,
        frameCount: v.frameCount ?? 0,
        paused: v.paused,
        rect: {
          x: Math.ceil(scrollX+Math.max(0,r.left)),
          y: Math.ceil(scrollY+Math.max(0,r.top)),
          width: Math.floor(Math.min(innerWidth,r.right)-Math.max(0,r.left)),
          height: Math.floor(Math.min(innerHeight,r.bottom)-Math.max(0,r.top))
        },
        totalVideoFrames
      };
    }
  });
  return result?.result;
}

export async function watchFrames(tabId, segments, signal) {
  const photos=segments.map(()=>[]);
  const key=segments[0].key;
  const active=async()=>{
    const tab=await browser.tabs.get(tabId);
    return tab.active && identifySource(tab.url)?.key===key;
  };
  const world=getWorldForKind(segments[0].kind);
  let previous;
  while(!signal.aborted){
    await new Promise(resolve=>setTimeout(resolve,65));
    if(signal.aborted)break;
    try{
      const frame=await getVideoMetadata(tabId,world);
      const prior=previous;
      previous=frame;
      if(!frame || !prior || frame.paused || frame.currentTime<=prior.currentTime)continue;
      if(frame.totalVideoFrames>0 && frame.totalVideoFrames<=prior.totalVideoFrames)continue;
      const {rect,currentTime:t}=frame;
      if(rect.width<100||rect.height<60)continue;
      const due=[];
      for(const [i,s] of segments.entries()){
        if(!s.snapshot||t<s.start||t>=s.end)continue;
        if(!photos[i].length)due.push([i,0]);
        else if(s.end-t<=Math.min(.22,(s.end-s.start)/2))due.push([i,1]);
      }
      if(!due.length || !(await active()) || signal.aborted)continue;
      const url=await browser.tabs.captureTab(tabId,{rect,format:'jpeg',quality:88,scale:Math.min(1,640/rect.width)});
      if(!await active() || signal.aborted)break;
      for(const [i,slot] of due){
        if(!url || photos[i].includes(url))continue;
        photos[i][slot]=url;
      }
    }catch{ if(signal.aborted)break; }
  }
  return photos;
}

export async function hideControls(tabId, kind) {
  const selectors=kind==='netflix'
    ? '.watch-video--bottom-controls-container,.watch-video--top-controls-container,.watch-video--progress-bar,[data-uia="timeline"],[data-uia="scrubber"],[data-uia="controls-standard"],[data-uia="video-controls"],.PlayerControlsNeo__layout,.watch-video--player-view [role="slider"]'
    : '.ytp-chrome-bottom,.ytp-chrome-top,.ytp-progress-bar-container,.ytp-gradient-bottom,.ytp-gradient-top,.ytp-bezel,.ytp-pause-overlay,.ytp-large-play-button';
  const rule={target:{tabId},origin:'USER',css:selectors+',#rl-study-overlay{opacity:0!important;transition:none!important;pointer-events:none!important}'};
  await browser.scripting.insertCSS(rule);
  return ()=>browser.scripting.removeCSS(rule);
}
