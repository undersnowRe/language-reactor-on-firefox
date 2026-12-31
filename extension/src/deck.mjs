const esc=s=>String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('[','&#91;').replaceAll('\x1f',' ');
export async function build(items,SQL,JSZip){
 const db=new SQL.Database(),zip=new JSZip(),media={};
 try{
  db.run(`CREATE TABLE col(id integer primary key,crt integer not null,mod integer not null,scm integer not null,ver integer not null,dty integer not null,usn integer not null,ls integer not null,conf text not null,models text not null,decks text not null,dconf text not null,tags text not null);
    CREATE TABLE notes(id integer primary key,guid text not null,mid integer not null,mod integer not null,usn integer not null,tags text not null,flds text not null,sfld integer not null,csum integer not null,flags integer not null,data text not null);
    CREATE TABLE cards(id integer primary key,nid integer not null,did integer not null,ord integer not null,mod integer not null,usn integer not null,type integer not null,queue integer not null,due integer not null,ivl integer not null,factor integer not null,reps integer not null,lapses integer not null,left integer not null,odue integer not null,odid integer not null,flags integer not null,data text not null);
    CREATE TABLE revlog(id integer primary key,cid integer not null,usn integer not null,ease integer not null,ivl integer not null,lastIvl integer not null,factor integer not null,time integer not null,type integer not null);
    CREATE TABLE graves(usn integer not null,oid integer not null,type integer not null);`);

 const mid=1785011115012,now=Math.floor(Date.now()/1000),base=Date.now();
 const names=['Sentence','Reading','Translation','Title','Images','Sentence audio','Source','Language','Platform','VideoID','StartSeconds','EndSeconds','StartMs','EndMs','TargetLanguage','Previous','Next','Japanese'];
 const head='<div class="title"><a href="{{Source}}">{{Title}}</a></div>{{Images}}<main>{{#Previous}}<div>{{Previous}}</div>{{/Previous}}';
 const tail='{{#Next}}<div>{{Next}}</div>{{/Next}}</main>';
 const qfmt=head+'<div class="question">[<span>{{Japanese}}</span>]</div>'+tail;
 const afmt=head+'<div class="answer">{{Reading}}</div>'+tail+'<hr><div class="ja">{{Japanese}}</div><hr>{{Sentence audio}}';
 const css=`.card{text-align:center;font:clamp(21px,4vw,28px)/1.65 system-ui,sans-serif}
 .title{font-size:14px;margin:8px auto 12px}.title a{color:#74869f;text-decoration:none}
 .card img{display:block;width:400px;max-width:100%;height:auto;margin:5px auto}
 main{max-width:860px;margin:34px auto 20px;overflow-wrap:anywhere}
 main>div{margin:22px auto}ruby{margin:0 .05em}rt{font-size:50%}
 .question,.answer{color:#1515ff;font-weight:700}
 .question,.ja{font-size:.86em}.question span,.ja{color:#f000db}
 .ja{margin:22px auto}hr{border:0;border-top:1px solid #888;margin:20px auto}
 .nightMode .answer,.nightMode .question{color:#90acff}
 .nightMode .question span,.nightMode .ja{color:#ff91eb}`;
 const model={id:mid,name:'RL Study • 文脈から原文を復習',type:0,mod:now,usn:-1,sortf:0,did:null,tags:[],
 flds:names.map((name,ord)=>({name,ord,sticky:false,rtl:false,font:'Arial',size:20})),
 tmpls:[{name:'日本語 → 原文と音声',ord:0,qfmt,afmt,bqfmt:'',bafmt:'',did:null}],css,latexPre:'',latexPost:'',req:[[0,'any',[17]]]};
 const decks={};
 const enc=new TextEncoder();
 for(const [i,c] of items.entries()){
 const en=c.lang==='en',did=1785011115000+(en?1:2),id=base+i;
 decks[did]={id:did,name:en?'RL 英語':'RL 中国語',mod:now,usn:-1,desc:'',dyn:0,conf:1,extendNew:10,extendRev:50,collapsed:false,newToday:[0,0],revToday:[0,0],lrnToday:[0,0],timeToday:[0,0]};
 const url=c.url+(c.url.includes('?')?'&':'?')+'start='+c.start+'&end='+c.end;
 const guid=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',enc.encode(url+c.lang+((c.target||"ja")==="ja"?"":c.target)))).slice(0,10),x=>x.toString(16).padStart(2,'0')).join('');
 const images=c.images.map((img,j)=>{
 const k=String(Object.keys(media).length),name='rl_'+guid+'_'+j+'.jpg';
 media[k]=name;zip.file(k,img,{base64:true});return '<img src="'+name+'">';
 }).join('');
 const video=new URL(c.url);
 const youtube=video.hostname==='www.youtube.com';
 const bilibili=video.hostname==='www.bilibili.com' || video.hostname==='bilibili.com';
 const videoID=youtube?video.searchParams.get('v'):video.pathname.replace(/\/$/,'').split('/').pop();
 if(!videoID || !Number.isFinite(c.start)||!Number.isFinite(c.end)||c.start<0||c.end<=c.start)throw Error('動画IDまたは区間が不正です');
 const fields=[esc(c.text),c.html,esc(c.ja),esc(c.title),images,'<audio></audio>',esc(url),c.lang,youtube?'YouTube':bilibili?'Bilibili':'Netflix',videoID,c.start,c.end,Math.round(c.start*1000),Math.round(c.end*1000),c.target||'ja'];
 if(c.audio){
   const k=String(Object.keys(media).length);
   const name='lr_original_'+id+'_'+guid+'.wav';
   zip.file(k,c.audio);media[k]=name;fields[5]='[sound:'+name+']';
 }
 const question=c.japanese??((c.target||'ja')==='ja'?c.ja:'');
 if(!question?.trim())throw Error('日本語の問題文を入力してください。');
 fields.push(c.previous||'',c.next||'',esc(question));
 const sum=new DataView(await crypto.subtle.digest('SHA-1',enc.encode(c.text))).getUint32(0,false);
 db.run('INSERT INTO notes VALUES(?,?,?,?,?,?,?,?,?,?,?)',[id,guid,mid,now,-1,' RLStudy ',fields.join('\x1f'),c.text,sum,0,'']);
 db.run('INSERT INTO cards VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',[id,id,did,0,now,-1,0,0,i+1,0,0,0,0,0,0,0,0,'']);
 }
 db.run('INSERT INTO col VALUES(1,?,?,?,11,0,0,0,?,?,?,?,?)',[now,base,base,'{}',JSON.stringify({[mid]:model}),JSON.stringify(decks),'{}','{}']);
 zip.file('collection.anki2',db.export());zip.file('media',JSON.stringify(media));
 return await zip.generateAsync({type:'uint8array',compression:'DEFLATE'});
 }finally{db.close()}
}
export function recordingBatch(items,sql,zip){
 const changed=new Map();
 const rows=items.map((item,id)=>({id,item,language:item.lang,url:item.url,start:item.start,end:item.end,preview:item.text,fieldIndex:5,audioIndex:0}));
 return {direct:true,rows,changed,
   replace(row,field,bytes){
     if(bytes.length<=44||String.fromCharCode(...bytes.slice(0,4))!=='RIFF'||String.fromCharCode(...bytes.slice(8,12))!=='WAVE')throw Error('音声形式が不正です');
     changed.set(row.id,bytes);
   },
   async export(){
     const ready=rows.filter(r=>changed.has(r.id)).map(r=>({...r.item,audio:changed.get(r.id)}));
     if(!ready.length)throw Error('録音済みのフレーズがありません');
     return build(ready,await sql,zip);
   }
 };
}
