import {ensureAutomation,jstDay,slotAt,median,normalizePattern,timeExperiments,lengthBand,validReaction} from './automation.js';

const DAY=86400000;
const ROOT='knowledge/01-blog-sns-growth/threads-viral/operations';
const REPO='https://api.github.com/repos/TI-06/ti-docs/contents/';
const FIELDS=['likes','replies','reposts','quotes'];
const labels={likes:'いいね',replies:'返信',reposts:'再投稿',quotes:'引用'};

export function operationReport(rows,plans,now=Date.now()){
 const day=jstDay(now),start=slotAt(day,'00:00'),pattern=new Map();
 for(const plan of plans){try{for(const item of JSON.parse(plan.ids))pattern.set(item.id,normalizePattern(item.pattern));}catch{}}
 const published=rows.filter(p=>p.published_at>=now-14*DAY&&p.published_at<=now);
 const eligible=published.filter(p=>p.published_at<=now-DAY);
 const all=eligible.flatMap(p=>{
   if(!p.observed_at||p.observed_at<p.published_at+DAY||p.observed_at>now||p.observed_at<now-DAY)return [];
   let metrics;try{metrics=JSON.parse(p.public_metrics);}catch{return [];}
   if(!metrics||!FIELDS.every(k=>Number.isSafeInteger(metrics[k])&&metrics[k]>=0))return [];
   return [{pattern:pattern.get(p.id)||'未分類',metrics}];
 });
 const grouped=new Map();
 for(const p of all){const a=grouped.get(p.pattern)||[];a.push(p.metrics);grouped.set(p.pattern,a);}
 const groups=[...grouped].map(([pattern,items])=>({pattern,n:items.length,median:median(items.map(m=>FIELDS.reduce((s,k)=>s+m[k],0))),...Object.fromEntries(FIELDS.map(k=>[k,items.reduce((s,m)=>s+m[k],0)]))})).sort((a,b)=>b.n-a.n||a.pattern.localeCompare(b.pattern,'ja'));
 // Explicit allowlist: never serialize D1 posts, private insights, people, or credentials.
 return {day,at:new Date(now+9*3600000).toISOString().slice(0,16).replace('T',' ')+' JST',today:published.filter(p=>p.published_at>=start).length,published:published.length,eligible:eligible.length,n:all.length,totals:Object.fromEntries(FIELDS.map(k=>[k,all.length?all.reduce((s,p)=>s+p.metrics[k],0):null])),groups,times:timeExperiments(published,now),lengths:Object.entries(published.reduce((a,p)=>{const score=validReaction(p,now);if(score!==null){const band=lengthBand(p.raw_text);(a[band]??=[]).push(score);}return a;},{})).map(([band,values])=>({band,n:values.length,median:median(values)}))};
}
export function renderOperation(r){
 const fmt=x=>x==null?'未取得':String(x);
 const lines=['# Threads自アカウント運用結果 '+r.day,'','観測時刻：'+r.at+'。管理アプリのD1・Meta公式Insightsから取得した集計。研究用の外部投稿とは別。','',
 '| 指標 | 実測 |','|---|---:|','| 本日のアプリ経由公開件数 | '+r.today+' |','| 直近14日間のアプリ経由公開件数 | '+r.published+' |','| 公開24時間経過の投稿 | '+r.eligible+' |','| 比較可能な投稿（直近24時間以内に全4指標取得） | '+r.n+' |',...FIELDS.map(k=>'| '+labels[k]+'の合計 | '+fmt(r.totals[k])+' |'),'','## 作成時の型別（累積反応）','',
 '| 型 | 件数 | いいね | 返信 | 再投稿 | 引用 | 1投稿あたり4指標合計の中央値 | 検証 |','|---|---:|---:|---:|---:|---:|---:|---|',...r.groups.map(g=>'| '+g.pattern+' | '+g.n+' | '+g.likes+' | '+g.replies+' | '+g.reposts+' | '+g.quotes+' | '+g.median+' | '+(g.n<3?'サンプル不足':'比較候補（仮説）')+' |'),'',
 '## 予約時間帯の実測（予定から15分以内に公開・候補時刻のみ）','', '| 予約時刻（JST） | 件数 | 公開反応合計の中央値 |','|---|---:|---:|',...r.times.map(x=>'| '+x.slot+' | '+x.n+' | '+x.median+' |'),'','## 文章量の実測（改行を除く）','','| 文字数 | 件数 | 公開反応合計の中央値 |','|---|---:|---:|',...r.lengths.map(x=>'| '+x.band+' | '+x.n+' | '+x.median+' |'),'','時間・文字数別は各3件未満を判断材料にしない。比較対象が少ない場合は候補を均等に試す。','',
 r.n?'経過日数、テーマ、投稿時間、配信状況が異なるため因果・集客効果を断定しない。型は作成時の申告であり、編集後の本文を検証した分類ではない。':'比較可能な実測がまだない。未取得をゼロとして扱わない。','',
 '集計対象は管理アプリの公開済み投稿のみ。各日レポートはローリング14日間のスナップショットで、日をまたいで合計しない。公開反応として扱う種類の集計のみ保存し、非公開の表示回数・シェア数・クリック・相談・個人情報・本文・ID・認証情報は出力しない。',''];
 return lines.join('\n');
}
async function writeFile(token,path,body,day,request){
 const url=REPO+path.split('/').map(encodeURIComponent).join('/');
 const headers={Authorization:'Bearer '+token,Accept:'application/vnd.github+json','Content-Type':'application/json','User-Agent':'TI-Threads-Studio','X-GitHub-Api-Version':'2022-11-28'};
 const old=await request(url+'?ref=main',{headers,redirect:'error'});
 let sha;
 if(old.ok){sha=(await old.json()).sha;if(typeof sha!=='string')throw new Error('GitHubファイルの確認に失敗しました。');}
 else if(old.status!==404)throw new Error('GitHub読み込み HTTP '+old.status);
 const content=btoa(Array.from(new TextEncoder().encode(body),b=>String.fromCharCode(b)).join(''));
 const res=await request(url,{method:'PUT',headers,redirect:'error',body:JSON.stringify({message:'Threads運用集計 '+day,content,branch:'main',...(sha?{sha}:{})})});
 if(!res.ok)throw new Error('GitHub保存 HTTP '+res.status);
}
export async function knowledgeStatus(env){
 await ensureAutomation(env);const row=await env.DB.prepare("SELECT value FROM studio_settings WHERE key='knowledge-sync'").first();
 return {configured:!!env.KNOWLEDGE_GITHUB_TOKEN,...(row?JSON.parse(row.value):{})};
}
async function saveStatus(env,value){await env.DB.prepare("INSERT INTO studio_settings(key,value) VALUES('knowledge-sync',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").bind(JSON.stringify(value)).run();}
export async function syncKnowledge(env,now=Date.now(),request=fetch){
 await ensureAutomation(env);
 const day=jstDay(now);
 if(!env.KNOWLEDGE_GITHUB_TOKEN)return {skipped:true,message:'KNOWLEDGE_GITHUB_TOKEN 未設定'};
 const state=await knowledgeStatus(env);
 const final=now>=slotAt(day,'23:20');
 if(state.successDay===day&&(state.final||!final))return {skipped:true,message:'本日のナレッジは保存済みです。'};
 // Serialize Cron/manual retries. Locks expire if an isolate terminates.
 const key='knowledge:'+day;
 const lock=await env.DB.prepare('INSERT INTO studio_tasks(key,started) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET started=excluded.started WHERE studio_tasks.started<?').bind(key,now,now-10*60000).run();
 if(!lock.meta.changes)return {skipped:true,message:'同期中、または再試行待ちです。'};
 try{
   const [p,d]=await Promise.all([env.DB.prepare("SELECT p.id,p.published_at,p.scheduled_at,p.raw_text,o.observed_at,o.public_metrics FROM posts p LEFT JOIN studio_observations o ON o.post_id=p.id WHERE p.status='published' AND p.published_at>=? AND p.published_at<=?").bind(now-14*DAY,now).all(),env.DB.prepare("SELECT ids FROM studio_daily WHERE day>=? AND state='done'").bind(jstDay(now-16*DAY)).all()]);
   const report=operationReport(p.results||[],d.results||[],now),body=renderOperation(report);
   await writeFile(env.KNOWLEDGE_GITHUB_TOKEN,ROOT+'/daily/'+day.slice(0,7)+'/'+day+'.md',body,day,request);
   await writeFile(env.KNOWLEDGE_GITHUB_TOKEN,ROOT+'/latest.md',body,day,request);
   await saveStatus(env,{successDay:day,final,at:now,count:report.n,error:''});
   return {ok:true,count:report.n,day};
 }catch(e){
   // Avoid surfacing arbitrary response bodies, network URLs or credentials.
   const error=/^GitHub(?:読み込み|保存) HTTP [0-9]{3}$/.test(e?.message)?e.message:'ナレッジ連携に失敗しました。';
   await saveStatus(env,{successDay:state.successDay||null,final:state.final||false,at:now,error});
   return {ok:false,error};
 }finally{await env.DB.prepare('DELETE FROM studio_tasks WHERE key=? AND started=?').bind(key,now).run();}
}
