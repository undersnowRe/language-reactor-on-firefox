import test from 'node:test';
import assert from 'node:assert/strict';
import {identifySource} from '../extension/src/source.mjs';
import {readBilibiliTrack, normalizeBilibiliLang, selectBilibiliSubtitle, parseBilibiliSubtitleBody} from '../extension/src/bilibili.mjs';

test('identifySource recognizes Bilibili BV ja URL with part', () => {
  const s = identifySource('https://www.bilibili.com/ja/video/BV1Abc123xyZ?p=2');
  assert.deepEqual({
    kind: s.kind,
    id: s.id,
    part: s.part,
    key: s.key,
    url: s.url,
  }, {
    kind: 'bilibili',
    id: 'BV1Abc123xyZ',
    part: 2,
    key: 'bilibili:BV1Abc123xyZ:p2',
    url: 'https://www.bilibili.com/ja/video/BV1Abc123xyZ?p=2',
  });
});

test('identifySource recognizes /video/ BV and av numeric with default part', () => {
  const bv = identifySource('https://www.bilibili.com/video/BV1Abc123xyZ/');
  assert.equal(bv.kind, 'bilibili');
  assert.equal(bv.id, 'BV1Abc123xyZ');
  assert.equal(bv.part, 1);
  assert.equal(bv.url, 'https://www.bilibili.com/ja/video/BV1Abc123xyZ?p=1');

  const av = identifySource('https://www.bilibili.com/video/av170001?p=3');
  assert.equal(av.kind, 'bilibili');
  assert.equal(av.id, 'av170001');
  assert.equal(av.part, 3);
  assert.equal(av.key, 'bilibili:av170001:p3');
  assert.equal(av.url, 'https://www.bilibili.com/ja/video/av170001?p=3');
});

test('identifySource rejects invalid bilibili URLs', () => {
  assert.equal(identifySource('https://www.bilibili.com/video/BV1Abc123xyZ?p=0'), null);
  assert.equal(identifySource('https://www.bilibili.com/video/BV1Abc123xyZ?p=1x'), null);
  assert.equal(identifySource('https://example.com/video/BV1Abc123xyZ?p=1'), null);
  assert.equal(identifySource('https://www.bilibili.com/bangumi/play/ep1'), null);
});

test('normalizeBilibiliLang maps common Bilibili codes', () => {
  assert.equal(normalizeBilibiliLang('ai-zh'), 'zh-Hans');
  assert.equal(normalizeBilibiliLang('zh-CN'), 'zh-Hans');
  assert.equal(normalizeBilibiliLang('zh-Hans'), 'zh-Hans');
  assert.equal(normalizeBilibiliLang('en'), 'en');
  assert.equal(normalizeBilibiliLang('ja'), 'ja');
  assert.equal(normalizeBilibiliLang('zh-Hant'), 'zh-Hant');
});

test('selectBilibiliSubtitle picks mapped language', () => {
  const subs = [
    {lan: 'ai-en', subtitle_url: 'https://i0.hdslb.com/bfs/subtitle/en.json'},
    {lan: 'ai-zh', subtitle_url: 'https://i0.hdslb.com/bfs/subtitle/zh.json'},
  ];
  const chosen = selectBilibiliSubtitle(subs, 'zh-CN');
  assert.equal(chosen.lan, 'ai-zh');
});

test('parseBilibiliSubtitleBody returns start/end/text cues', () => {
  const cues = parseBilibiliSubtitleBody({
    body: [
      {from: 1.5, to: 3, content: 'こんにちは'},
      {from: 3, to: 4.2, content: '世界'},
      {from: 5, to: 5, content: 'bad'},
    ]
  });
  assert.deepEqual(cues, [
    {start: 1.5, end: 3, text: 'こんにちは'},
    {start: 3, end: 4.2, text: '世界'},
  ]);
});

