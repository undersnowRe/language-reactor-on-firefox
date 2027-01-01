const API = 'https://api.bilibili.com';

function err(message) {
  return new Error(message);
}

export function normalizeBilibiliLang(code) {
  const s = String(code ?? '').trim().toLowerCase().replace(/_/g, '-');
  if (!s) return '';
  if (s === 'ai-zh' || s === 'zh' || s === 'zh-cn' || s === 'zh-hans' || s === 'cn' || s === 'chs' || s === 'chinese') return 'zh-Hans';
  if (s === 'zh-tw' || s === 'zh-hk' || s === 'zh-hant' || s === 'cht') return 'zh-Hant';
  if (s === 'ai-en' || s === 'en' || s === 'en-us' || s === 'en-gb') return 'en';
  if (s === 'ja' || s === 'jp' || s === 'ai-ja') return 'ja';
  if (s === 'ko' || s === 'kr' || s === 'ai-ko') return 'ko';
  if (s === 'es' || s === 'ai-es') return 'es';
  if (s === 'fr' || s === 'ai-fr') return 'fr';
  if (s === 'de' || s === 'ai-de') return 'de';
  if (s === 'ru' || s === 'ai-ru') return 'ru';
  if (s === 'pt' || s === 'ai-pt') return 'pt';
  const m = /^([a-z]{2,3})(?:-.*)?$/.exec(s);
  return m ? m[1] : s;
}

function langScore(trackLan, wanted) {
  const t = normalizeBilibiliLang(trackLan);
  const w = normalizeBilibiliLang(wanted);
  if (!w) return 1;
  if (!t) return 0;
  if (t === w) return 100;
  const tl = t.toLowerCase();
  const wl = w.toLowerCase();
  if (tl === wl) return 100;
  const tBase = tl.split('-')[0];
  const wBase = wl.split('-')[0];
  if (tBase !== wBase) return 0;
  if ((wl.includes('hant') && tl.includes('hans')) || (wl.includes('hans') && tl.includes('hant'))) return 0;
  return 50;
}

function allowedSubtitleHost(u) {
  const h = u.hostname.toLowerCase();
  return h === 'bilibili.com' || h.endsWith('.bilibili.com') || h === 'hdslb.com' || h.endsWith('.hdslb.com');
}

function subtitleUrl(raw) {
  const s = String(raw ?? '').trim();
  if (!s) throw err('Bilibili字幕URLが見つかりません。');
  let u;
  try { u = new URL(s.startsWith('//') ? 'https:' + s : s); }
  catch { throw err('Bilibili字幕URLが不正です。'); }
  if (u.protocol !== 'https:' || u.username || u.password || u.port) throw err('Bilibili字幕URLが不正です。');
  if (!allowedSubtitleHost(u)) throw err('Bilibili字幕URLのホストが許可されていません。');
  return u;
}

async function fetchJson(url, {credentials = 'omit', allowHost = null, fetchImpl = fetch} = {}) {
  const u = url instanceof URL ? url : new URL(url);
  if (u.protocol !== 'https:' || u.username || u.password || u.port) throw err('Bilibili APIのURLが不正です。');
  if (allowHost && !allowHost(u)) throw err('Bilibili APIのURLが許可されていません。');
  let res;
  try {
    res = await fetchImpl(u.href, {credentials, redirect: 'error', signal: AbortSignal.timeout(15000)});
  } catch (e) {
    if (e?.name === 'AbortError' || e?.name === 'TimeoutError') throw err('Bilibili APIの通信がタイムアウトしました。');
    throw err('Bilibili APIの通信に失敗しました。');
  }
  if (!res.ok) throw err(`Bilibili APIの取得に失敗しました (HTTP ${res.status})。`);
  try {
    return await res.json();
  } catch {
    throw err('Bilibili APIの応答がJSONではありません。');
  }
}

export function parseBilibiliSubtitleBody(body) {
  const rows = Array.isArray(body?.body) ? body.body : [];
  return rows.map(r => {
    const start = Number(r?.from);
    const end = Number(r?.to);
    const text = String(r?.content ?? '').replace(/\r/g, '').trim();
    return {start, end, text};
  }).filter(c => Number.isFinite(c.start) && c.start >= 0 && Number.isFinite(c.end) && c.end > c.start && c.text);
}

function isAiSubtitle(track) {
  const lan = String(track?.lan ?? '').trim().toLowerCase();
  if (lan.startsWith('ai-')) return true;
  if (track?.type === 1) return true;
  const aiType = Number(track?.ai_type);
  return Number.isFinite(aiType) && aiType > 0;
}

