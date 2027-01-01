import test from 'node:test';
import assert from 'node:assert/strict';
import {
  isBiliAisubtitleResourceUrl,
  biliNormalizedLangToDataLan,
  readBilibiliNativeSubtitle
} from '../extension/src/bili-native.mjs';

function withGlobals(stubs, fn) {
  const prev = {};
  for (const [k, v] of Object.entries(stubs)) {
    prev[k] = Object.getOwnPropertyDescriptor(globalThis, k);
    Object.defineProperty(globalThis, k, { value: v, configurable: true, writable: true });
  }
  return Promise.resolve().then(fn).finally(() => {
    for (const [k, d] of Object.entries(prev)) {
      if (d) Object.defineProperty(globalThis, k, d);
      else delete globalThis[k];
    }
  });
}

function makeDoc(opts = {}) {
  const options = {};
  for (const [lan, cfg] of Object.entries(opts.options || {})) {
    options[lan] = {
      isConnected: true,
      _active: !!cfg.active,
      getAttribute(name) { return name === 'data-lan' ? lan : null; },
      click() {
        this.clicked = (this.clicked || 0) + 1;
        for (const el of Object.values(options)) if (el) el._active = false;
        this._active = true;
      }
    };
  }
  return {
    options,
    querySelector(sel) {
      const m = /\.bpx-player-ctrl-subtitle-language-item\[data-lan="([^"]+)"\]/.exec(sel);
      if (m) {
        const el = options[m[1]] || null;
        if (!el) return null;
        if (sel.includes('.bpx-state-active')) return el._active ? el : null;
        return el;
      }
      if (sel.includes('.bpx-player-ctrl-subtitle-language-item.bpx-state-active')) {
        return Object.values(options).find(el => el && el._active) || null;
      }
      if (sel === 'video') return { duration: 123.4 };
      return null;
    }
  };
}

test('isBiliAisubtitleResourceUrl accepts exact aisubtitle https URL with query', () => {
  assert.equal(
    isBiliAisubtitleResourceUrl('https://aisubtitle.hdslb.com/bfs/ai_subtitle/prod/123.json?auth=abc&sign=1'),
    true
  );
});

test('isBiliAisubtitleResourceUrl rejects invalid or unsafe URLs', () => {
  for (const bad of [
    'http://aisubtitle.hdslb.com/bfs/ai_subtitle/prod/123.json?auth=abc',
    'https://aisubtitle.hdslb.com:8443/bfs/ai_subtitle/prod/123.json?auth=abc',
    'https://user@aisubtitle.hdslb.com/bfs/ai_subtitle/prod/123.json?auth=abc',
    'https://aisubtitle.hdslb.com.evil.com/bfs/ai_subtitle/prod/123.json?auth=abc',
    'https://i0.hdslb.com/bfs/ai_subtitle/prod/123.json?auth=abc',
    'https://aisubtitle.hdslb.com/bfs/subtitle/prod/123.json?auth=abc',
    'https://aisubtitle.hdslb.com/bfs/ai_subtitlex/prod/123.json?auth=abc',
    'ftp://aisubtitle.hdslb.com/bfs/ai_subtitle/prod/123.json?auth=abc',
    'not a url'
  ]) {
    assert.equal(isBiliAisubtitleResourceUrl(bad), false, bad);
  }
});

test('biliNormalizedLangToDataLan maps original zh-Hans to ai-zh', () => {
  assert.equal(biliNormalizedLangToDataLan('zh-Hans'), 'ai-zh');
  assert.equal(biliNormalizedLangToDataLan('zh-CN'), 'ai-zh');
  assert.equal(biliNormalizedLangToDataLan('en'), 'ai-en');
});

test('readBilibiliNativeSubtitle returns null when page video does not match', async () => {
  const doc = makeDoc({ options: { 'ai-zh': { active: true } } });
  await withGlobals({
    location: { href: 'https://www.bilibili.com/video/BV1other?p=1' },
    document: doc,
    performance: { getEntriesByType() { return [{ name: 'https://aisubtitle.hdslb.com/bfs/ai_subtitle/prod/a.json?x=1' }]; } },
    fetch: async () => { throw new Error('should not fetch'); }
  }, async () => {
    const res = await readBilibiliNativeSubtitle({ id: 'BV1Abc123xyZ', part: 1 }, 'zh-Hans');
    assert.equal(res, null);
  });
});

