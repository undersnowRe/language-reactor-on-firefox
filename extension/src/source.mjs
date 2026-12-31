import './entities.js';
export function decodeEntities(value) {
  const named = globalThis.__rlEntities;
  return String(value ?? '').replace(/&(#x[\da-f]+|#\d+|[a-z]+);/gi, (all, name) => {
    if (name[0] !== '#') return named[name] ?? all;
    const n = name[1].toLowerCase() === 'x' ? parseInt(name.slice(2), 16) : Number(name.slice(1));
    return Number.isInteger(n) && n > 0 && n <= 0x10ffff && (n < 0xd800 || n > 0xdfff) ? String.fromCodePoint(n) : all;
  });
}

export function plainText(value, preserveMedia = false) {
  let text = String(value ?? '');
  if (preserveMedia) text = text.replace(/<(?:img|audio|video|object|source)\b[^>]*?\b(?:src|data)\s*=\s*(?:"([^"]+)"|'([^']+)'|([^\s>]+))[^>]*>/gi,
    (_, a, b, c) => ` ${a ?? b ?? c} `);
  return decodeEntities(text.replace(/<!--[^]*?-->|<(script|style)\b[^>]*>[^]*?<\/\1\s*>/gi, '').replace(/<[^>]*>/g, ''));
}

export function parseTime(value) {
  if (typeof value === 'number') return Number.isFinite(value) && value >= 0 ? value : null;
  const s = String(value ?? '').trim().replace(',', '.');
  if (!s) return null;
  if (/^\d+(?:\.\d+)?$/.test(s)) return Number(s);
  if (/^(?:\d+:)?\d{1,2}:\d{2}(?:\.\d+)?$/.test(s)) {
    const parts = s.split(':').map(Number);
    if (parts.slice(1).some(p => p >= 60)) return null;
    return parts.reduce((n, p) => n * 60 + p, 0);
  }
  const match = /^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+(?:\.\d+)?)s)?$/i.exec(s);
  return match && match[0] ? Number(match[1] || 0)*3600 + Number(match[2] || 0)*60 + Number(match[3] || 0) : null;
}

export function identifySource(value) {
  try {
    const u = new URL(decodeEntities(value));
    if (u.protocol !== 'https:' || u.username || u.password || u.port) return null;
    const host = u.hostname.toLowerCase();
    let kind, id, url, part;
    if (['youtube.com', 'www.youtube.com', 'm.youtube.com'].includes(host)) {
      kind = 'youtube';
      id = u.pathname === '/watch' ? u.searchParams.get('v') : /^\/(?:shorts|embed|live)\/([^/]+)/.exec(u.pathname)?.[1];
    } else if (host === 'youtu.be' || host === 'www.youtu.be') {
      kind = 'youtube'; id = u.pathname.slice(1).split('/')[0];
    } else if (host === 'netflix.com' || host === 'www.netflix.com') {
      kind = 'netflix'; id = /^\/watch\/(\d+)/.exec(u.pathname)?.[1];
    } else if (host === 'bilibili.com' || host === 'www.bilibili.com') {
      kind = 'bilibili';
      const m = /^\/(?:ja\/)?video\/(BV[0-9A-Za-z]+|av\d+)\/?$/i.exec(u.pathname);
      if (m) {
        id = /^av\d+$/i.test(m[1]) ? 'av' + m[1].slice(2) : 'BV' + m[1].slice(2);
        const raw = u.searchParams.get('p');
        part = raw == null || raw === '' ? 1 : (/^\d+$/.test(raw) ? Number(raw) : NaN);
        if (!Number.isSafeInteger(part) || part < 1) { id = null; part = undefined; }
      }
    }
    if (!id || (kind === 'youtube' && !/^[\w-]{11}$/.test(id))) return null;
    if (kind === 'youtube') url = `https://www.youtube.com/watch?v=${id}`;
    else if (kind === 'netflix') url = `https://www.netflix.com/watch/${id}`;
    else url = `https://www.bilibili.com/ja/video/${id}?p=${part}`;
    const key = kind === 'bilibili' ? `${kind}:${id}:p${part}` : `${kind}:${id}`;
    return {kind, id, key, url,
      ...(part == null ? {} : {part}),
      start:parseTime(u.searchParams.get('start') ?? u.searchParams.get('t') ?? new URLSearchParams(u.hash.slice(1)).get('t')),
      end:parseTime(u.searchParams.get('end'))};
  } catch { return null; }
}

