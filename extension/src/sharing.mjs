export function shareError(code,message) {return Object.assign(new Error(message),{code});}

// Keep the chooser's owning tab visible. Opening it from a background panel can
// leave the permission dialog hidden behind the new capture tab.
export async function focusConverterTab(api,doc=globalThis.document) {
  const tab=await api.tabs.getCurrent();
  if(tab?.id==null)throw shareError('SHARE_FOCUS_FAILED','操作画面を前面にできません。拡張機能を開き直してください。');
  await api.windows.update(tab.windowId,{focused:true});
  await api.tabs.update(tab.id,{active:true});
  if(doc && doc.visibilityState!=='visible') {
    await new Promise((resolve,reject)=> {
      const done=()=>{if(doc.visibilityState==='visible'){cleanup();resolve();}};
      const timeout=setTimeout(()=>{cleanup();reject(shareError('SHARE_FOCUS_FAILED','操作画面が前面にありません。ChromeでLR Original Audioを開いてやり直してください。'));},3000);
      function cleanup(){clearTimeout(timeout);doc.removeEventListener('visibilitychange',done);}
      doc.addEventListener('visibilitychange',done);done();
    });
  }
  return tab;
}

export async function chooseSharedAudio(api,onRequest=()=>{},doc=globalThis.document,cancelled=()=>false) {
  await focusConverterTab(api,doc);
  if(cancelled())throw shareError('SHARE_CANCELLED','音声共有を停止しました。');
  return new Promise((resolve,reject)=> {
    const requestId=api.desktopCapture.chooseDesktopMedia(['tab','audio'],(id,options)=> {
      onRequest(null);
      const error=api.runtime.lastError;
      if(error)return reject(shareError('SHARE_PICKER_FAILED',`音声共有を開始できません: ${error.message}`));
      if(!id)return reject(shareError('SHARE_CANCELLED','音声共有をキャンセルしました。もう一度コンバートを押すと再開できます。'));
      if(!options?.canRequestAudioTrack)return reject(shareError('SHARE_NO_AUDIO','音声共有がOFFです。「タブの音声を共有」をONにして選び直してください。'));
      resolve(id);
    });
    onRequest(requestId);
  });
}

// Search the coloured header rather than relying on a fixed y=40 pixel. Chrome
// zoom, display scaling, and the captured resolution can change its height.
export function matchesCapturePattern(pixels,width,height,colors) {
  if(!Number.isInteger(width)||!Number.isInteger(height)||width<16||height<4||pixels.length<width*height*4||
    !Array.isArray(colors)||colors.length!==8||colors.some(c=>!/^[\da-f]{6}$/i.test(c)))return false;
  const expected=colors.map(hex=>[0,2,4].map(n=>parseInt(hex.slice(n,n+2),16)));
  const limit=Math.min(height-1,480);
  for(let y=2;y<limit;y+=4) {
    let matched=true;
    for(let i=0;i<8 && matched;i++) {
      const x=Math.min(width-2,Math.max(1,Math.floor(width*(i+.5)/8))),offset=(y*width+x)*4;
      for(let c=0;c<3;c++) {
        const average=(pixels[offset-4+c]+pixels[offset+c]+pixels[offset+4+c])/3;
        if(Math.abs(average-expected[i][c])>=40){matched=false;break;}
      }
    }
    if(matched)return true;
  }
  return false;
}
