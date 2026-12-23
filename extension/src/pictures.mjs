export function hasPicture(pixels){
 let bright=0,min=255,max=0;
 for(let i=0;i<pixels.length;i+=4){
  const y=(pixels[i]+2*pixels[i+1]+pixels[i+2])/4;
  if(y>25)bright++;
  min=Math.min(min,y);max=Math.max(max,y);
 }
 return bright>pixels.length/4*.08 && max-min>18;
}
export async function jpeg(blob,automatic=false){
 const bitmap=await createImageBitmap(blob);
 try{
  const scale=Math.min(1,640/bitmap.width,480/bitmap.height);
  const canvas=document.createElement('canvas');
  const w=canvas.width=Math.max(1,Math.round(bitmap.width*scale));
  const h=canvas.height=Math.max(1,Math.round(bitmap.height*scale));
  const ctx=canvas.getContext('2d');
  ctx.drawImage(bitmap,0,0,w,h);
  if(automatic&&!hasPicture(ctx.getImageData(Math.floor(w/4),Math.floor(h/4),Math.floor(w/2),Math.floor(h/2)).data))return null;
  return canvas.toDataURL('image/jpeg',.84).split(',')[1];
 }finally{bitmap.close()}
}
export function frameArea(){
 const s=globalThis.__lrOriginalAudioCapture_v1,v=s?.video;
 if(!v?.isConnected||v.readyState<2||v.seeking||!v.paused||Math.abs(v.currentTime-s.start)>.25)return null;
 const r=v.getBoundingClientRect();
 const left=Math.ceil(Math.max(0,r.left)),top=Math.ceil(Math.max(0,r.top));
 const width=Math.floor(Math.min(innerWidth,r.right)-left),height=Math.floor(Math.min(innerHeight,r.bottom)-top);
 if(width<100||height<60)return null;
 const x=Math.round(scrollX+left),y=Math.round(scrollY+top);
 return {x,y,width,height};
}
