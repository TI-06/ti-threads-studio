import {exportResearch} from './research-export.js';
import {researchStatus,setResearchEnabled,researchTick} from './research-auto.js';
import {collectResearch,listResearch} from './research-store.js';
import {syncKnowledge,knowledgeStatus} from './knowledge.js';
import {automationState,saveAutomationSettings,generateDaily,approveDay,syncEngagement,replyAction,automationTick,targetDay,ensureAutomation,activateExistingDaily} from './automation.js';
import {charCount,validateBody,normalizeTopic,validateImage,validateDestination,composePost,parseSchedule,csvEscape,cleanError,CATEGORIES} from './logic.js';
import {issueSession,verifySession,cookieValue,safeEqual,hashClient,sameOrigin,securityHeaders} from './security.js';
import {exchangeCode,saveConnection,readConnection,getAuth,refreshConnection,createContainer,publishContainer,pullInsights} from './threads.js';

const jsonHeaders={'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store',...securityHeaders};
const json=(data,status=200,extra={})=>new Response(JSON.stringify(data),{status,headers:{...jsonHeaders,...extra}});
const error=(message,status=400)=>json({error:message},status);
const POST_FIELDS='id,raw_text,body,topic,category,image_url,alt_text,destination_url,status,scheduled_at,created_at,updated_at,attempt_started_at,container_id,remote_id,published_at,last_error,attempts,views,likes,replies,reposts,quotes,shares,insights_at';