test('readBilibiliTrack fetches view/player/subtitle with correct options', async () => {
  const calls = [];
  const fetchImpl = async (url, opts) => {
    calls.push({url: String(url), opts});
    const u = new URL(url);
    if (u.pathname === '/x/web-interface/view') {
      assert.equal(u.searchParams.get('bvid'), 'BV1Abc123xyZ');
      return {ok: true, status: 200, json: async () => ({code: 0, data: {pages: [{page: 1, cid: 100}, {page: 2, cid: 200}]}})};
    }
    if (u.pathname === '/x/player/v2') {
      assert.equal(u.searchParams.get('bvid'), 'BV1Abc123xyZ');
      assert.equal(u.searchParams.get('cid'), '200');
      return {ok: true, status: 200, json: async () => ({code: 0, data: {subtitle: {subtitles: [
        {lan: 'ai-en', subtitle_url: 'https://i0.hdslb.com/bfs/subtitle/en.json'},
        {lan: 'ai-zh', subtitle_url: '//i0.hdslb.com/bfs/subtitle/zh.json'},
      ]}}})};
    }
    if (u.hostname === 'i0.hdslb.com') {
      return {ok: true, status: 200, json: async () => ({body: [{from: 0, to: 1.25, content: '你好'}]})};
    }
    throw new Error('unexpected url ' + url);
  };

  const source = identifySource('https://www.bilibili.com/video/BV1Abc123xyZ?p=2');
  const result = await readBilibiliTrack(source, {needCaptions: true, language: 'zh-Hans'}, {fetchImpl});

  assert.deepEqual(result, {cues: [{start: 0, end: 1.25, text: '你好'}]});
  assert.equal(calls.length, 3);
  assert.equal(calls[0].opts.credentials, 'include');
  assert.equal(calls[0].opts.redirect, 'error');
  assert.equal(calls[1].opts.credentials, 'include');
  assert.equal(calls[1].opts.redirect, 'error');
  assert.equal(new URL(calls[2].url).hostname, 'i0.hdslb.com');
  assert.equal(calls[2].opts.credentials, 'omit');
  assert.equal(calls[2].opts.redirect, 'error');
});

test('readBilibiliTrack uses aid and selected page cid', async () => {
  const calls = [];
  const fetchImpl = async (url) => {
    calls.push(String(url));
    const u = new URL(url);
    if (u.pathname === '/x/web-interface/view') {
      assert.equal(u.searchParams.get('aid'), '170001');
      assert.equal(u.searchParams.get('bvid'), null);
      return {ok: true, status: 200, json: async () => ({code: 0, data: {pages: [{page: 1, cid: 11}, {page: 3, cid: 33}]}})};
    }
    if (u.pathname === '/x/player/v2') {
      assert.equal(u.searchParams.get('aid'), '170001');
      assert.equal(u.searchParams.get('cid'), '33');
      return {ok: true, status: 200, json: async () => ({code: 0, data: {subtitle: {subtitles: [{lan: 'ja', subtitle_url: 'https://www.bilibili.com/subtitle/ja.json'}]}}})};
    }
    return {ok: true, status: 200, json: async () => ({body: [{from: 1, to: 2, content: 'テスト'}]})};
  };

  const source = identifySource('https://www.bilibili.com/ja/video/av170001?p=3');
  const result = await readBilibiliTrack(source, {study: true, language: 'ja'}, {fetchImpl});
  assert.deepEqual(result.cues[0].text, 'テスト');
  assert.ok(calls[0].includes('aid=170001'));
});

test('readBilibiliTrack rejects disallowed subtitle host and non-https', async () => {
  const baseFetch = (subtitleUrl) => async (url) => {
    const u = new URL(url);
    if (u.pathname === '/x/web-interface/view') return {ok: true, status: 200, json: async () => ({code: 0, data: {pages: [{page: 1, cid: 9}]}})};
    if (u.pathname === '/x/player/v2') return {ok: true, status: 200, json: async () => ({code: 0, data: {subtitle: {subtitles: [{lan: 'en', subtitle_url: subtitleUrl}]}}})};
    throw new Error('should not fetch subtitle body');
  };

  await assert.rejects(
    () => readBilibiliTrack({kind:'bilibili', id:'BV1Abc123xyZ', part:1}, {needCaptions:true, language:'en'}, {fetchImpl: baseFetch('invalid')}),
    /字幕URLが不正/
  );
  await assert.rejects(
    () => readBilibiliTrack({kind:'bilibili', id:'BV1Abc123xyZ', part:1}, {needCaptions:true, language:'en'}, {fetchImpl: baseFetch('https://evil.example.com/sub.json')}),
    /ホストが許可されていません/
  );
  await assert.rejects(
    () => readBilibiliTrack({kind:'bilibili', id:'BV1Abc123xyZ', part:1}, {needCaptions:true, language:'en'}, {fetchImpl: baseFetch('http://i0.hdslb.com/bfs/subtitle/en.json')}),
    /不正/
  );
});

