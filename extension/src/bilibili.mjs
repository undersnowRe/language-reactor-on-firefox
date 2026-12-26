const api = 'https://api.bilibili.com/x/';
const subtitleHosts = new Set(['aisubtitle.hdslb.com', 'i0.hdslb.com', 'subtitle.bilibili.com']);

async function request(url, credentials, signal) {
  const response = await fetch(url, {credentials, redirect:'error', signal});
  if (!response.ok) throw Error('Bilibili HTTP ' + response.status);
  const text = await response.text();
  if (text.length > 15 * 1024 * 1024) throw Error('Bilibiliの応答が大きすぎます');
  return JSON.parse(text);
}

async function metadata(path, params, signal) {
  const result = await request(api + path + '?' + new URLSearchParams(params), 'include', signal);
  if (result?.code !== 0 || !result.data) {
    if (result?.code === -101) throw Error('Bilibiliにログインしてください');
    throw Error('Bilibili API エラー ' + (result?.code ?? '不明'));
  }
  return result.data;
}

function languageCode(code) {
  const lang = String(code).toLowerCase().replace(/^ai-/, '').replaceAll('_', '-');
  if (/^zh-(hant|tw|hk|mo)\b/.test(lang)) return 'zh-hant';
  if (/^zh(-|$)/.test(lang)) return 'zh-hans';
  return lang.split('-')[0];
}

// Share the track list across source and translation requests for the same part.
let recent;
async function tracksFor({id, part, key}, signal) {
  if (recent?.key === key && recent.until > Date.now()) return recent.tracks;
  const params = id.startsWith('av') ? {aid:id.slice(2)} : {bvid:id};
  const view = await metadata('web-interface/view', params, signal);
  const cid = view.pages?.[part - 1]?.cid;
  if (!Number.isSafeInteger(cid) || cid <= 0) throw Error('Bilibiliの動画パートが見つかりません');
  const player = await metadata('player/v2', {...params, cid}, signal);
  const tracks = player.subtitle?.subtitles;
  if (!Array.isArray(tracks) || !tracks.length) {
    throw Error('Bilibiliの字幕がありません。ログイン状態と動画の字幕設定を確認してください');
  }
  recent = {key, tracks, until:Date.now() + 30000};
  return tracks;
}

export async function bilibiliCaptions(source, language) {
  const signal = AbortSignal.timeout(15000);
  const tracks = await tracksFor(source, signal);
  const matches = tracks.filter(t => t?.subtitle_url && languageCode(t.lan) === languageCode(language));
  const track = matches.find(t => !/^ai-/i.test(t.lan) && !t.ai_type) ?? matches[0];
  if (!track) throw Error(`Bilibiliに対象言語 (${language}) の字幕がありません`);
  const url = new URL(track.subtitle_url, api);
  if (url.protocol !== 'https:' || url.username || url.password || url.port || !subtitleHosts.has(url.hostname)) {
    throw Error('Bilibiliの字幕URLが対応範囲外です');
  }
  let body;
  try {
    ({body} = await request(url.href, 'omit', signal));
  } catch (error) {
    if (recent?.key === source.key) recent = undefined;
    throw error;
  }
  const cues = (Array.isArray(body) ? body : [])
    .filter(c => Number.isFinite(c?.from) && c.from >= 0 && Number.isFinite(c.to) &&
      c.to > c.from && typeof c.content === 'string' && c.content.trim())
    .map(c => ({start:c.from, end:c.to, text:c.content.trim()}))
    .sort((a,b) => a.start - b.start);
  if (!cues.length) throw Error('Bilibiliの字幕が空です');
  return cues;
}
