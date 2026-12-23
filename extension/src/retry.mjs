export async function retryCue(run,stopped,notify,wait=ms=>new Promise(r=>setTimeout(r,ms))){
  for(let retry=0;retry<=3;retry++){
    if(stopped())throw Error('停止しました');
    try{return await run()}
    catch(error){
      if(stopped()||retry===3||!/動画再生|録音不足|無音|録音データが空|開始時刻への移動|再生が進みません/.test(error.message)||/ブロック|保護された|切り替わり/.test(error.message))throw error;
      notify(retry+1,error.message);
      await wait(650*(retry+1));
    }
  }
}
