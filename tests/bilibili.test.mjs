import test from 'node:test';
import assert from 'node:assert/strict';
import {identifySource, inferSource} from '../extension/src/source.mjs';
import {bilibiliCaptions} from '../extension/src/bilibili.mjs';

const base = 'https://www.bilibili.com/video/';
const bv = base + 'BV1xx411c7mD/';
test('canonical parts and Anki timestamps', () => {
  const first = identifySource(bv);
  assert.equal(first.key, identifySource(bv+'?p=1').key);
  assert.notEqual(first.key, identifySource(bv+'?p=2').key);
  assert.deepEqual(inferSource([bv+'?p=2&amp;start=5.5&amp;end=10']), {url:bv+'?p=2',start:5.5,end:10});
  assert.equal(identifySource(base+'av2?t=17').start, 17);
});
test('reject unsupported URLs and malformed parts', () => {
  for (const url of [bv+'?p=0',bv+'?p=-2',bv+'?p=2.5',base+'av',base+'BV12',bv.replace('.com','.com.example')])
    assert.equal(identifySource(url),null);
});
test('existing sources', () => {
  assert.equal(identifySource('https://youtu.be/abcdefghijk').key,'youtube:abcdefghijk');
  assert.equal(identifySource('https://www.youtube.com/watch?v=bad'),null);
  assert.equal(identifySource('https://www.netflix.com/watch/123').key,'netflix:123');
});

function fixture(t, tracks, status=200) {
  const calls = [];
  t.mock.method(globalThis,'fetch', async (url, options) => {
    calls.push(new URL(url));
    assert.equal(options.redirect,'error');
    assert.equal(options.credentials,calls.length < 3 ? 'include':'omit');
    const data = calls.length === 1 ? {pages:[{cid:123},{cid:456}]} : {subtitle:{subtitles:tracks}};
    return Response.json(calls.length < 3 ? {code:0,data} : {body:[
      {from:2,to:3,content:' 后 '},{from:1,to:2,content:'先'},{from:5,to:4,content:'bad'}
    ]},{status});
  });
  return calls;
}
const ai = {lan:'ai-zh',subtitle_url:'//aisubtitle.hdslb.com/test'};
test('select P2 and parse AI captions in time order',async t => {
  const calls=fixture(t,[ai]);
  assert.deepEqual(await bilibiliCaptions(identifySource(bv+'?p=2'),'zh-Hans'),
    [{start:1,end:2,text:'先'},{start:2,end:3,text:'后'}]);
  assert.equal(calls[0].searchParams.get('bvid'),'BV1xx411c7mD');
  assert.equal(calls[1].searchParams.get('cid'),'456');
  assert.equal(calls[2].protocol,'https:');
});
test('av ID and manual subtitle preference',async t => {
  const calls=fixture(t,[ai,{lan:'zh-Hans',subtitle_url:'//i0.hdslb.com/manual'}]);
  await bilibiliCaptions(identifySource(base+'av2'),'zh-Hans');
  assert.equal(calls[0].searchParams.get('aid'),'2');
  assert.equal(calls[2].pathname,'/manual');
});
test('block unrelated subtitle origins',async t => {
  const calls=fixture(t,[{lan:'en',subtitle_url:'https://i0.hdslb.com.example/test'}]);
  await assert.rejects(bilibiliCaptions(identifySource(bv),'en'),/URL/);
  assert.equal(calls.length,2);
});
test('missing tracks',async t => {
  fixture(t,[]);
  await assert.rejects(bilibiliCaptions(identifySource(base+'av4'),'ja'),/ログイン/);
});
test('HTTP errors',async t => {
  fixture(t,[],412);
  await assert.rejects(bilibiliCaptions(identifySource(base+'av5'),'en'),/HTTP 412/);
});