function rankBilibiliSubtitles(subtitles, wanted) {
  const list = Array.isArray(subtitles) ? subtitles : [];
  return list
    .map((s, i) => ({s, i, score: langScore(s?.lan || s?.key || s?.id || '', wanted), ai: isAiSubtitle(s)}))
    .filter(x => x.score > 0 && (x.s?.subtitle_url || x.s?.subtitleUrl))
    .sort((a, b) => b.score - a.score || (a.ai === b.ai ? a.i - b.i : (a.ai ? 1 : -1)))
    .map(x => x.s);
}

export function selectBilibiliSubtitle(subtitles, wanted) {
  return rankBilibiliSubtitles(subtitles, wanted)[0] ?? null;
}

export async function readBilibiliTrack(source, message, {fetchImpl = fetch} = {}) {
  if (!message?.needCaptions && !message?.study) return {};
  const id = String(source?.id ?? '');
  const part = Number(source?.part ?? 1);
  const isAid = /^av(\d+)$/i.test(id);
  const isBvid = /^BV[0-9A-Za-z]+$/.test(id);
  if ((!isAid && !isBvid) || !Number.isInteger(part) || part < 1) throw err('Bilibiliの動画IDが不正です。');

  const viewUrl = new URL(API + '/x/web-interface/view');
  if (isAid) viewUrl.searchParams.set('aid', id.slice(2));
  else viewUrl.searchParams.set('bvid', id);
  const view = await fetchJson(viewUrl, {
    credentials: 'include',
    allowHost: u => u.hostname.toLowerCase() === 'api.bilibili.com',
    fetchImpl
  });
  if (!view || view.code !== 0) {
    throw err(view?.message ? `Bilibili動画情報の取得に失敗しました: ${view.message}` : 'Bilibili動画情報の取得に失敗しました。');
  }

  const pages = Array.isArray(view.data?.pages) ? view.data.pages : [];
  let cid = view.data?.cid;
  if (pages.length) {
    const page = pages.find(p => Number(p?.page) === part);
    cid = page?.cid ?? null;
  } else if (part !== 1) {
    cid = null;
  }
  if (!cid) throw err(`Bilibiliのパート(p=${part})が見つかりません。`);

  const playerUrl = new URL(API + '/x/player/v2');
  if (isAid) playerUrl.searchParams.set('aid', id.slice(2));
  else playerUrl.searchParams.set('bvid', id);
  playerUrl.searchParams.set('cid', String(cid));
  const player = await fetchJson(playerUrl, {
    credentials: 'include',
    allowHost: u => u.hostname.toLowerCase() === 'api.bilibili.com',
    fetchImpl
  });
  if (!player || player.code !== 0) {
    throw err(player?.message ? `Bilibili字幕情報の取得に失敗しました: ${player.message}` : 'Bilibili字幕情報の取得に失敗しました。');
  }

  const subs = Array.isArray(player.data?.subtitle?.subtitles) ? player.data.subtitle.subtitles : [];
  const wanted = String(message.language ?? '');
  const candidates = [];
  const seenUrls = new Set();
  for (const s of rankBilibiliSubtitles(subs, wanted)) {
    const raw = String(s?.subtitle_url || s?.subtitleUrl || '').trim();
    const key = raw.startsWith('//') ? 'https:' + raw : raw;
    if (!key || seenUrls.has(key)) continue;
    seenUrls.add(key);
    candidates.push(s);
    if (candidates.length >= 4) break;
  }
  if (!candidates.length) {
    if (player.data?.need_login_subtitle === true) {
      throw err('Bilibiliの字幕を表示するにはBilibiliにログインしてください。');
    }
    if (!subs.length) throw err('このBilibili動画には字幕がありません。');
    throw err(`Bilibiliに対象言語(${wanted || '未指定'})の字幕がありません。`);
  }

  let lastError = null;
  for (const candidate of candidates) {
    try {
      const url = subtitleUrl(candidate.subtitle_url || candidate.subtitleUrl);
      const body = await fetchJson(url, {
        credentials: 'omit',
        allowHost: allowedSubtitleHost,
        fetchImpl
      });
      const cues = parseBilibiliSubtitleBody(body);
      if (cues.length) return {cues};
      if (!lastError) lastError = err('Bilibili字幕が空です。');
    } catch (e) {
      if (!lastError) lastError = e;
    }
  }
  throw lastError || err('Bilibili字幕が空です。');
}
