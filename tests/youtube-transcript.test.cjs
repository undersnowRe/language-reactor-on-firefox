const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const src = fs.readFileSync(path.join(__dirname, '../extension/study.js'), 'utf8');
function extract(name) {
  const m = src.match(new RegExp(`function ${name}\\([^)]*\\) \\{[\\s\\S]*?\\n\\}`));
  assert.ok(m, `missing ${name}`);
  return m[0];
}
const api = Function(`
${extract('parseYtTranscriptTime')}
${extract('ytTranscriptLanguageLabels')}
${extract('parseYtTranscriptRows')}
return { parseYtTranscriptTime, ytTranscriptLanguageLabels, parseYtTranscriptRows };
`)();

test('parseYtTranscriptTime parses M:SS and H:MM:SS', () => {
  assert.equal(api.parseYtTranscriptTime('0:05'), 5);
  assert.equal(api.parseYtTranscriptTime('1:23'), 83);
  assert.equal(api.parseYtTranscriptTime('01:02:03'), 3723);
  assert.equal(api.parseYtTranscriptTime('  12:34  '), 754);
  assert.equal(api.parseYtTranscriptTime('bad'), null);
  assert.equal(api.parseYtTranscriptTime('1:60'), null);
});

test('ytTranscriptLanguageLabels maps requested languages to exact YouTube labels', () => {
  assert.deepEqual(api.ytTranscriptLanguageLabels('en'), ['英語', 'English']);
  assert.deepEqual(api.ytTranscriptLanguageLabels('ja'), ['日本語', 'Japanese']);
  assert.ok(api.ytTranscriptLanguageLabels('zh-Hans').includes('简体中文'));
  assert.ok(api.ytTranscriptLanguageLabels('zh-Hant').includes('繁體中文'));
  assert.equal(api.ytTranscriptLanguageLabels('xx'), null);
});

test('parseYtTranscriptRows builds cues and uses next start / duration for end', () => {
  const cues = api.parseYtTranscriptRows([
    { time: '0:01', text: 'Hello' },
    { time: '0:03', text: 'world' },
    { time: 'bad', text: 'skip' },
    { time: '0:02', text: 'there' }
  ], 10);
  assert.deepEqual(cues, [
    { start: 1, end: 2, text: 'Hello' },
    { start: 2, end: 3, text: 'there' },
    { start: 3, end: 10, text: 'world' }
  ]);
});

test('parseYtTranscriptRows drops empty rows and falls back when duration is not usable', () => {
  const cues = api.parseYtTranscriptRows([
    { time: '0:01', text: '   ' },
    { time: '0:02', text: 'ok' }
  ], 2);
  assert.deepEqual(cues, [
    { start: 2, end: 6, text: 'ok' }
  ]);
});

test('language change ignores old rows even if only the player duration changes', async () => {
  const code=src.slice(src.indexOf('async function ytStableRows'),src.indexOf('const ytSettings='));
  const previous=[{start:0,end:5,text:'old'}];
  const current=[{start:0,end:5,text:'new'}];
  const queue=[[{...previous[0],end:6}],[],current];
  const read=Function('ytWaitFor','ytReadRows',code+';return ytStableRows')(
    check=>check()||check()||check(),()=>queue.shift());
  assert.deepEqual(await read(previous),current);
  assert.equal(queue.length,0);
});

test('normal captions take priority and fallback runs only once per failed request', async () => {
  const code=src.slice(src.indexOf('async function track(language'),src.indexOf('const subtitleLoader='));
  let normal=0, native=0;
  const browser={runtime:{sendMessage:async()=>({cues:++normal===2?[{text:'CC',start:0,end:2}]:[]})}};
  const track=Function('browser','translationMode','ytCurrent','readYouTubeTranscript',code+';return track')(
    browser,'machine',()=>true,async()=>{native++;return ['fallback']});
  assert.deepEqual(await track('en'),['fallback']);
  assert.equal((await track('ja'))[0].text,'CC');
  await assert.rejects(track('ja','en',true));
  assert.deepEqual([normal,native],[3,1]);
});

test('YouTube language menu accepts compact and multiline labels only', () => {
  const code=src.slice(src.indexOf('function ytMenuLanguage('),src.indexOf('function ytFindButton('));
  const language=Function(code+';return ytMenuLanguage')();
  assert.equal(language({innerText:'言語日本語'}),'日本語');
  assert.equal(language({innerText:'Language\nEnglish'}),'English');
  assert.equal(language({textContent:'言語\n英語'}),'英語');
  assert.equal(language({innerText:'分析情報を表示する'}),'');
});