test('readBilibiliNativeSubtitle reads active ai-zh resource without clicking', async () => {
  const doc = makeDoc({ options: { 'ai-zh': { active: true } } });
  const calls = [];
  await withGlobals({
    location: { href: 'https://www.bilibili.com/video/BV1Abc123xyZ?p=2' },
    document: doc,
    performance: {
      getEntriesByType(type) {
        assert.equal(type, 'resource');
        return [
          { name: 'https://aisubtitle.hdslb.com/bfs/ai_subtitle/prod/zh.json?auth=SECRET&sign=1' },
          { name: 'https://example.com/other.js' }
        ];
      }
    },
    fetch: async (url, opts) => {
      calls.push({ url, opts });
      return { ok: true, async json() { return { lang: 'zh-Hans', body: [{ from: 0, to: 1, content: '你好' }] }; } };
    }
  }, async () => {
    const res = await readBilibiliNativeSubtitle({ id: 'BV1Abc123xyZ', part: 2 }, 'zh-Hans');
    assert.deepEqual(res, { lang: 'zh-Hans', body: [{ from: 0, to: 1, content: '你好' }] });
  });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].opts.credentials, 'omit');
  assert.equal(calls[0].opts.redirect, 'error');
  assert.match(calls[0].url, /^https:\/\/aisubtitle\.hdslb\.com\/bfs\/ai_subtitle\//);
  assert.equal(doc.options['ai-zh'].clicked || 0, 0);
});

test('readBilibiliNativeSubtitle clicks requested language and restores original on same page', async () => {
  const doc = makeDoc({ options: { 'ai-en': { active: true }, 'ai-zh': { active: false } } });
  const fetchCalls = [];
  const resources = [{ name: 'https://aisubtitle.hdslb.com/bfs/ai_subtitle/prod/en.json?auth=E1' }];
  await withGlobals({
    location: { href: 'https://www.bilibili.com/video/BV1Abc123xyZ?p=1' },
    document: doc,
    performance: { getEntriesByType() { return resources.slice(); } },
    fetch: async (url, opts) => {
      fetchCalls.push({ url, opts });
      return { ok: true, async json() {
        if (url.includes('/en.json')) return { lang: 'en', body: [{ from: 0, to: 1, content: 'hi' }] };
        return { lang: 'zh-Hans', body: [{ from: 0, to: 1, content: '你好' }] };
      } };
    }
  }, async () => {
    const origClick = doc.options['ai-zh'].click.bind(doc.options['ai-zh']);
    doc.options['ai-zh'].click = () => { origClick(); resources.push({ name: 'https://aisubtitle.hdslb.com/bfs/ai_subtitle/prod/zh.json?auth=Z1' }); };
    const res = await readBilibiliNativeSubtitle({ id: 'BV1Abc123xyZ', part: 1 }, 'zh-Hans');
    assert.deepEqual(res, { lang: 'zh-Hans', body: [{ from: 0, to: 1, content: '你好' }] });
  });
  assert.equal(doc.options['ai-zh'].clicked, 1);
  assert.equal(doc.options['ai-en'].clicked, 1);
  assert.equal(doc.options['ai-en']._active, true);
  assert.ok(fetchCalls.some(c => c.url.includes('/zh.json')));
  assert.ok(fetchCalls.every(c => c.opts.credentials === 'omit' && c.opts.redirect === 'error'));
});

test('readBilibiliNativeSubtitle does not click when original cannot be restored', async () => {
  const doc = makeDoc({ options: { 'ai-zh': { active: false } } });
  await withGlobals({
    location: { href: 'https://www.bilibili.com/video/BV1Abc123xyZ?p=1' },
    document: doc,
    performance: { getEntriesByType() { return []; } },
    fetch: async () => { throw new Error('should not fetch'); }
  }, async () => {
    const res = await readBilibiliNativeSubtitle({ id: 'BV1Abc123xyZ', part: 1 }, 'zh-Hans');
    assert.equal(res, null);
  });
  assert.equal(doc.options['ai-zh'].clicked || 0, 0);
});

test('readBilibiliNativeSubtitle returns null when fetched lang does not match requested', async () => {
  const doc = makeDoc({ options: { 'ai-zh': { active: true } } });
  await withGlobals({
    location: { href: 'https://www.bilibili.com/video/BV1Abc123xyZ?p=1' },
    document: doc,
    performance: { getEntriesByType() { return [{ name: 'https://aisubtitle.hdslb.com/bfs/ai_subtitle/prod/en.json?x=1' }]; } },
    fetch: async () => ({ ok: true, async json() { return { lang: 'en', body: [{ from: 0, to: 1, content: 'hi' }] }; } })
  }, async () => {
    const res = await readBilibiliNativeSubtitle({ id: 'BV1Abc123xyZ', part: 1 }, 'zh-Hans');
    assert.equal(res, null);
  });
});

