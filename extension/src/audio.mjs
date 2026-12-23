export function encodeWav(samples, sampleRate) {
  const buf = new ArrayBuffer(44 + samples.length*2), v = new DataView(buf);
  const str = (offset,s) => [...s].forEach((c,i) => v.setUint8(offset+i,c.charCodeAt(0)));
  str(0,'RIFF'); v.setUint32(4,36+samples.length*2,true); str(8,'WAVE'); str(12,'fmt ');
  v.setUint32(16,16,true); v.setUint16(20,1,true); v.setUint16(22,1,true);
  v.setUint32(24,sampleRate,true); v.setUint32(28,sampleRate*2,true); v.setUint16(32,2,true); v.setUint16(34,16,true);
  str(36,'data'); v.setUint32(40,samples.length*2,true);
  let energy = 0, peak = 0;
  samples.forEach((x,i) => { const s = Math.max(-1, Math.min(1,x)); energy += s*s; peak = Math.max(peak,Math.abs(s)); v.setInt16(44+2*i, s < 0 ? s*32768 : s*32767, true); });
  return {bytes:new Uint8Array(buf), rms:Math.sqrt(energy/Math.max(1,samples.length)), peak, duration:samples.length/sampleRate};
}

export function trimSamples(chunks, sampleRate, offsetSeconds, durationSeconds) {
  const from = Math.max(0, Math.round(offsetSeconds*sampleRate));
  const to = from + Math.round(durationSeconds*sampleRate);
  const total = chunks.reduce((s,c) => s+c.length,0);
  if (to > total + sampleRate*0.12) throw new Error('録音が途中で終了しました。もう一度取得してください。');
  const out = new Float32Array(Math.max(0, Math.min(total,to)-from));
  let pos=0, dest=0;
  for (const chunk of chunks) {
    const left=Math.max(from,pos), right=Math.min(to,pos+chunk.length);
    if (right>left) {out.set(chunk.subarray(left-pos,right-pos),dest);dest+=right-left;}
    pos += chunk.length;
  }
  return out;
}