function unpack(value) {
  let text = decodeEntities(value).replace(/\\\//g, '/');
  for (let i = 0; i < 2; i++) {
    try { const decoded = decodeURIComponent(text); if (decoded === text) break; text = decoded; } catch { break; }
  }
  return text;
}

export function inferSource(fields, names = []) {
  const texts = fields.map(unpack);
  const all = texts.join('\n');
  let source = null, start = null, end = null, duration = null;
  for (const url of all.match(/https:\/\/[^\s<>"'\\)\]]+/g) ?? []) {
    const found = identifySource(url);
    if (found) { source = found; start = found.start; end = found.end; break; }
  }
  // Language Reactor's source-reference schema uses explicit millisecond units.
  const getMeta = (key) => {
    const m = new RegExp(`["']?${key}["']?\\s*[:=]\\s*["']?(\\d+(?:\\.\\d+)?)`, 'i').exec(all);
    return m ? Number(m[1]) : null;
  };
  for (let i = 0; i < fields.length; i++) {
    const name = (names[i] ?? '').toLowerCase().replace(/[\s_-]/g, '');
    const val = parseTime(plainText(fields[i]).trim());
    if (val == null) continue;
    if (/^(start|starttime|startseconds|startsec|begin|開始|開始時刻)$/.test(name)) start = val;
    if (/^(end|endtime|endseconds|endsec|stop|終了|終了時刻)$/.test(name)) end = val;
    if (/^(duration|durationseconds|長さ)$/.test(name)) duration = val;
    if (/^(startms|starttimems|開始ミリ秒)$/.test(name)) start = val/1000;
    if (/^(endms|endtimems|終了ミリ秒)$/.test(name)) end = val/1000;
  }
  const msStart = getMeta('startTime_ms'), msEnd = getMeta('endTime_ms');
  if (msStart != null) start = msStart / 1000;
  if (msEnd != null) end = msEnd / 1000;
  if (!source) {
    const kind = /["']source["']\s*:\s*["'](YOUTUBE|NETFLIX)["']/i.exec(all)?.[1]?.toLowerCase();
    const id = /["']diocoDocId["']\s*:\s*["']([^"']+)["']/.exec(all)?.[1];
    if (kind && id) source = identifySource(kind === 'youtube' ? `https://www.youtube.com/watch?v=${id}` : `https://www.netflix.com/watch/${id}`);
  }
  if (!source) {
    const itemIndex=names.findIndex(n=>/^item[ _-]?id$/i.test(n));
    const item=plainText(fields[itemIndex] ?? '').trim();
    const netflix=/^nf[_:/](\d+)$/.exec(item), youtube=/^yt[_:/]([\w-]{11})$/.exec(item);
    if(netflix) source=identifySource(`https://www.netflix.com/watch/${netflix[1]}`);
    if(youtube) source=identifySource(`https://www.youtube.com/watch?v=${youtube[1]}`);
  }
  if (start == null || end == null) {
    const range = /(\d{1,2}:\d{2}(?::\d{2})?(?:[.,]\d+)?)\s*(?:-->|–|—|～|~|-)\s*(\d{1,2}:\d{2}(?::\d{2})?(?:[.,]\d+)?)/.exec(all);
    if (range) { start ??= parseTime(range[1]); end ??= parseTime(range[2]); }
  }
  if (end == null && start != null && duration != null) end = start + duration;
  return {url: source?.url ?? '', start, end};
}

export function noteMetadata(fields,names) {
  const value=(pattern)=>fields[names.findIndex(n=>pattern.test(n))] ?? '';
  const clean=s=>plainText(s.replace(/<rt\b[^>]*>[^]*?<\/rt>/gi,'')).trim();
  const sentence=clean(value(/^(Subtitle|Sentence|Phrase|Expression|Text)$/i));
  const index=value(/^Subtitle[ _-]?Index$/i).trim();
  return {sentence,language:clean(value(/^Language$/i)),subtitleIndex:/^\d+$/.test(index)?Number(index):null,
    sourceTitle:clean(value(/^Item[ _-]?Title$/i)),context:clean(value(/^Context$/i).replace(/<br\s*\/?>/gi,'\n'))};
}

export function validateSegment(row) {
  const source = identifySource(row.url);
  const start = parseTime(row.start), end = parseTime(row.end);
  if (!source) throw new Error('YouTube、Netflix、bilibiliの動画URLを入力してください。');
  if (start == null || end == null) throw new Error('開始と終了を秒数または 01:23.500 形式で入力してください。');
  if (end <= start) throw new Error('終了は開始より後にしてください。');
  if (end - start > 120) throw new Error('1件の音声は120秒以内にしてください。');
  if (!Number.isInteger(Number(row.fieldIndex)) || Number(row.fieldIndex) < 0) throw new Error('置き換える音声フィールドを選んでください。');
  return {...source, start, end, fieldIndex:Number(row.fieldIndex)};
}
