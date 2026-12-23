// Shared by the study overlay and the conversion player.
(()=>{
  const reached=(cue,previous,time)=>previous!=null&&previous<cue.end&&time>=cue.end;
  const seek=(video,cue,driver)=>{
    if(driver?.seek)return driver.seek(cue.start*1000);
    video.currentTime=cue.start;
  };
  const play=(video,driver)=>Promise.resolve(driver?.play?driver.play():video.play());
  const pause=(video,driver)=>{
    try{driver?.pause?.()}catch{}
    try{video?.pause?.()}catch{}
  };
  const start=(video,cue,driver)=>Promise.resolve().then(()=>seek(video,cue,driver)).then(()=>play(video,driver));
  const autoPause=(video,cue,previous,time,driver)=>{
    if(!reached(cue,previous,time))return false;
    pause(video,driver);
    return true;
  };
  globalThis.__rlCue11=Object.freeze({seek,play,reached,pause,start,autoPause});
})();