test('readBilibiliTrack throws Japanese errors for missing subtitle/part', async () => {
  const fetchImpl = async (url) => {
    const u = new URL(url);
    if (u.pathname === '/x/web-interface/view') return {ok: true, status: 200, json: async () => ({code: 0, data: {pages: [{page: 1, cid: 9}]}})};
    if (u.pathname === '/x/player/v2') return {ok: true, status: 200, json: async () => ({code: 0, data: {subtitle: {subtitles: []}}})};
    throw new Error('unexpected');
  };
  await assert.rejects(
    () => readBilibiliTrack({kind:'bilibili', id:'BV1Abc123xyZ', part:2}, {needCaptions:true, language:'ja'}, {fetchImpl}),
    /パート\(p=2\)が見つかりません/
  );

  const fetchImpl2 = async (url) => {
    const u = new URL(url);
    if (u.pathname === '/x/web-interface/view') return {ok: true, status: 200, json: async () => ({code: 0, data: {pages: [{page: 1, cid: 9}]}})};
    if (u.pathname === '/x/player/v2') return {ok: true, status: 200, json: async () => ({code: 0, data: {subtitle: {subtitles: []}}})};
    throw new Error('unexpected');
  };
  await assert.rejects(
    () => readBilibiliTrack({kind:'bilibili', id:'BV1Abc123xyZ', part:1}, {needCaptions:true, language:'ja'}, {fetchImpl: fetchImpl2}),
    /字幕がありません/
  );
});

test('normalize the BV prefix while preserving the case-sensitive ID', () => {
  assert.equal(identifySource('https://www.bilibili.com/ja/video/bv1Abc123xyZ').id,'BV1Abc123xyZ');
});

test('readBilibiliTrack gives login guidance when subtitle requires login and no usable subtitle exists', async () => {
  const fetchImpl = async (url) => {
    const u = new URL(url);
    if (u.pathname === '/x/web-interface/view') return {ok: true, status: 200, json: async () => ({code: 0, data: {pages: [{page: 1, cid: 9}]}})};
    if (u.pathname === '/x/player/v2') return {ok: true, status: 200, json: async () => ({code: 0, data: {need_login_subtitle: true, subtitle: {subtitles: []}}})};
    throw new Error('unexpected ' + url);
  };
  await assert.rejects(
    () => readBilibiliTrack({kind:'bilibili', id:'BV1Abc123xyZ', part:1}, {needCaptions:true, language:'ja'}, {fetchImpl}),
    /Bilibiliにログイン/
  );
});

test('readBilibiliTrack preserves usable subtitle even when login_subtitle flag is true', async () => {
  const fetchImpl = async (url) => {
    const u = new URL(url);
    if (u.pathname === '/x/web-interface/view') return {ok: true, status: 200, json: async () => ({code: 0, data: {pages: [{page: 1, cid: 9}]}})};
    if (u.pathname === '/x/player/v2') return {ok: true, status: 200, json: async () => ({code: 0, data: {need_login_subtitle: true, subtitle: {subtitles: [{lan: 'ja', subtitle_url: 'https://i0.hdslb.com/bfs/subtitle/ja.json'}]}}})};
    if (u.hostname === 'i0.hdslb.com') return {ok: true, status: 200, json: async () => ({body: [{from: 0, to: 1, content: 'こんにちは'}]})};
    throw new Error('unexpected ' + url);
  };
  const result = await readBilibiliTrack({kind:'bilibili', id:'BV1Abc123xyZ', part:1}, {needCaptions:true, language:'ja'}, {fetchImpl});
  assert.deepEqual(result.cues, [{start: 0, end: 1, text: 'こんにちは'}]);
});

