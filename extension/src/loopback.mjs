// Helpers for PC-wide (WASAPI loopback) capture through the rl_study.recorder
// native host. Pure module so it can be exercised by node tests.

export const LOOPBACK_MAX_SPAN = 118;
export const LOOPBACK_MARGIN = 0.5;
export const LOOPBACK_READ_CHUNK = 65536;

// segments must be the same shape as the capture message segment. The
// validator is injected so this module does not depend on browser globals.
export function validateLoopbackSegments(segments, validateSegment) {
  if (!Array.isArray(segments) || !segments.length) throw new Error('まとめて取得する区間を指定してください。');
  if (typeof validateSegment !== 'function') throw new Error('区間を検証できません。');
  const rows = segments.map((row, index) => {
    if (!row || typeof row !== 'object' || Array.isArray(row)) throw new Error(`区間 ${index + 1} の形式が正しくありません。`);
    try { return validateSegment(row); }
    catch (error) { throw new Error(`区間 ${index + 1}: ${error.message}`); }
  });
  const key = rows[0].key;
  for (let i = 0; i < rows.length; i++) {
    if (rows[i].key !== key) throw new Error('同じ動画の区間だけをまとめて取得できます。');
    if (i > 0 && rows[i].start < rows[i - 1].start) throw new Error('区間は開始時刻の順に並べてください。');
  }
  let lastEnd = -Infinity;
  for (const row of rows) if (row.end > lastEnd) lastEnd = row.end;
  if (lastEnd - rows[0].start > LOOPBACK_MAX_SPAN + 1e-9) throw new Error('まとめて取得できる範囲は118秒以内にしてください。');
  return rows;
}

// Playback window: from max(0, firstStart - 0.5) until min(duration, lastEnd + 0.5).
export function loopbackWindow(segments, duration) {
  if (!Array.isArray(segments) || !segments.length) throw new Error('まとめて取得する区間を指定してください。');
  if (!Number.isFinite(duration) || duration <= 0) throw new Error('動画の長さを確認できません。');
  let firstStart = Infinity, lastEnd = -Infinity;
  for (const segment of segments) {
    if (segment.start < firstStart) firstStart = segment.start;
    if (segment.end > lastEnd) lastEnd = segment.end;
  }
  const from = Math.max(0, firstStart - LOOPBACK_MARGIN);
  const to = Math.min(duration, lastEnd + LOOPBACK_MARGIN);
  if (!(to > from)) throw new Error('指定した時刻が動画の範囲外です。');
  return {from, to, firstStart, lastEnd};
}

// Base64 of little-endian PCM16 mono samples -> Float32 samples.
export function decodePcm16Le(base64) {
  if (typeof base64 !== 'string' || base64.length % 4 !== 0 || !/^[A-Za-z0-9+/]*={0,2}$/.test(base64))
    throw new Error('録音データの形式が正しくありません。');
  let bytes;
  if (typeof atob === 'function') {
    const binary = atob(base64);
    bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  } else {
    bytes = new Uint8Array(Buffer.from(base64, 'base64'));
  }
  if (bytes.length % 2) throw new Error('録音データの形式が正しくありません。');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const samples = new Float32Array(bytes.length / 2);
  for (let i = 0; i < samples.length; i++) samples[i] = view.getInt16(i * 2, true) / 32768;
  return samples;
}

// Map one cue to host (WAV sample zero = epochMs) frame indices.
// Player media time startMedia corresponds to wall clock `started` (Unix ms).
// Frame count is the exact cue length: no padding, no leading/trailing slack.
export function cueFrameBounds(cue, timing) {
  const {epochMs, rate, started, startMedia} = timing ?? {};
  if (![epochMs, rate, started, startMedia, cue?.start, cue?.end].every(Number.isFinite) || rate <= 0)
    throw new Error('録音の時刻情報が不正です。');
  if (cue.end <= cue.start) throw new Error('区間が短すぎます。');
  const frames = Math.round((cue.end - cue.start) * rate);
  if (frames <= 0) throw new Error('区間が短すぎます。');
  const startFrame = Math.round((started - epochMs + (cue.start - startMedia) * 1000) * rate / 1000);
  return {startFrame, frames, endFrame: startFrame + frames};
}

// Exact slice of an in-memory PCM buffer. Never pads short recordings.
export function trimFrames(samples, startFrame, frames) {
  if (!samples || typeof samples.length !== 'number') throw new Error('録音データがありません。');
  if (!Number.isInteger(startFrame) || !Number.isInteger(frames) || startFrame < 0 || frames <= 0)
    throw new Error('切り出す区間が不正です。');
  if (startFrame + frames > samples.length) throw new Error('録音が途中で終了しました。もう一度取得してください。');
  return samples.slice(startFrame, startFrame + frames);
}

