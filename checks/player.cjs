const {firefox}=require('playwright'),assert=require('node:assert/strict');
(async()=>{
 const browser=await firefox.launch();
 try{
 const page=await browser.newPage();
 const errors=[];
 page.on('pageerror',e=>{errors.push(e.message);console.error(e)});
 const prefs={};
 await page.exposeFunction('readPrefs',()=>prefs);
 await page.exposeFunction('savePrefs',p=>Object.assign(prefs,p));
 await page.route('**/*',route=>route.fulfill({contentType:'text/html',body:'<style>video{display:block;width:900px;height:500px} .ytp-chrome-bottom,[data-uia=timeline]{height:30px}</style><div id="movie_player"><video></video><div class="ytp-chrome-bottom"><div class="ytp-left-controls"><span class="ytp-volume-area"><button class="ytp-mute-button"></button><div class="ytp-volume-panel"></div></span><span>time</span></div></div></div><div class="bpx-player-control-wrap"><div class="bpx-player-control-bottom"><div class="bpx-player-control-bottom-left"><button class="bpx-player-ctrl-volume">volume</button></div></div></div><div data-uia="timeline"></div><div><button data-uia="control-volume"></button><button>next</button></div>'}));
 const btn=page.locator('.rl-mono-native');
 async function state(s){
 await page.waitForSelector('.rl-mono-native[data-state="'+s+'"]',{timeout:4500});
 assert.equal(await btn.count(),1);
 assert.equal(await btn.getAttribute('aria-pressed'),String(s==='on'));
 }
 for(const site of ['netflix','youtube','bilibili']){
 const path=n=>site==='bilibili'?'/ja/video/BV1xx411c7mD/?p='+n:site==='youtube'?'/watch?v=abcdefghij'+n:'/watch/'+(12345+n);
 async function load(n){
 await page.goto('https://www.'+site+'.com'+path(n));
 await page.evaluate(n=>{
 window.requests=[];
 const orig=Element.prototype.attachShadow;
 Element.prototype.attachShadow=function(opts){return window.shadow=orig.call(this,opts)};
 Object.defineProperty(document.querySelector('video'),'readyState',{value:4});
 window.browser={runtime:{onMessage:{addListener(fn){window.send=fn}},sendMessage:async m=>{
 if(m.type==='study'){requests.push(m.language);return {cues:[{start:0,end:5,text:m.language==='ja'?'テスト':'Test'}]}}
 if(n===6)await new Promise(done=>{window.release=done});
 return {enabled:n!==5}}},storage:{local:{get:readPrefs,set:savePrefs},onChanged:{addListener(){},removeListener(){}}}};

 },n);
 for(const js of ['vendor/pinyin.js','src/study-subtitles.js','study.js'])await page.addScriptTag({path:'extension/'+js});
 }
 await load(1);await state('on');
 await page.waitForFunction(()=>window.shadow.querySelector('.cue .text')?.title==='テスト',null,{timeout:3500});
 assert.deepEqual(await page.evaluate(()=>requests),[site==='bilibili'?'zh-Hans':'en','ja']);
 for(const toolbar of [false,true]){
   const before=prefs['studyRl:'+site];
   await page.evaluate(()=>shadow.getElementById('x').click());
   await state('on');
   assert(await page.evaluate(()=>shadow.getElementById('tools').hidden));
   await page.evaluate(toolbar=>toolbar?send({type:'toggle'}):shadow.getElementById('launch').click(),toolbar);
   assert.equal(await page.evaluate(()=>shadow.getElementById('tools').hidden),false);
   assert.equal(prefs['studyRl:'+site],before);
 }
 if(site==='youtube')assert(await btn.evaluate(b=>!!b.closest('.ytp-left-controls')));
 if(site==='bilibili')assert(await btn.evaluate(b=>!!b.closest('.bpx-player-control-wrap')));
 await btn.click();await state('off');
 await page.evaluate(url=>history.pushState({},'',url),path(2));
 await page.waitForTimeout(1700);await state('off');
 assert.deepEqual(await page.evaluate(()=>requests),[site==='bilibili'?'zh-Hans':'en','ja']);await load(3);await state('off');await page.waitForTimeout(450);await state('off');assert.deepEqual(await page.evaluate(()=>requests),[]);
 await btn.click();await state('on');await load(4);await state('on');
 await btn.click();await state('off');await page.evaluate(()=>send({type:'enable-export-subtitles'}));await state('on');
 assert.equal(prefs['studyRl:'+site],false);
 prefs['studyRl:'+site]=true;
 await load(5);await state('off');await page.waitForTimeout(250);await state('off');
 assert.deepEqual(await page.evaluate(()=>requests),[]);
 await load(6);await state('off');
 await btn.click();await state('on');await btn.click();await state('off');
 await page.evaluate(()=>release());await page.waitForTimeout(300);await state('off');
 assert.equal(prefs['studyRl:'+site],false);
 await page.evaluate(()=>document.querySelector('.rl-mono-native').remove());
 await state('off');
 await page.evaluate(()=>document.querySelectorAll('.ytp-volume-area,.bpx-player-ctrl-volume,[data-uia="control-volume"]').forEach(n=>n.remove()));
 await page.waitForFunction(()=>window.shadow.querySelector('#monoFallback.visible')?.dataset.state==='off',null,{timeout:3000});
 assert.equal(await btn.count(),0);
 await page.evaluate(()=>window.shadow.querySelector('#monoFallback').click());
 await page.waitForFunction(()=>window.shadow.querySelector('#monoFallback')?.dataset.state==='on',null,{timeout:3000});
 await page.evaluate(()=>window.shadow.querySelector('#monoFallback').click());
 console.log(site,'PASS default / OFF / SPA / reload / ON / reload',prefs);
 }
 assert.deepEqual(errors,[]);
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
