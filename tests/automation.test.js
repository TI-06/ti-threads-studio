import test from 'node:test';
import assert from 'node:assert/strict';
let DatabaseSync;try{({DatabaseSync}=await import('node:sqlite'));}catch{}
const dbTest=DatabaseSync?test:test.skip;
import {readFileSync} from 'node:fs';
import {ensureAutomation,jstDay,targetDay,slotAt,reportFromPosts,validateDrafts,generateDaily,approveDay,automationState,saveAutomationSettings,replyAction,syncEngagement,chooseSlots,TIME_OPTIONS,timeExperiments,activateExistingDaily,hasTextVariety,PATTERNS,validateEditorial,importEditorial} from '../src/automation.js';
import {saveConnection} from '../src/threads.js';
import worker from '../src/index.js';
import {issueSession} from '../src/security.js';
const fixed=Date.parse('2026-11-28T06:00:00+09:00');
const actual=Date.now();
const activeEditorial=JSON.parse(readFileSync(new URL('../src/daily-editorial.json',import.meta.url),'utf8'));
const editorial=JSON.parse(readFileSync(new URL('./fixtures/editorial-revision-20261203.json',import.meta.url),'utf8'));
const examples=editorial.days[0].posts;
const fixture=day=>({...editorial.days[0],date:day,posts:examples.map((p,i)=>({...p,time:chooseSlots(day,null)[i]}))});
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
 assert.equal(validateDrafts(examples).length,5);
 assert.throws(()=>validateDrafts([...examples.slice(0,4),examples[0]]));
 assert.throws(()=>validateDrafts(examples,[examples[1].text]));
 assert.throws(()=>validateDrafts([{...examples[0],text:examples[0].text+' https://spam.example'},...examples.slice(1)]));
 assert.throws(()=>validateDrafts(examples.slice(0,4)));
});
dbTest('下書きモードも維持し、再実行しても増えない',async()=>{
 const x=makeEnv(),env=x.bindings;await saveAutomationSettings(env,{enabled:true,mode:'draft'});const one=await generateDaily(env,'2026-11-28',false,fixed,fixture('2026-11-28'));assert.equal(one.status,'draft');
 const duplicate=await generateDaily(env,'2026-11-28',false,fixed+1000,fixture('2026-11-28'));
 assert.equal(duplicate.skipped,true);assert.equal(x.calls,0);
 assert.equal(x.db.prepare("SELECT count(*) n FROM posts WHERE status='draft'").get().n,5);
 const st=await automationState(env);assert.equal(st.days[0].ids.length,5);
 const approved=await approveDay(env,'2026-11-28',fixed);assert.equal(approved.count,5);
 const actualSlots=x.db.prepare("SELECT scheduled_at FROM posts ORDER BY scheduled_at").all().map(x=>x.scheduled_at);
 assert.deepEqual(actualSlots,chooseSlots('2026-11-28',null).map(t=>slotAt('2026-11-28',t)));
 assert.equal((await approveDay(env,'2026-11-28',fixed)).count,0);
});
dbTest('文章生成停止時に公開しない。AIを使わず完成原稿を取り込む',async()=>{
 const x=makeEnv();x.bindings.AI={run:async()=>{throw new Error('AI unavailable')}};
 await saveAutomationSettings(x.bindings,{enabled:false,mode:'scheduled',engagement:true});
 const r=await generateDaily(x.bindings,editorial.days[0].date,false,slotAt(editorial.days[0].date,'06:00'),editorial.days[0]);
 assert.equal(r.source,'ChatGPT完成原稿');assert.equal(r.status,'draft');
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

import {operationReport,renderOperation,syncKnowledge,knowledgeStatus} from '../src/knowledge.js';
test('実測集計は公開24時間後の完全な新しい観測だけを採用し、秘密情報を出さない',()=>{
 const day=86400000;const row=(id,metrics,other={})=>({id,published_at:fixed-2*day,observed_at:fixed,public_metrics:JSON.stringify(metrics),raw_text:'SECRET_BODY',views:987654321,...other});
 const m={likes:3,replies:1,reposts:0,quotes:0};
 const rows=[row('a',m),row('b',{...m,likes:7}),row('c',{likes:0}),row('d',m,{observed_at:fixed-1.5*day}),row('e',m,{published_at:fixed-100}),row('f',m,{observed_at:null})];
 const r=operationReport(rows,[{ids:JSON.stringify([{id:'a',pattern:'共感から改善'},{id:'b',pattern:'secret-pattern'}])}],fixed);
 assert.equal(r.n,2);assert.equal(r.today,1);assert.equal(r.eligible,5);assert.equal(r.totals.likes,10);assert.equal(r.groups.find(g=>g.pattern==='共感から改善').median,4);
 const text=renderOperation(r);assert.match(text,/未分類/);assert.match(text,/サンプル不足/);assert.doesNotMatch(text,/SECRET_BODY|987654321|secret-pattern/);
 assert.match(renderOperation(operationReport([],[],fixed)),/未取得/);
});
dbTest('ナレッジ同期は未設定なら通信せず、設定後は日中と最終集計のみ、失敗は再試行',async()=>{
 const x=makeEnv(),env=x.bindings;
 const writes=[];const req=async(url,opts)=>{assert.match(url,/^https:\/\/api.github.com\/repos\/TI-06\/ti-docs\/contents\//);assert.equal(opts.redirect,'error');if(opts.method==='PUT'){writes.push({url,body:JSON.parse(opts.body)});return Response.json({});}return new Response(null,{status:404});};
 assert.equal((await syncKnowledge(env,fixed,req)).skipped,true);assert.equal(writes.length,0);
 env.KNOWLEDGE_GITHUB_TOKEN='mock-secret';
 const fail=await syncKnowledge(env,fixed,async()=>new Response('mock-secret',{status:403}));assert.equal(fail.ok,false);assert.doesNotMatch(fail.error,/mock-secret/);
 assert.equal((await syncKnowledge(env,fixed,req)).ok,true);assert.equal(writes.length,2);
 assert.equal((await syncKnowledge(env,fixed+1000,req)).skipped,true);
 const end=slotAt('2026-11-28','23:20');
 assert.equal((await syncKnowledge(env,end,req)).ok,true);assert.equal(writes.length,4);
 assert.equal((await syncKnowledge(env,end+300000,req)).skipped,true);
 assert.equal((await knowledgeStatus(env)).successDay,'2026-11-28');
 assert.match(writes[0].url,/daily\/2026-11\/2026-11-28.md$/);
 assert.doesNotMatch(JSON.stringify(writes),/mock-secret/);
});


test('候補時刻の検証：不正値は採用せず、日を変えると候補が変わる',()=>{
 const one=chooseSlots('2026-11-28',null),two=chooseSlots('2026-11-29',null);
 assert.notDeepEqual(one,two);assert.equal(one.length,5);
 assert.deepEqual(chooseSlots('2026-11-29',{posts:[{time:'06:00'},{time:'12:45'},{time:'14:00'},{time:'19:15'},{time:'21:15'}]}),[two[0],'12:45',two[2],'19:15','21:15']);
 assert.equal(hasTextVariety(examples),true);assert.equal(hasTextVariety(examples.map(p=>({...p,text:'短い文章です。'}))),false);
});
dbTest('初期設定は予約4件、実際の日時をセットし後から停止できる',async()=>{
 const x=makeEnv(),env=x.bindings;
 const day=jstDay(Date.now()+86400000),now=Date.now();
 const r=await generateDaily(env,day,false,now,fixture(day));assert.equal(r.status,'scheduled');assert.equal(r.slots.length,5);
 assert.deepEqual(x.db.prepare("SELECT scheduled_at FROM posts ORDER BY scheduled_at").all().map(p=>p.scheduled_at),r.slots.map(t=>slotAt(day,t)));
 assert.equal((await generateDaily(env,day,false,now,fixture(day))).skipped,true);
 await saveAutomationSettings(env,{enabled:false,mode:'draft',engagement:false});
 assert.equal((await automationState(env)).config.mode,'draft');
 assert.equal((await automationState(env)).config.enabled,false);
});
dbTest('既存の今日の生成済み下書き4件は未来の時刻だけ予約し、他の下書きには触れない',async()=>{
 const x=makeEnv(),env=x.bindings,day='2026-11-28',now=slotAt(day,'11:00');
 await saveAutomationSettings(env,{enabled:true,mode:'draft'});
 const legacy=fixture(day).posts.filter((_,i)=>i!==2);
 const ids=legacy.map((p,i)=>({id:'legacy'+i,slot:p.time,pattern:p.pattern}));
 legacy.forEach((p,i)=>x.db.prepare("INSERT INTO posts(id,body,raw_text,category,status,created_at,updated_at) VALUES(?,?,?,?,?,?,?)").run(ids[i].id,p.text,p.text,p.category,'draft',fixed,fixed));
 x.db.prepare("INSERT INTO studio_daily(day,state,started,ids) VALUES(?,'done',?,?)").run(day,fixed,JSON.stringify(ids));
 x.db.prepare("INSERT INTO posts(id,body,raw_text,status,created_at,updated_at) VALUES('manual','manual','manual','draft',1,1)").run();
 // Simulate the old saved draft mode before a deployment.
 x.db.prepare("DELETE FROM studio_settings WHERE key='auto-reservation-v1'").run();
 // Simulate fresh isolate with same database.
 const migrated={...env,DB:{...env.DB}};
 await activateExistingDaily(migrated,now);
 const rows=x.db.prepare("SELECT scheduled_at FROM posts WHERE status='scheduled' ORDER BY scheduled_at").all();
 assert.equal(rows.length,4);assert.ok(rows.every(p=>p.scheduled_at>now));assert.ok(rows.every((p,i)=>!i||p.scheduled_at-rows[i-1].scheduled_at>=2*3600000));
 assert.equal(x.db.prepare("SELECT status FROM posts WHERE id='manual'").get().status,'draft');
 await activateExistingDaily(migrated,now+60000);
 assert.equal(x.db.prepare("SELECT COUNT(*) n FROM posts WHERE status='scheduled'").get().n,4);
});
test('予約時間の比較は欠測、遅延公開、未成熟観測を除外',()=>{
 const now=Date.parse('2026-11-28T23:20:00+09:00'),start=slotAt('2026-11-26','07:15');
 const p={scheduled_at:start,published_at:start+60000,observed_at:now,public_metrics:JSON.stringify({likes:2,replies:1,reposts:0,quotes:0})};
 assert.deepEqual(timeExperiments([p,{...p,published_at:start+3600000},{...p,public_metrics:'{}'}],now),[{slot:'07:15',n:1,median:3}]);
});


test('週間原稿は35件・5件ずつ、重複なし、全日が品質基準を満たす',()=>{
 const seen=[];
 assert.equal(editorial.days.length,7);
 for(const brief of editorial.days){const r=validateEditorial(brief,brief.date,seen);assert.equal(r.drafts.length,5);seen.push(...r.drafts.map(p=>p.text));}
 assert.equal(seen.length,35);
 assert.throws(()=>validateEditorial(editorial.days[0],'2099-01-01'));
 assert.throws(()=>validateEditorial({...editorial.days[0],posts:editorial.days[0].posts.slice(0,4)},editorial.days[0].date));
});
dbTest('週間原稿をそのまま35件予約、再実行は重複なし・AI不使用・既存手動原稿は維持',async()=>{
 const x=makeEnv(),env=x.bindings,now=Date.now(),start=jstDay(now+86400000);
 const plan={version:2,source:'ChatGPT',days:editorial.days.map((d,i)=>({...d,date:jstDay(now+(i+1)*86400000)}))};
 x.db.prepare("INSERT INTO posts(id,body,raw_text,status,created_at,updated_at) VALUES('manual','manual','manual','draft',1,1)").run();
 const result=await importEditorial(env,now,plan);assert.equal(result.ok,true);assert.equal(result.count,35);
 const rows=x.db.prepare("SELECT raw_text,body,scheduled_at FROM posts WHERE status='scheduled' ORDER BY scheduled_at").all();
 assert.deepEqual(rows.map(p=>p.raw_text),plan.days.flatMap(d=>d.posts.map(p=>p.text)));
 assert.deepEqual(rows.map(p=>p.body),rows.map(p=>p.raw_text));
 assert.deepEqual(rows.map(p=>p.scheduled_at),plan.days.flatMap(d=>d.posts.map(p=>slotAt(d.date,p.time))));
 assert.equal((await importEditorial(env,now,plan)).count,0);assert.equal(x.calls,0);
 assert.equal(x.db.prepare("SELECT status FROM posts WHERE id='manual'").get().status,'draft');
});

function previousEditorial(plan){
 return {...plan,days:plan.days.map(({revision,...d})=>({...d,posts:d.posts.map(({replacesText,...p})=>({...p,text:replacesText}))}))};
}
dbTest('予約済み旧原稿35件を改訂、同一ID・同一日時・同一状態を維持',async()=>{
 const x=makeEnv(),env=x.bindings,now=Date.now();
 const plan={version:2,source:'ChatGPT',days:editorial.days.map((d,i)=>({...d,date:jstDay(now+(i+1)*86400000)}))};
 assert.equal((await importEditorial(env,now,previousEditorial(plan))).count,35);
 const read=()=>x.db.prepare("SELECT id,raw_text,body,scheduled_at,status,category FROM posts ORDER BY scheduled_at").all();
 const before=read();
 const result=await importEditorial(env,now+1000,plan);
 assert.equal(result.ok,true);assert.equal(result.count,0);assert.equal(result.revised,35);assert.equal(result.preserved,0);
 const after=read();
 assert.deepEqual(after.map(p=>p.raw_text),plan.days.flatMap(d=>d.posts.map(p=>p.text)));
 assert.deepEqual(after.map(p=>p.body),after.map(p=>p.raw_text));
 assert.deepEqual(after.map(({raw_text,body,...p})=>p),before.map(({raw_text,body,...p})=>p));
 assert.equal((await importEditorial(env,now+2000,plan)).revised,0);
 assert.equal(read().length,35);assert.equal(x.calls,0);
});
dbTest('改訂は手動編集・公開済・日時変更・送信試行済を保護し、未編集だけ更新',async()=>{
 const x=makeEnv(),env=x.bindings,now=Date.now(),day=jstDay(now+86400000);
 const plan={version:2,source:'ChatGPT',days:[{...editorial.days[0],date:day}]};
 assert.equal((await importEditorial(env,now,previousEditorial(plan))).count,5);
 const read=()=>x.db.prepare("SELECT * FROM posts ORDER BY created_at,id").all();
 const saved=JSON.parse(x.db.prepare("SELECT ids FROM studio_daily WHERE day=?").get(day).ids);
 const ids=saved.map(x=>x.id);
 x.db.prepare("UPDATE posts SET raw_text='手動編集した原稿',body='手動編集した原稿',updated_at=updated_at+100 WHERE id=?").run(ids[0]);
 x.db.prepare("UPDATE posts SET status='published',remote_id='published',published_at=? WHERE id=?").run(now,ids[1]);
 x.db.prepare("UPDATE posts SET scheduled_at=scheduled_at+60000 WHERE id=?").run(ids[2]);
 x.db.prepare("UPDATE posts SET attempts=1 WHERE id=?").run(ids[3]);
 const before=read();
 const r=await importEditorial(env,now+1000,plan);assert.equal(r.ok,true);assert.equal(r.revised,1);assert.equal(r.preserved,4);assert.equal(r.count,0);
 const after=read();for(const id of ids.slice(0,4))assert.deepEqual(after.find(p=>p.id===id),before.find(p=>p.id===id));
 assert.equal(after.find(p=>p.id===ids[4]).raw_text,plan.days[0].posts[4].text);
 assert.equal(after.find(p=>p.id===ids[4]).scheduled_at,before.find(p=>p.id===ids[4]).scheduled_at);
 assert.equal(after.length,5);
});
dbTest('下書きの改訂は公開予約に変えず、本人による編集・取込再実行を保護',async()=>{
 const x=makeEnv(),env=x.bindings,now=Date.now(),day=jstDay(now+86400000);
 await saveAutomationSettings(env,{enabled:true,mode:'draft'});
 const plan={version:2,source:'ChatGPT',days:[{...editorial.days[0],date:day}]};
 assert.equal((await importEditorial(env,now,previousEditorial(plan))).count,5);
 const r=await importEditorial(env,now+1000,plan);assert.equal(r.revised,5);
 assert.equal(x.db.prepare("SELECT count(*) n FROM posts WHERE status='draft' AND scheduled_at IS NULL").get().n,5);
 assert.equal((await importEditorial(env,now+2000,plan)).revised,0);
});


test('現行週間原稿は35件、旧原稿とも重複せずリンク条件を守る',()=>{
 const seen=editorial.days.flatMap(d=>d.posts.map(p=>p.text));
 assert.equal(activeEditorial.days.length,7);
 let links=0;
 for(const brief of activeEditorial.days){const r=validateEditorial(brief,brief.date,seen);assert.equal(r.drafts.length,5);seen.push(...r.drafts.map(p=>p.text));links+=r.drafts.filter(p=>p.tool).length;}
 assert.equal(links,2);
});
