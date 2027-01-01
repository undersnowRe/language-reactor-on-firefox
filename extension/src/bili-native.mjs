import { normalizeBilibiliLang } from './bilibili.mjs';

export function isBiliAisubtitleResourceUrl(name) {
  let u;
  try { u = new URL(String(name ?? '')); } catch { return false; }
  if (u.protocol !== 'https:') return false;
  if (u.username || u.password || u.port) return false;
  if (u.hostname !== 'aisubtitle.hdslb.com') return false;
  return u.pathname.startsWith('/bfs/ai_subtitle/');
}

export function biliNormalizedLangToDataLan(normalizedLang) {
  const lang = normalizeBilibiliLang(normalizedLang);
  if (lang === 'zh-Hans') return 'ai-zh';
  if (lang === 'en') return 'ai-en';
  if (lang === 'ja') return 'ai-ja';
  if (lang === 'ko') return 'ai-ko';
  if (lang === 'es') return 'ai-es';
  if (lang === 'fr') return 'ai-fr';
  if (lang === 'de') return 'ai-de';
  if (lang === 'ru') return 'ai-ru';
  if (lang === 'pt') return 'ai-pt';
  return null;
}

export function biliDataLanToNormalizedLang(dataLan) {
  return normalizeBilibiliLang(dataLan);
}