// Read an exact PCM16 frame range from the native host. `recorder` is a
// client returned by createRecorderClient. Short reads are continued from the
// next offset; an empty read or exceeding totalFrames is a hard error.
export async function readCuePcm(recorder, startFrame, frames, totalFrames) {
  if (!recorder || typeof recorder.request !== 'function') throw new Error('録音ホストに接続していません。');
  if (!Number.isInteger(startFrame) || !Number.isInteger(frames) || startFrame < 0 || frames <= 0)
    throw new Error('切り出す区間が不正です。');
  if (totalFrames != null && (!Number.isInteger(totalFrames) || startFrame + frames > totalFrames))
    throw new Error('録音が途中で終了しました。もう一度取得してください。');
  const out = new Float32Array(frames);
  let written = 0;
  while (written < frames) {
    const reply = await recorder.request('read', {offset: startFrame + written});
    const chunk = decodePcm16Le(reply.data);
    if (!chunk.length) throw new Error('録音が途中で終了しました。もう一度取得してください。');
    const take = Math.min(chunk.length, frames - written);
    out.set(chunk.subarray(0, take), written);
    written += take;
  }
  return out;
}

export function isSilentClip(wav) {
  return !(wav && wav.rms >= 0.0001 && wav.peak >= 0.001);
}

// Native messaging client for the rl_study.recorder host.
// Protocol: single sequential JSON requests.
//   {op:'start'} => {ok:true,epochMs:number,rate:number}
//   {op:'stop'}  => {ok:true,frames:number}
//   {op:'read',offset:number} => {ok:true,data:string}
//   {op:'abort'} => host exits
//   {error:string} on failure.
export function createRecorderClient(port, options = {}) {
  const timeout = options.timeout ?? 15000;
  const abortTimeout = options.abortTimeout ?? 1500;
  if (!port?.onMessage?.addListener || !port?.onDisconnect?.addListener || typeof port.postMessage !== 'function')
    throw new Error('録音ホストに接続できません。');
  let disposed = false, aborting = false, closed = false, pending = null, disconnectError = null, abortPromise = null;
  const closeWaiters = new Set();

  function rejectPending(error) {
    if (!pending) return;
    const current = pending; pending = null; clearTimeout(current.timer); current.reject(error);
  }
  function markClosed(error) {
    if (error) {
      if (!disconnectError) disconnectError = error.message || String(error);
      rejectPending(error);
    }
    disposed = true;
    if (!closed) {
      closed = true;
      const waiters = [...closeWaiters]; closeWaiters.clear();
      for (const wake of waiters) wake();
    }
  }
  port.onMessage.addListener(message => {
    const current = pending;
    if (!current) return;
    pending = null; clearTimeout(current.timer);
    if (!message || typeof message !== 'object') return current.reject(new Error('録音ホストの応答が不正です。'));
    if (message.error != null) return current.reject(new Error(String(message.error)));
    if (message.ok !== true) return current.reject(new Error('録音ホストの応答が不正です。'));
    current.resolve(message);
  });
  port.onDisconnect.addListener(() => {
    const message = (aborting ? '取得を停止しました。' : null) ||
      port.error?.message || globalThis.browser?.runtime?.lastError?.message ||
      disconnectError || '録音ホストとの接続が切れました。';
    markClosed(new Error(message));
  });

  function send(op, args, ms) {
    return new Promise((resolve, reject) => {
      if (disposed || aborting) return reject(new Error(aborting ? '取得を停止しました。' : disconnectError || '録音ホストとの接続が切れています。'));
      const timer = setTimeout(() => {
        if (pending?.reject !== reject) return;
        const error = new Error('録音ホストの応答がタイムアウトしました。');
        markClosed(error);
        try { port.disconnect(); } catch {}
      }, ms);
      pending = {resolve, reject, timer};
      try { port.postMessage({op, ...args}); }
      catch (error) {
        pending = null; clearTimeout(timer);
        reject(new Error(error?.message || '録音ホストへの送信に失敗しました。'));
      }
    });
  }

  let queue = Promise.resolve();
  function request(op, args = {}, ms = timeout) {
    if (typeof op !== 'string' || !op) return Promise.reject(new Error('録音操作が不正です。'));
    const run = () => send(op, args, ms);
    const task = queue.then(run, run);
    queue = task.then(() => {}, () => {});
    return task;
  }

  function abort() {
    if (abortPromise) return abortPromise;
    abortPromise = (async () => {
      aborting = true;
      rejectPending(new Error('取得を停止しました。'));
      if (closed) { try { port.disconnect(); } catch {} return; }
      const waitClosed = new Promise(resolve => closeWaiters.add(resolve));
      try { port.postMessage({op: 'abort'}); } catch { markClosed(); }
      if (!closed) await Promise.race([waitClosed, new Promise(resolve => setTimeout(resolve, abortTimeout))]);
      try { port.disconnect(); } catch {}
      markClosed();
    })();
    return abortPromise;
  }

  return {request, abort, get closed() { return closed; }};
}
