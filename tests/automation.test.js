import test from 'node:test';
import assert from 'node:assert/strict';
let DatabaseSync;try{({DatabaseSync}=await import('node:sqlite'));}catch{}
const dbTest=DatabaseSync?test:test.skip;
import {readFileSync} from 'node:fs';
import {ensureAutomation,jstDay,targetDay,slotAt,reportFromPosts,validateDrafts,generateDaily,approveDay,automationState,saveAutomationSettings,replyAction,syncEngagement} from '../src/automation.js';
import {saveConnection} from '../src/threads.js';
import worker from '../src/index.js';
import {issueSession} from '../src/security.js';
const fixed=Date.parse('2026-11-28T06:00:00+09:00');
const actual=Date.now();
const examples=[
 {category:'業務あるある',text:'月末になると同じ表をいくつも開いて確認することがあります。まず見る列を決めておくと迷いにくいです。'},
 {category:'便利技',text:'Excelのフィルターで空欄だけ表示してみると、入力漏れを探す作業がずいぶん楽になります。'},
 {category:'改善事例',text:'請求書の入力画面は、承認済みの内容を誰が変更できるかも考えておくと運用で困りにくいです。'},
 {category:'その他',text:'紙からパソコンに入力する仕事、どのタイミングが一番面倒でしょうか。作業ごとに違いますね。'}
];
function fakeDb(){
 const db=new DatabaseSync(':memory:');
 db.exec(readFileSync(new URL('../migrations/0001_init.sql',import.meta.url),'utf8'));
 const prepare=(sql,args=[])=>({bind:(...xs)=>prepare(sql,xs),run:async()=>({meta:{changes:Number(db.prepare(sql).run(...args).changes)}}),all:async()=>({results:db.prepare(sql).all(...args)}),first:async()=>db.prepare(sql).get(...args)||null});
 const env={prepare,batch:async statements=>{db.exec('BEGIN');try{const results=[];for(const st of statements)results.push(await st.run());db.exec('COMMIT');return results;}catch(e){db.exec('ROLLBACK');throw e;}}};
 return {db,env};
}
function makeEnv(){
 const {db,env}=fakeDb();let calls=0;
 const bindings={DB:env,SITE_URL:'https://example.com/',ADMIN_PASSWORD:'password',SESSION_SECRET:'session secret',TOKEN_ENCRYPTION_SECRET:'separate secret',THREADS_APP_ID:'123',THREADS_APP_SECRET:'secret',AI:{run:async()=>{calls++;return {response:JSON.stringify({posts:examples,summary:'今週はテーマを広く試す。'})}}}};
 return {db,bindings,get calls(){return calls}};
}
test('日本時間の日付・予約と翌日への切り替え',()=>{
 assert.equal(jstDay(fixed),'2026-11-28');assert.equal(targetDay(fixed),'2026-11-28');
 assert.equal(targetDay(slotAt('2026-11-28','07:40')),'2026-11-29');
 assert.equal(new Date(slotAt('2026-11-28','21:10')).toISOString(),'2026-11-28T12:10:00.000Z');
});
test('反応集計：未取得と公開24時間未満の投稿を除外',()=>{
 const p=(v,t,category='便利技')=>({views:v,replies:1,likes:2,raw_text:'文章',category,published_at:fixed-t,insights_at:fixed});
 const r=reportFromPosts([p(10,86400000),p(30,172800000),p(999,100),{...p(900,172800000),insights_at:null}],fixed);
 assert.equal(r.n,2);assert.equal(r.median_views,20);assert.equal(r.replies,2);
});
test('原稿の重複・リンク・不適切な文体を拒否',()=>{
 assert.equal(validateDrafts(examples).length,4);
 assert.throws(()=>validateDrafts([...examples.slice(0,3),examples[0]]));
 assert.throws(()=>validateDrafts(examples,[examples[1].text]));
 assert.throws(()=>validateDrafts([{...examples[0],text:examples[0].text+' https://spam.example'},...examples.slice(1)]));
 assert.throws(()=>validateDrafts(examples.slice(0,3)));
});
dbTest('初期状態は下書き4件、再実行しても増えない',async()=>{
 const x=makeEnv(),env=x.bindings;const one=await generateDaily(env,'2026-11-28',false,fixed);assert.equal(one.status,'draft');
 const duplicate=await generateDaily(env,'2026-11-28',false,fixed+1000);
 assert.equal(duplicate.skipped,true);assert.equal(x.calls,1);
 assert.equal(x.db.prepare("SELECT count(*) n FROM posts WHERE status='draft'").get().n,4);
 const st=await automationState(env);assert.equal(st.days[0].ids.length,4);
 const approved=await approveDay(env,'2026-11-28',fixed);assert.equal(approved.count,4);
 const actualSlots=x.db.prepare("SELECT scheduled_at FROM posts ORDER BY scheduled_at").all().map(x=>x.scheduled_at);
 assert.deepEqual(actualSlots,['07:40','12:10','18:40','21:10'].map(t=>slotAt('2026-11-28',t)));
 assert.equal((await approveDay(env,'2026-11-28',fixed)).count,0);
});
dbTest('文章生成停止時に公開しない。AIエラーは当日分の原稿で代替',async()=>{
 const x=makeEnv();x.bindings.AI={run:async()=>{throw new Error('AI unavailable')}};
 await saveAutomationSettings(x.bindings,{enabled:false,mode:'scheduled',engagement:true});
 const r=await generateDaily(x.bindings,'2026-11-28',false,fixed);
 assert.equal(r.source,'ChatGPT原稿');assert.equal(r.status,'draft');
 assert.equal(x.db.prepare("SELECT COUNT(*) n FROM posts WHERE status='scheduled'").get().n,0);
});
dbTest('未認証の自動化APIは拒否',async()=>{
 const x=makeEnv();const response=await worker.fetch(new Request('https://studio.example/api/automation'),x.bindings);
 assert.equal(response.status,401);
});
dbTest('同一出所の候補・返信送信結果・二重送信を管理',async()=>{
 const x=makeEnv(),env=x.bindings;
 await ensureAutomation(env);await saveConnection(env,{token:'fake-token',userId:'12345678',username:'self',expiresIn:86400});
 let calls=0;const original=globalThis.fetch;
 globalThis.fetch=async(url,opt)=>{
   calls++;const s=String(url);
   if(s.includes('/threads_publish'))return Response.json({id:'99999999'});
   if(opt.method==='POST')return Response.json({id:'88888888'});
   if(s.includes('/me/threads'))return Response.json({data:[{id:'11111111',text:'元の投稿',timestamp:new Date(actual).toISOString()}]});
   if(s.includes('/11111111/replies'))return Response.json({data:[{id:'22222222',username:'another',text:'作業を減らすにはどうしたらいいですか？',timestamp:new Date(actual).toISOString(),permalink:'https://www.threads.com/@another/post/abc'}]});
   return Response.json({data:[]});
 };
 env.AI={run:async()=>({response:JSON.stringify({replies:[{id:'22222222',text:'作業の手順が決まっているなら、入力と集計を分けてみるのがおすすめです。'}]})})};
 try{
   const r=await syncEngagement(env,actual,true);assert.equal(r.added,1);assert.equal(r.drafted,1);
   assert.equal((await syncEngagement(env,actual,true)).skipped,true);
   assert.equal((await replyAction(env,'22222222','send','作業の手順を決めるところから始めてみてください。',actual)).ok,true);
   const before=calls;await assert.rejects(replyAction(env,'22222222','send','同じ文章を送信しません。',actual));assert.equal(calls,before);
 }finally{globalThis.fetch=original;}
});
dbTest('ログイン済みでも他サイトからの書き込みを拒否',async()=>{
 const x=makeEnv(),token=await issueSession(x.bindings.SESSION_SECRET);
 const res=await worker.fetch(new Request('https://studio.example/api/automation/settings',{method:'POST',headers:{Cookie:'ti_session='+token,Origin:'https://elsewhere.example'},body:'{}'}),x.bindings);assert.equal(res.status,403);
});