// Standalone self-contained function for browser.scripting.executeScript (ISOLATED world).
// Must not reference any outer scope.
export async function readBilibiliNativeSubtitle(source, wantedLang) {
  function normalize(code) {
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
  function isAisubtitleUrl(name) {
    let u;
    try { u = new URL(String(name ?? '')); } catch { return false; }
    if (u.protocol !== 'https:') return false;
    if (u.username || u.password || u.port) return false;
    if (u.hostname !== 'aisubtitle.hdslb.com') return false;
    return u.pathname.startsWith('/bfs/ai_subtitle/');
  }
  function wantedToDataLan(wanted) {
    if (wanted === 'zh-Hans') return 'ai-zh';
    if (wanted === 'en') return 'ai-en';
    if (wanted === 'ja') return 'ai-ja';
    if (wanted === 'ko') return 'ai-ko';
    if (wanted === 'es') return 'ai-es';
    if (wanted === 'fr') return 'ai-fr';
    if (wanted === 'de') return 'ai-de';
    if (wanted === 'ru') return 'ai-ru';
    if (wanted === 'pt') return 'ai-pt';
    return null;
  }
  function pageVideoIdAndPart() {
    let u;
    try { u = new URL(location.href); } catch { return null; }
    if (u.protocol !== 'https:' || u.username || u.password || u.port) return null;
    const host = u.hostname.toLowerCase();
    if (host !== 'bilibili.com' && host !== 'www.bilibili.com') return null;
    const m = /^\/(?:ja\/)?video\/(BV[0-9A-Za-z]+|av\d+)\/?$/i.exec(u.pathname);
    if (!m) return null;
    const id = /^av\d+$/i.test(m[1]) ? 'av' + m[1].slice(2) : 'BV' + m[1].slice(2);
    const raw = u.searchParams.get('p');
    const part = raw == null || raw === '' ? 1 : (/^\d+$/.test(raw) ? Number(raw) : NaN);
    if (!Number.isSafeInteger(part) || part < 1) return null;
    return { id, part };
  }
  function samePage(expected) {
    const cur = pageVideoIdAndPart();
    return !!(cur && expected && cur.id === expected.id && cur.part === expected.part);
  }
  function videoDurationOk() {
    const v = document.querySelector('video');
    const d = v?.duration;
    return Number.isFinite(d) && d > 0;
  }
  function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }
  function listAisubtitleUrls() {
    const entries = typeof performance?.getEntriesByType === 'function' ? performance.getEntriesByType('resource') : [];
    const out = [];
    for (const e of entries) {
      const name = e?.name;
      // A new player subtitle menu marks a new episode in a single-page session.
      if (typeof name==='string' && name.startsWith('https://api.bilibili.com/x/v2/subtitle/web/view?')) out.length=0;
      if (isAisubtitleUrl(name)) out.push(name);
    }
    return out;
  }
  async function fetchSubtitleJson(url) {
    let res;
    try {
      res = await fetch(url, { credentials: 'omit', redirect: 'error', signal: AbortSignal.timeout(10000) });
    } catch {
      return null;
    }
    if (!res || !res.ok) return null;
    let json;
    try { json = await res.json(); } catch { return null; }
    if (!json || typeof json !== 'object' || Array.isArray(json)) return null;
    return json;
  }

  const wanted = normalize(wantedLang);
  if (!wanted) return null;
  const expected = { id: String(source?.id ?? ''), part: Number(source?.part ?? 1) };
  if (!expected.id || !Number.isInteger(expected.part) || expected.part < 1) return null;
  if (!samePage(expected)) return null;
  const readyBy = Date.now() + 10000;
  while (!videoDurationOk() && Date.now() < readyBy) {
    if (!samePage(expected)) return null;
    await sleep(180);
  }
  if (!videoDurationOk()) return null;

  const wantedLan = wantedToDataLan(wanted);
  const activeSelector = '.bpx-player-ctrl-subtitle-major-inner .bpx-player-ctrl-subtitle-language-item.bpx-state-active';
  const optionSelector = wantedLan
    ? `.bpx-player-ctrl-subtitle-major-inner .bpx-player-ctrl-subtitle-language-item[data-lan="${wantedLan}"]`
    : null;

  const isCurrent=()=>samePage(expected) && videoDurationOk();
  async function readMatching(urls) {
    const candidates=[...new Set(urls.slice(-6).reverse())];
    for (const url of candidates) {
      if (!isCurrent()) return null;
      const json = await fetchSubtitleJson(url);
      if (!isCurrent()) return null;
      if (!json) continue;
      const lang = typeof json.lang === 'string' ? json.lang : '';
      if (normalize(lang) !== wanted) continue;
      if (!Array.isArray(json.body) || !json.body.length || json.body.length>25000) continue;
      const duration=document.querySelector('video')?.duration;
      if (!Number.isFinite(duration) || Number(json.body.at(-1)?.to)>duration+2) continue;
      return { lang: json.lang, body: json.body };
    }
    return null;
  }

  // The video can start before the player has populated its subtitle menu.
  while (Date.now()<readyBy && !listAisubtitleUrls().length) {
    if (!samePage(expected)) return null;
    await sleep(180);
  }
  if (!samePage(expected)) return null;
  const loaded = await readMatching(listAisubtitleUrls());
  if (loaded || !isCurrent()) return loaded;
  const activeEl = document.querySelector(activeSelector);
  const activeLan = activeEl?.getAttribute?.('data-lan') || '';
  const activeWanted = wantedLan ? activeLan === wantedLan : (normalize(activeLan) === wanted);
  const targetEl = optionSelector ? document.querySelector(optionSelector) : null;

  let clicked = false;
  const before = listAisubtitleUrls().length;
  try {
    if (!activeWanted) {
      // Only click if we can restore original on same page in finally.
      if (!targetEl || !activeEl || targetEl === activeEl) return null;
      // Verify target corresponds to wanted language.
      const targetLan = targetEl.getAttribute('data-lan') || '';
      if (wantedLan ? targetLan !== wantedLan : normalize(targetLan) !== wanted) return null;
      // Ensure restore is possible: original element exists and is on same page now.
      if (!samePage(expected)) return null;
      targetEl.click();
      clicked = true;
      // Wait for a new aisubtitle resource.
      const deadline = Date.now() + 8000;
      while (Date.now() < deadline) {
        if (!samePage(expected)) return null;
        const urls = listAisubtitleUrls();
        const fresh = urls.slice(before);
        if (fresh.length) break;
        await sleep(150);
      }
    }

    if (!samePage(expected)) return null;
    return clicked ? await readMatching(listAisubtitleUrls().slice(before)) : null;
  } finally {
    if (clicked) {
      try {
        if (samePage(expected)) {
          const selected=document.querySelector(activeSelector);
          const original=activeEl.isConnected ? activeEl : [...document.querySelectorAll('.bpx-player-ctrl-subtitle-major-inner .bpx-player-ctrl-subtitle-language-item')].find(e=>e.getAttribute('data-lan')===activeLan);
          if (!selected || selected.getAttribute('data-lan')===wantedLan) original?.click();
        }
      } catch {}
    }
  }
}