test('readBilibiliNativeSubtitle ignores non-aisubtitle resources', async () => {
  const doc = makeDoc({ options: { 'ai-zh': { active: true } } });
  const calls = [];
  await withGlobals({
    location: { href: 'https://www.bilibili.com/video/BV1Abc123xyZ?p=1' },
    document: doc,
    performance: { getEntriesByType() { return [
      { name: 'https://i0.hdslb.com/bfs/subtitle/zh.json?x=1' },
      { name: 'https://aisubtitle.hdslb.com/bfs/other/zh.json?x=1' },
      { name: 'https://evil.com/bfs/ai_subtitle/prod/zh.json?x=1' }
    ]; } },
    fetch: async (url) => { calls.push(url); return { ok: true, async json() { return { lang: 'zh-Hans', body: [{ from: 0, to: 1, content: 'x' }] }; } }; }
  }, async () => {
    const res = await readBilibiliNativeSubtitle({ id: 'BV1Abc123xyZ', part: 1 }, 'zh-Hans');
    assert.equal(res, null);
  });
  assert.deepEqual(calls, []);
});

test('readBilibiliNativeSubtitle guards stale navigation and does not restore after page change', async () => {
  const doc = makeDoc({ options: { 'ai-en': { active: true }, 'ai-zh': { active: false } } });
  const resources = [{ name: 'https://aisubtitle.hdslb.com/bfs/ai_subtitle/prod/en.json?auth=E1' }];
  const loc = { href: 'https://www.bilibili.com/video/BV1Abc123xyZ?p=1' };
  await withGlobals({
    location: loc,
    document: doc,
    performance: { getEntriesByType() { return resources.slice(); } },
    fetch: async (url) => {
      if (url.includes('/zh.json')) {
        loc.href = 'https://www.bilibili.com/video/BV1Other?p=1';
        return { ok: true, async json() { return { lang: 'zh-Hans', body: [{ from: 0, to: 1, content: '你好' }] }; } };
      }
      return { ok: true, async json() { return { lang: 'en', body: [] }; } };
    }
  }, async () => {
    const origClick = doc.options['ai-zh'].click.bind(doc.options['ai-zh']);
    doc.options['ai-zh'].click = () => { origClick(); resources.push({ name: 'https://aisubtitle.hdslb.com/bfs/ai_subtitle/prod/zh.json?auth=Z1' }); };
    const res = await readBilibiliNativeSubtitle({ id: 'BV1Abc123xyZ', part: 1 }, 'zh-Hans');
    assert.equal(res, null);
  });
  assert.equal(doc.options['ai-zh'].clicked, 1);
  assert.equal(doc.options['ai-en'].clicked || 0, 0);
});

test('ignore a previous episode and skip a track longer than the current video', async () => {
  const doc=makeDoc({options:{'ai-zh':{active:true}}});
  const host='https://aisubtitle.hdslb.com/bfs/ai_subtitle/prod/';
  const resources=[host+'old.json','https://api.bilibili.com/x/v2/subtitle/web/view?oid=1',host+'new.json'];
  const calls=[];
  await withGlobals({
    document:doc,location:{href:'https://www.bilibili.com/ja/video/BV1Tp1WzyETH/'},
    performance:{getEntriesByType(){return resources.map(name=>({name}));}},
    fetch:async url=>{calls.push(url);return {ok:true,json:async()=>({lang:'zh',body:[{from:0,to:999,content:'wrong'}]})};}
  },async()=>assert.equal(await readBilibiliNativeSubtitle({id:'BV1Tp1WzyETH',part:1},'zh-Hans'),null));
  assert.deepEqual(calls,[host+'new.json']);
});

test('reuses a loaded translation without changing the Bilibili selection', async () => {
  const doc = makeDoc({options: {'ai-zh': {active:true}, 'ai-ja': {active:false}}});
  const body = [{from:0,to:2,content:'日本語'}];
  await withGlobals({
    document:doc, location:{href:'https://www.bilibili.com/ja/video/BV1Tp1WzyETH/'},
    performance:{getEntriesByType:()=>[{name:'https://aisubtitle.hdslb.com/bfs/ai_subtitle/prod/ja.json'}]},
    fetch:async()=>({ok:true,json:async()=>({lang:'ja',body})})
  },async()=>assert.deepEqual(await readBilibiliNativeSubtitle({id:'BV1Tp1WzyETH',part:1},'ja'),{lang:'ja',body}));
  assert.equal(doc.options['ai-ja'].clicked||0,0);
  assert.equal(doc.options['ai-zh']._active,true);
});