async function parseBody(req) {
  const raw=await req.text();
  if(raw.length>35000) throw new Error('データが大きすぎます。');
  try {return JSON.parse(raw||'{}');}
  catch {throw new Error('送信データが正しくありません。');}
}
function checkEnv(env) {
  const keys=['ADMIN_PASSWORD','SESSION_SECRET','TOKEN_ENCRYPTION_SECRET','THREADS_APP_ID','THREADS_APP_SECRET'];
  const missing=keys.filter(k=>!env[k]);
  if(missing.length) throw new Error('環境設定が不足しています: '+missing.join(', '));
  if(!env.DB) throw new Error('D1データベースが未接続です。');
}
function sessionCookie(token,req) {
  const secure=new URL(req.url).protocol==='https:'?'; Secure':'';
  return `ti_session=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=43200${secure}`;
}
async function isAuthenticated(req,env) {
  return verifySession(cookieValue(req),env.SESSION_SECRET);
}
async function authLogin(req,env) {
  const ip=req.headers.get('CF-Connecting-IP')||'local';
  const ipKey=await hashClient(ip,env.SESSION_SECRET);
  const attempt=await env.DB.prepare('SELECT attempts,expires_at FROM login_failures WHERE client_id=?').bind(ipKey).first();
  if(attempt?.attempts>=5 && attempt.expires_at>Date.now()) return error('ログイン試行が多すぎます。15分後にお試しください。',429);
  const body=await parseBody(req);
  if(!safeEqual(body.password,env.ADMIN_PASSWORD)) {
    const n=(attempt?.expires_at>Date.now()?attempt.attempts:0)+1;
    await env.DB.prepare(`INSERT INTO login_failures(client_id,attempts,expires_at) VALUES(?,?,?)
       ON CONFLICT(client_id) DO UPDATE SET attempts=excluded.attempts,expires_at=excluded.expires_at`)
      .bind(ipKey,n,Date.now()+15*60_000).run();
    return error('パスワードが違います。',401);
  }
  await env.DB.prepare('DELETE FROM login_failures WHERE client_id=?').bind(ipKey).run();
  const token=await issueSession(env.SESSION_SECRET);
  return json({ok:true},200, {'Set-Cookie':sessionCookie(token,req)});
}
function getOrigin(req){return new URL(req.url).origin;}
function redirectUri(req,env){return env.THREADS_REDIRECT_URI || getOrigin(req)+'/auth/callback';}
async function beginOAuth(req,env) {
  const state=crypto.randomUUID()+'.'+crypto.randomUUID();
  await env.DB.prepare('INSERT INTO oauth_states(state,created_at) VALUES(?,?)').bind(state,Date.now()).run();
  const url=new URL('https://threads.net/oauth/authorize');
  url.searchParams.set('client_id',env.THREADS_APP_ID);
  url.searchParams.set('redirect_uri',redirectUri(req,env));
  const mode=new URL(req.url).searchParams.get('mode');
  const base='threads_basic,threads_content_publish,threads_manage_insights';
  const extra=mode==='engagement'?',threads_read_replies,threads_manage_replies,threads_keyword_search,threads_manage_mentions':mode==='replies'?',threads_read_replies,threads_manage_replies':'';
  url.searchParams.set('scope',base+extra);
  url.searchParams.set('response_type','code');
  url.searchParams.set('state',state);
  return Response.redirect(url.toString(),302);
}
async function oauthCallback(req,env) {
  const uri=new URL(req.url);
  const state=uri.searchParams.get('state')||'';
  const code=uri.searchParams.get('code')||'';
  const row=await env.DB.prepare('SELECT created_at FROM oauth_states WHERE state=?').bind(state).first();
  if(!row || row.created_at<Date.now()-10*60_000 || !code) return error('認証が無効か期限切れです。設定画面からもう一度連携してください。',400);
  await env.DB.prepare('DELETE FROM oauth_states WHERE state=?').bind(state).run();
  try {
    const profile=await exchangeCode(code,env,redirectUri(req,env));
    if(!profile.userId || !profile.token) throw new Error('Threadsのアカウント情報を取得できませんでした。');
    await saveConnection(env,profile);
    return Response.redirect(getOrigin(req)+'/?connected=1',302);
  } catch(e) { return new Response(`Threads連携に失敗しました: ${cleanError(e)}\n\n管理画面からもう一度接続してください。`,{status:400,headers:{'Content-Type':'text/plain; charset=utf-8',...securityHeaders}}); }
}
async function getState(env) {
  const [connection,counts,metrics]=await Promise.all([
    readConnection(env),
    env.DB.prepare('SELECT status,COUNT(*) AS count FROM posts GROUP BY status').all(),
    env.DB.prepare("SELECT COUNT(*) total,COALESCE(SUM(views),0) views,COALESCE(SUM(likes),0) likes,COALESCE(SUM(replies),0) replies FROM posts WHERE status='published'").first()
  ]);
  const map={draft:0,scheduled:0,publishing:0,published:0,failed:0,needs_check:0};
  for(const row of counts.results||[]) if(row.status in map)map[row.status]=row.count;
  return {connected:!!connection,username:connection?.username||'',expires_at:connection?.expires_at||null,
    connection_error:connection?.last_error||'',counts:map,metrics,
    now:Date.now(),site_url:env.SITE_URL||'',configured:true};
}
async function newPost(env,input) {
  const now=Date.now(), id=crypto.randomUUID();
  const rawText=validateBody(input.text);
  const destination=validateDestination(input.destination_url||'');
  const body=composePost(rawText,destination,id);
  const topic=normalizeTopic(input.topic);
  const image=validateImage(input.image_url);
  const category=CATEGORIES.includes(input.category)?input.category:'その他';
  const alt=String(input.alt_text||'').slice(0,250);
  await env.DB.prepare(`INSERT INTO posts(id,body,raw_text,topic,category,image_url,alt_text,destination_url,status,created_at,updated_at)
    VALUES(?,?,?,?,?,?,?,?, 'draft',?,?)`)
    .bind(id,body,rawText,topic,category,image,alt,destination,now,now).run();
  return {id,status:'draft',body};
}
async function updatePost(env,id,input) {
  const old=await env.DB.prepare('SELECT * FROM posts WHERE id=?').bind(id).first();
  if(!old) throw new Error('投稿が見つかりません。');
  if(!['draft','scheduled','failed'].includes(old.status)) throw new Error('投稿中・投稿済み・要確認の投稿は編集できません。');
  const rawText=validateBody(input.text);
  const destination=validateDestination(input.destination_url||'');
  const body=composePost(rawText,destination,id);
  const topic=normalizeTopic(input.topic);
  const image=validateImage(input.image_url);
  const category=CATEGORIES.includes(input.category)?input.category:'その他';
  const alt=String(input.alt_text||'').slice(0,250);
  const r=await env.DB.prepare(`UPDATE posts SET raw_text=?,body=?,topic=?,category=?,image_url=?,alt_text=?,destination_url=?,status='draft',scheduled_at=NULL,container_id=NULL,last_error='',attempt_started_at=NULL,updated_at=? WHERE id=? AND status IN ('draft','scheduled','failed')`)
    .bind(rawText,body,topic,category,image,alt,destination,Date.now(),id).run();
  if(!r.meta.changes) throw new Error('別の処理で投稿状態が変わりました。再読込してください。');
  return {id,status:'draft',body};
}
async function schedulePost(env,id,time) {
  const scheduled=parseSchedule(time);
  const r=await env.DB.prepare("UPDATE posts SET status='scheduled',scheduled_at=?,updated_at=?,last_error='' WHERE id=? AND status IN ('draft','scheduled','failed')")
    .bind(scheduled,Date.now(),id).run();
  if(!r.meta.changes)throw new Error('予約できません。投稿状態を確認してください。');
  return {id,scheduled_at:scheduled};
}
async function unschedule(env,id) {
  const r=await env.DB.prepare("UPDATE posts SET status='draft',scheduled_at=NULL,updated_at=? WHERE id=? AND status='scheduled'").bind(Date.now(),id).run();
  if(!r.meta.changes)throw new Error('予約中の投稿だけ取り消せます。');
  return {ok:true};
}
async function processPost(env,id) {
  const auth=await getAuth(env); // 認証不足なら予約状態のまま残す
  const now=Date.now();
  const r=await env.DB.prepare("UPDATE posts SET status='publishing',attempt_started_at=?,updated_at=?,attempts=attempts+1,last_error='' WHERE id=? AND status='scheduled'")
    .bind(now,now,id).run();
  if(!r.meta.changes) return {skipped:true};
  const post=await env.DB.prepare(`SELECT ${POST_FIELDS} FROM posts WHERE id=?`).bind(id).first();
  let container;
  try {
    container=await createContainer(post,auth);
    if(!container.id) throw new Error('投稿準備IDを取得できませんでした。');
    await env.DB.prepare('UPDATE posts SET container_id=?,updated_at=? WHERE id=? AND status=\'publishing\'').bind(container.id,Date.now(),id).run();
  } catch(e) {
    await env.DB.prepare("UPDATE posts SET status='failed',last_error=?,updated_at=? WHERE id=? AND status='publishing'").bind(cleanError(e),Date.now(),id).run();
    return {ok:false,phase:'prepare',error:cleanError(e)};
  }
  try {
    const result=await publishContainer(container.id,auth);
    if(!result.id) throw new Error('Metaから投稿IDが返りませんでした。');
    const at=Date.now();
    await env.DB.prepare("UPDATE posts SET status='published',remote_id=?,published_at=?,updated_at=?,last_error='' WHERE id=? AND status='publishing'")
      .bind(result.id,at,at,id).run();
    return {ok:true,id:result.id};
  } catch(e) {
    // 公開時に通信が切れると実際には投稿済みの場合がある。絶対に自動再投稿しない。
    await env.DB.prepare("UPDATE posts SET status='needs_check',last_error=?,updated_at=? WHERE id=? AND status='publishing'")
      .bind('重複防止のため自動再投稿を停止: '+cleanError(e),Date.now(),id).run();
    return {ok:false,phase:'publish',error:cleanError(e),needs_check:true};
  }
}
async function reconcilePost(env,id,data) {
  const old=await env.DB.prepare('SELECT status FROM posts WHERE id=?').bind(id).first();
  if(old?.status!=='needs_check') throw new Error('要確認の投稿だけ照合できます。');
  if(data.result==='published') {
    const remote=String(data.remote_id||'').trim();
    if(!/^\d{5,30}$/.test(remote))throw new Error('Threadsの投稿IDを入力してください（数字）。');
    await env.DB.prepare("UPDATE posts SET status='published',remote_id=?,published_at=?,last_error='',updated_at=? WHERE id=? AND status='needs_check'")
      .bind(remote,Date.now(),Date.now(),id).run();
  } else if (data.result==='not_published' && data.confirm==='未投稿確認済み') {
    await env.DB.prepare("UPDATE posts SET status='failed',last_error='手動で未投稿を確認済み',updated_at=? WHERE id=? AND status='needs_check'").bind(Date.now(),id).run();
  } else throw new Error('Threads画面の確認結果を選択してください。');
  return {ok:true};
}
async function runDue(env) {
  const now=Date.now();
  await env.DB.prepare("UPDATE posts SET status='needs_check',last_error='処理が途中で停止しました。Threadsの投稿一覧を確認してください。',updated_at=? WHERE status='publishing' AND attempt_started_at<?")
    .bind(now,now-15*60_000).run();
  const post=await env.DB.prepare("SELECT id FROM posts WHERE status='scheduled' AND scheduled_at<=? ORDER BY scheduled_at ASC LIMIT 1").bind(now).first();
  if(post) return processPost(env,post.id);
  return {skipped:true};
}
async function runInsights(env,max=8) {
  const auth=await getAuth(env);
  await ensureAutomation(env);
  const data=await env.DB.prepare("SELECT id,remote_id FROM posts WHERE status='published' AND remote_id IS NOT NULL AND published_at>=? AND (insights_at IS NULL OR insights_at<?) ORDER BY COALESCE(insights_at,0) ASC LIMIT ?")
    .bind(Date.now()-14*86400_000,Date.now()-6*3600_000,max).all();
  let success=0,failed=0;
  for(const p of data.results||[]) {
    try {
      const m=await pullInsights(p.remote_id,auth);
      const observedAt=Date.now();
      await env.DB.batch([env.DB.prepare('UPDATE posts SET views=?,likes=?,replies=?,reposts=?,quotes=?,shares=?,insights_at=? WHERE id=?')
        .bind(m.views,m.likes,m.replies,m.reposts,m.quotes,m.shares,observedAt,p.id),
        env.DB.prepare('INSERT INTO studio_observations(post_id,observed_at,public_metrics) VALUES(?,?,?) ON CONFLICT(post_id) DO UPDATE SET observed_at=excluded.observed_at,public_metrics=excluded.public_metrics').bind(p.id,observedAt,JSON.stringify(m.observed))]);
      success++;
    } catch { failed++; }
  }
  return {success,failed};
}
async function exportPosts(env) {
  const result=await env.DB.prepare('SELECT * FROM posts ORDER BY created_at DESC LIMIT 3000').all();
  const fields=['id','category','topic','raw_text','body','status','scheduled_at','published_at','remote_id','views','likes','replies','reposts','quotes','shares','destination_url','last_error'];
  const row=x=>fields.map(k=>csvEscape(x[k])).join(',');
  const csv='\ufeff'+fields.join(',')+'\r\n'+(result.results||[]).map(row).join('\r\n');
  return new Response(csv,{headers:{'Content-Type':'text/csv; charset=utf-8','Content-Disposition':'attachment; filename="threads_posts.csv"','Cache-Control':'no-store',...securityHeaders}});
}
async function route(req,env) {
  const url=new URL(req.url),path=url.pathname;
  if (path==='/auth/callback' && req.method==='GET') return oauthCallback(req,env);
  if(path==='/api/session' && req.method==='GET')return json({authenticated:await isAuthenticated(req,env)});
  if(req.method!=='GET' && !sameOrigin(req))return error('正しい画面から操作してください。',403);
  if(path==='/api/login' && req.method==='POST')return authLogin(req,env);
  if(!await isAuthenticated(req,env))return error('ログインしてください。',401);
  if(path==='/api/logout' && req.method==='POST')return json({ok:true},200,{'Set-Cookie':'ti_session=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0; Secure'});
  if(path==='/auth/start' && req.method==='GET')return beginOAuth(req,env);
  if(path==='/api/research/settings' && req.method==='GET')return json(await researchStatus(env));
  if(path==='/api/research/settings' && req.method==='POST')return json(await setResearchEnabled(env,await parseBody(req)));
  if(path==='/api/research' && req.method==='GET')return json(await listResearch(env,Object.fromEntries(new URL(req.url).searchParams)));
  if(path==='/api/research/collect' && req.method==='POST')return json(await collectResearch(env,await parseBody(req)));
  if(path==='/api/state' && req.method==='GET')return json(await getState(env));
  if(path==='/api/oauth-config' && req.method==='GET') return json({redirect_uri:redirectUri(req,env),app_id_suffix:String(env.THREADS_APP_ID).slice(-4),app_id_length:String(env.THREADS_APP_ID).length});
  if(path==='/api/posts' && req.method==='GET') {
    const status=url.searchParams.get('status');
    const result=status&&['draft','scheduled','publishing','published','failed','needs_check'].includes(status)
      ?await env.DB.prepare(`SELECT ${POST_FIELDS} FROM posts WHERE status=? ORDER BY CASE WHEN scheduled_at IS NOT NULL THEN scheduled_at ELSE created_at END DESC LIMIT 300`).bind(status).all()
      :await env.DB.prepare(`SELECT ${POST_FIELDS} FROM posts ORDER BY created_at DESC LIMIT 300`).all();
    return json({posts:result.results||[]});
  }
  if(path==='/api/posts' && req.method==='POST')return json(await newPost(env,await parseBody(req)),201);
  if(path==='/api/posts/bulk' && req.method==='POST') {
    const data=await parseBody(req); const items=data.items;
    if(!Array.isArray(items)||items.length<1||items.length>30) throw new Error('一括登録は1回につき1〜30件です。');
    // 不正なテキストを途中まで登録しないよう事前チェック
    for(const item of items) {validateBody(item.text);normalizeTopic(item.topic);validateImage(item.image_url);validateDestination(item.destination_url);}
    const saved=[];
    for(const item of items)saved.push(await newPost(env,item));
    return json({count:saved.length,ids:saved.map(x=>x.id)},201);
  }
  if(path==='/api/automation' && req.method==='GET')return json({...await automationState(env),knowledge:await knowledgeStatus(env)});
  if(path==='/api/automation/knowledge-sync' && req.method==='POST')return json(await syncKnowledge(env));
  if(path==='/api/automation/settings' && req.method==='POST')return json(await saveAutomationSettings(env,await parseBody(req)));
  if(path==='/api/automation/generate' && req.method==='POST')return json(await generateDaily(env,targetDay(),true));
  if(path==='/api/automation/approve' && req.method==='POST')return json(await approveDay(env,(await parseBody(req)).day));
  if(path==='/api/automation/engagement' && req.method==='POST')return json(await syncEngagement(env,Date.now(),true));
  const replyMatch=path.match(/^\/api\/automation\/replies\/(\d{5,30})\/(save|send|skip)$/);
  if(replyMatch && req.method==='POST')return json(await replyAction(env,replyMatch[1],replyMatch[2],(await parseBody(req)).text));
  if(path==='/api/export' && req.method==='GET')return exportPosts(env);
  if(path==='/api/insights/refresh' && req.method==='POST')return json(await runInsights(env,15));
  if(path==='/api/token/refresh' && req.method==='POST')return json(await refreshConnection(env,true));
  if(path==='/api/connection/disconnect' && req.method==='POST') {
    const data=await parseBody(req); if(data.confirm!=='接続解除') throw new Error('確認文字が違います。');
    await env.DB.prepare("DELETE FROM connections WHERE id='main'").run(); return json({ok:true});
  }
  const match=path.match(/^\/api\/posts\/([0-9a-f-]{36})(?:\/(save|schedule|unschedule|publish|reconcile|delete))?$/);
  if(match && req.method==='POST') {
    const id=match[1], action=match[2];
    if(action==='save')return json(await updatePost(env,id,await parseBody(req)));
    if(action==='schedule')return json(await schedulePost(env,id,(await parseBody(req)).scheduled_at));
    if(action==='unschedule')return json(await unschedule(env,id));
    if(action==='reconcile')return json(await reconcilePost(env,id,await parseBody(req)));
    if(action==='publish') {
      // 接続がない場合、状態を動かさない（後日の意図しない自動公開を防ぐ）
      await getAuth(env);
      const r=await env.DB.prepare("UPDATE posts SET status='scheduled',scheduled_at=?,updated_at=? WHERE id=? AND status IN ('draft','scheduled','failed')")
        .bind(Date.now(),Date.now(),id).run();
      if(!r.meta.changes)throw new Error('この投稿は直接投稿できません。状態を確認してください。');
      return json(await processPost(env,id));
    }
    if(action==='delete') {
      const r=await env.DB.prepare("DELETE FROM posts WHERE id=? AND status IN ('draft','scheduled','failed')").bind(id).run();
      if(!r.meta.changes) throw new Error('公開済み、投稿処理中、要確認の投稿は削除できません。');
      return json({ok:true});
    }
  }
  return error('操作が見つかりません。',404);
}
export default {
  async fetch(req,env) {
    const path=new URL(req.url).pathname;
    if(!(path.startsWith('/api/')||path.startsWith('/auth/')))return env.ASSETS.fetch(req);
    try {
      checkEnv(env);
      if(path==='/api/research/export'){
        if(req.method!=='GET')return error('GETのみ対応',405);
        if(!env.RESEARCH_EXPORT_TOKEN || String(env.RESEARCH_EXPORT_TOKEN).length<32)return error('取得API未設定',503);
        if(!safeEqual(req.headers.get('Authorization')||'', 'Bearer '+env.RESEARCH_EXPORT_TOKEN))return error('認証が必要です',401);
        const u=new URL(req.url);
        return json(await exportResearch(env,Object.fromEntries(u.searchParams)));
      }
      return await route(req,env);
    }
    catch(e) {return error(cleanError(e),/環境設定|D1データベース/.test(cleanError(e))?503:400);}
  },
  async scheduled(controller,env,ctx) {
    try {
      if(!env.DB)return;
      const at=new Date(controller.scheduledTime||Date.now());
      try {await refreshConnection(env,false);}catch(e){console.warn('認証更新:',cleanError(e));}
      try {await activateExistingDaily(env,Date.now());}catch(e){console.warn('初回の予約設定:',cleanError(e));}
      try {await runDue(env);}catch(e){console.warn('予約投稿:',cleanError(e));}
      if(at.getUTCMinutes()===0){try{await runInsights(env,5);}catch(e){console.warn('反応取得:',cleanError(e));}}
      if((at.getUTCHours()+9)%24===23 && at.getUTCMinutes()>=20){try{await syncKnowledge(env,at.getTime());}catch{console.warn('ナレッジ同期に失敗');}}
      if(at.getUTCMinutes()===25){try{await researchTick(env,at.getTime());}catch(e){console.warn('リサーチ定期処理に失敗');}}
      // Keep periodic generation and reply sync independent of a failed Meta connection.
      if((at.getUTCHours()+9)%24===6 || at.getUTCMinutes()===10){
        try{await automationTick(env,at.getTime());}catch(e){console.warn('自動運用:',cleanError(e));}
      }
    } catch(e) {console.warn('定期処理でエラー（秘密情報なし）:',cleanError(e));}
  }
};