test('readBilibiliTrack tries next same-language track when first is empty and never requests wrong language', async () => {
  const calls = [];
  const fetchImpl = async (url) => {
    const u = new URL(url);
    calls.push(u.href);
    if (u.pathname === '/x/web-interface/view') return {ok: true, status: 200, json: async () => ({code: 0, data: {pages: [{page: 1, cid: 9}]}})};
    if (u.pathname === '/x/player/v2') return {ok: true, status: 200, json: async () => ({code: 0, data: {subtitle: {subtitles: [
      {lan: 'en-US', subtitle_url: 'https://i0.hdslb.com/bfs/subtitle/en-us-empty.json'},
      {lan: 'en', subtitle_url: 'https://i0.hdslb.com/bfs/subtitle/en-ok.json'},
      {lan: 'ja', subtitle_url: 'https://i0.hdslb.com/bfs/subtitle/ja.json'},
    ]}}})};
    if (u.href === 'https://i0.hdslb.com/bfs/subtitle/en-us-empty.json') return {ok: true, status: 200, json: async () => ({body: []})};
    if (u.href === 'https://i0.hdslb.com/bfs/subtitle/en-ok.json') return {ok: true, status: 200, json: async () => ({body: [{from: 0, to: 1, content: 'hello'}]})};
    throw new Error('unexpected ' + url);
  };
  const result = await readBilibiliTrack({kind:'bilibili', id:'BV1Abc123xyZ', part:1}, {needCaptions:true, language:'en'}, {fetchImpl});
  assert.deepEqual(result.cues, [{start: 0, end: 1, text: 'hello'}]);
  assert.ok(calls.includes('https://i0.hdslb.com/bfs/subtitle/en-us-empty.json'));
  assert.ok(calls.includes('https://i0.hdslb.com/bfs/subtitle/en-ok.json'));
  assert.ok(!calls.includes('https://i0.hdslb.com/bfs/subtitle/ja.json'));
});

test('readBilibiliTrack prefers official CC over ai for same language', async () => {
  const calls = [];
  const fetchImpl = async (url) => {
    const u = new URL(url);
    calls.push(u.href);
    if (u.pathname === '/x/web-interface/view') return {ok: true, status: 200, json: async () => ({code: 0, data: {pages: [{page: 1, cid: 9}]}})};
    if (u.pathname === '/x/player/v2') return {ok: true, status: 200, json: async () => ({code: 0, data: {subtitle: {subtitles: [
      {lan: 'ai-en', subtitle_url: 'https://i0.hdslb.com/bfs/subtitle/en-ai.json'},
      {lan: 'en', subtitle_url: 'https://i0.hdslb.com/bfs/subtitle/en-official.json'},
    ]}}})};
    if (u.href === 'https://i0.hdslb.com/bfs/subtitle/en-ai.json') return {ok: true, status: 200, json: async () => ({body: [{from: 0, to: 1, content: 'ai'}]})};
    if (u.href === 'https://i0.hdslb.com/bfs/subtitle/en-official.json') return {ok: true, status: 200, json: async () => ({body: [{from: 0, to: 1, content: 'official'}]})};
    throw new Error('unexpected ' + url);
  };
  const result = await readBilibiliTrack({kind:'bilibili', id:'BV1Abc123xyZ', part:1}, {needCaptions:true, language:'en'}, {fetchImpl});
  assert.deepEqual(result.cues, [{start: 0, end: 1, text: 'official'}]);
  assert.deepEqual(calls.filter(c => c.includes('/bfs/subtitle/')), ['https://i0.hdslb.com/bfs/subtitle/en-official.json']);
});

test('readBilibiliTrack tries next same-language track when first zh-Hans is empty and never requests wrong script', async () => {
  const calls = [];
  const fetchImpl = async (url) => {
    const u = new URL(url);
    calls.push(u.href);
    if (u.pathname === '/x/web-interface/view') return {ok: true, status: 200, json: async () => ({code: 0, data: {pages: [{page: 1, cid: 9}]}})};
    if (u.pathname === '/x/player/v2') return {ok: true, status: 200, json: async () => ({code: 0, data: {subtitle: {subtitles: [
      {lan: 'zh-Hans', subtitle_url: 'https://i0.hdslb.com/bfs/subtitle/zh-hans-empty.json'},
      {lan: 'zh-CN', subtitle_url: 'https://i0.hdslb.com/bfs/subtitle/zh-cn-ok.json'},
      {lan: 'zh-Hant', subtitle_url: 'https://i0.hdslb.com/bfs/subtitle/zh-hant.json'},
      {lan: 'en', subtitle_url: 'https://i0.hdslb.com/bfs/subtitle/en.json'},
    ]}}})};
    if (u.href === 'https://i0.hdslb.com/bfs/subtitle/zh-hans-empty.json') return {ok: true, status: 200, json: async () => ({body: []})};
    if (u.href === 'https://i0.hdslb.com/bfs/subtitle/zh-cn-ok.json') return {ok: true, status: 200, json: async () => ({body: [{from: 0, to: 1, content: '你好'}]})};
    throw new Error('unexpected ' + url);
  };
  const result = await readBilibiliTrack({kind:'bilibili', id:'BV1Abc123xyZ', part:1}, {needCaptions:true, language:'zh-Hans'}, {fetchImpl});
  assert.deepEqual(result.cues, [{start: 0, end: 1, text: '你好'}]);
  assert.ok(calls.includes('https://i0.hdslb.com/bfs/subtitle/zh-hans-empty.json'));
  assert.ok(calls.includes('https://i0.hdslb.com/bfs/subtitle/zh-cn-ok.json'));
  assert.ok(!calls.includes('https://i0.hdslb.com/bfs/subtitle/zh-hant.json'));
  assert.ok(!calls.includes('https://i0.hdslb.com/bfs/subtitle/en.json'));
});

test('readBilibiliTrack tries next same-language track when first fetch fails', async () => {
  const calls = [];
  const fetchImpl = async (url) => {
    const u = new URL(url);
    calls.push(u.href);
    if (u.pathname === '/x/web-interface/view') return {ok: true, status: 200, json: async () => ({code: 0, data: {pages: [{page: 1, cid: 9}]}})};
    if (u.pathname === '/x/player/v2') return {ok: true, status: 200, json: async () => ({code: 0, data: {subtitle: {subtitles: [
      {lan: 'en-US', subtitle_url: 'https://i0.hdslb.com/bfs/subtitle/en-us-bad.json'},
      {lan: 'en', subtitle_url: 'https://i0.hdslb.com/bfs/subtitle/en-ok.json'},
      {lan: 'ja', subtitle_url: 'https://i0.hdslb.com/bfs/subtitle/ja.json'},
    ]}}})};
    if (u.href === 'https://i0.hdslb.com/bfs/subtitle/en-us-bad.json') return {ok: false, status: 500, json: async () => ({})};
    if (u.href === 'https://i0.hdslb.com/bfs/subtitle/en-ok.json') return {ok: true, status: 200, json: async () => ({body: [{from: 0, to: 1, content: 'hello'}]})};
    throw new Error('unexpected ' + url);
  };
  const result = await readBilibiliTrack({kind:'bilibili', id:'BV1Abc123xyZ', part:1}, {needCaptions:true, language:'en'}, {fetchImpl});
  assert.deepEqual(result.cues, [{start: 0, end: 1, text: 'hello'}]);
  assert.ok(!calls.includes('https://i0.hdslb.com/bfs/subtitle/ja.json'));
});

test('readBilibiliTrack keeps a Japanese error when all matching language tracks fail', async () => {
  const fetchImpl = async (url) => {
    const u = new URL(url);
    if (u.pathname === '/x/web-interface/view') return {ok: true, status: 200, json: async () => ({code: 0, data: {pages: [{page: 1, cid: 9}]}})};
    if (u.pathname === '/x/player/v2') return {ok: true, status: 200, json: async () => ({code: 0, data: {subtitle: {subtitles: [
      {lan: 'en-US', subtitle_url: 'https://i0.hdslb.com/bfs/subtitle/en-us-empty.json'},
      {lan: 'en', subtitle_url: 'https://i0.hdslb.com/bfs/subtitle/en-bad.json'},
    ]}}})};
    if (u.href === 'https://i0.hdslb.com/bfs/subtitle/en-us-empty.json') return {ok: true, status: 200, json: async () => ({body: []})};
    if (u.href === 'https://i0.hdslb.com/bfs/subtitle/en-bad.json') return {ok: false, status: 500, json: async () => ({})};
    throw new Error('unexpected ' + url);
  };
  await assert.rejects(
    () => readBilibiliTrack({kind:'bilibili', id:'BV1Abc123xyZ', part:1}, {needCaptions:true, language:'en'}, {fetchImpl}),
    (e) => e instanceof Error && /字幕/.test(e.message)
  );
});
