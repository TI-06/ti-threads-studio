import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import worker from '../src/index.js';

const origin='https://ti-threads-studio.example.workers.dev';
function setup(){
  const sqlite=new DatabaseSync(':memory:');
  sqlite.exec(readFileSync(new URL('../migrations/0001_init.sql',import.meta.url),'utf8'));
  const DB={prepare(sql){let binds=[];return {bind(...args){binds=args;return this;},async first(){return sqlite.prepare(sql).get(...binds)||null;},async all(){return {results:sqlite.prepare(sql).all(...binds)};},async run(){return {meta:{changes:sqlite.prepare(sql).run(...binds).changes}};}};}};
  DB.batch=async statements=>{sqlite.exec('BEGIN');try{const results=[];for(const st of statements)results.push(await st.run());sqlite.exec('COMMIT');return results;}catch(e){sqlite.exec('ROLLBACK');throw e;}};
  const env={DB,ADMIN_PASSWORD:'test-password-4321',SESSION_SECRET:'test-session-secret-not-for-real-use',TOKEN_ENCRYPTION_SECRET:'test-encryption-secret-not-for-real-use',THREADS_APP_ID:'test-app-id',THREADS_APP_SECRET:'test-app-secret',SITE_URL:'https://ti-automation-studio.utiltoools.workers.dev/',ASSETS:{fetch:async()=>new Response('static')}};
  return {env,sqlite};
}
function request(path,method='GET',data,session=''){
  return new Request(origin+path,{method,headers:{...(session?{Cookie:`ti_session=${session}`}:{}) ,...(method!=='GET'?{'Origin':origin,'Content-Type':'application/json'}:{})},body:data?JSON.stringify(data):undefined});
}
async function run(env,path,method='GET',data,session=''){const res=await worker.fetch(request(path,method,data,session),env);const result=await res.json().catch(()=>null);return {res,data:result};}
async function login(env){const {res,data}=await run(env,'/api/login','POST',{password:env.ADMIN_PASSWORD});assert.equal(res.status,200,JSON.stringify(data));const token=res.headers.get('Set-Cookie').match(/ti_session=([^;]+)/)[1];return token;}
function installMetaMock({failPublish=false}={}){
  const prev=globalThis.fetch;
  const history=[];
  globalThis.fetch=async (url,opts={})=>{
    const path=new URL(url).pathname;
    history.push({url:String(url),path,opts});
    if(path==='/oauth/access_token')return Response.json({access_token:'short-access-token',user_id:'123456789012'});
    if(path==='/access_token')return Response.json({access_token:'long-lived-secret-token',expires_in:5184000});
    if(path==='/v1.0/me')return Response.json({id:'123456789012',username:'my_threads'});
    if(path.endsWith('/threads'))return Response.json({id:'333333333333'});
    if(path.endsWith('/threads_publish')) {if(failPublish)return new Response(JSON.stringify({error:{message:'Temporary failure'}}),{status:500,headers:{'Content-Type':'application/json'}});return Response.json({id:'444444444444'});}
    if(path.endsWith('/insights'))return Response.json({data:[{name:'views',values:[{value:240}]},{name:'likes',values:[{value:12}]},{name:'replies',values:[{value:2}]}]});
    if(path==='/refresh_access_token')return Response.json({access_token:'refreshed-secret-token',expires_in:5184000});
    throw new Error('Unexpected mock path: '+path);
  };
  return {history,restore:()=>{globalThis.fetch=prev;}};
}
async function connect(env,session){
  const res=await worker.fetch(request('/auth/start','GET',undefined,session),env);
  assert.equal(res.status,302);
  const url=new URL(res.headers.get('Location'));
  assert.equal(url.hostname,'threads.net');
  const state=url.searchParams.get('state');
  const callback=await worker.fetch(request('/auth/callback?state='+encodeURIComponent(state)+'&code=test-code','GET'),env);
  assert.equal(callback.status,302);
}

test('未ログインアクセス拒否、ログイン、CSRF検証',async()=>{
  const {env}=setup();
  assert.equal((await run(env,'/api/state')).res.status,401);
  const wrong=await run(env,'/api/login','POST',{password:'wrong'});assert.equal(wrong.res.status,401);
  const session=await login(env);
  assert.equal((await run(env,'/api/state','GET',undefined,session)).res.status,200);
  const attack=new Request(origin+'/api/posts',{method:'POST',headers:{Origin:'https://attacker.example',Cookie:`ti_session=${session}`},body:'{}'});
  assert.equal((await worker.fetch(attack,env)).status,403);
});

test('OAuth接続、暗号化、下書き、予約、公開、分析',async()=>{
  const {env,sqlite}=setup();
  const mock=installMetaMock();
  try{
    const session=await login(env);await connect(env,session);
    const secrets=sqlite.prepare("SELECT token_cipher FROM connections WHERE id='main'").get();
    assert.ok(!secrets.token_cipher.includes('long-lived-secret-token'));
    const created=await run(env,'/api/posts','POST',{text:'月末のExcel転記作業、もっと楽にできませんか？',category:'業務あるある',topic:'Excel',destination_url:'https://example.jp/article'},session);
    assert.equal(created.res.status,201,JSON.stringify(created.data));
    const id=created.data.id;
    assert.ok(created.data.body.includes('utm_source=threads'));
    const sched=await run(env,`/api/posts/${id}/schedule`,'POST',{scheduled_at:new Date(Date.now()+3600_000).toISOString()},session);
    assert.equal(sched.res.status,200,JSON.stringify(sched.data));
    const published=await run(env,`/api/posts/${id}/publish`,'POST',{},session);
    assert.equal(published.data.ok,true,JSON.stringify(published.data));
    const second=await run(env,`/api/posts/${id}/publish`,'POST',{},session);
    assert.equal(second.res.status,400);
    assert.equal(mock.history.filter(x=>x.path.endsWith('/threads_publish')).length,1);
    const refresh=await run(env,'/api/insights/refresh','POST',{},session);
    assert.equal(refresh.data.success,1);
    assert.deepEqual(JSON.parse(sqlite.prepare("SELECT public_metrics FROM studio_observations WHERE post_id=?").get(id).public_metrics),{likes:12,replies:2});
    const state=await run(env,'/api/state','GET',undefined,session);
    assert.equal(state.data.counts.published,1);
    const got=sqlite.prepare('SELECT views,replies,status FROM posts WHERE id=?').get(id);
    assert.equal(got.views,240);assert.equal(got.replies,2);assert.equal(got.status,'published');
    const csv=await worker.fetch(request('/api/export','GET',undefined,session),env);
    assert.equal(csv.status,200);assert.match(await csv.text(),/utm_source=threads/);
  } finally{mock.restore();}
});

test('投稿公開でエラーが起きても自動二重投稿しない',async()=>{
  const {env,sqlite}=setup();const mock=installMetaMock({failPublish:true});
  try{
    const session=await login(env);await connect(env,session);
    const created=await run(env,'/api/posts','POST',{text:'テスト投稿の内容です。',category:'便利技'},session);
    const r=await run(env,`/api/posts/${created.data.id}/publish`,'POST',{},session);
    assert.equal(r.data.needs_check,true);
    assert.equal(sqlite.prepare('SELECT status FROM posts WHERE id=?').get(created.data.id).status,'needs_check');
    assert.equal((await run(env,`/api/posts/${created.data.id}/publish`,'POST',{},session)).res.status,400);
    assert.equal(mock.history.filter(x=>x.path.endsWith('/threads_publish')).length,1);
    const manual=await run(env,`/api/posts/${created.data.id}/reconcile`,'POST',{result:'not_published',confirm:'未投稿確認済み'},session);
    assert.equal(manual.res.status,200);
    assert.equal(sqlite.prepare('SELECT status FROM posts WHERE id=?').get(created.data.id).status,'failed');
  } finally{mock.restore();}
});

test('Cronは予約時刻の投稿だけ処理し、重複実行しない',async()=>{
  const {env,sqlite}=setup();const mock=installMetaMock();
  try {
    const session=await login(env);await connect(env,session);
    const one=await run(env,'/api/posts','POST',{text:'一件目の予約投稿'},session);
    const two=await run(env,'/api/posts','POST',{text:'二件目の予約投稿'},session);
    await run(env,`/api/posts/${one.data.id}/schedule`,'POST',{scheduled_at:new Date(Date.now()+3600_000).toISOString()},session);
    await run(env,`/api/posts/${two.data.id}/schedule`,'POST',{scheduled_at:new Date(Date.now()+3600_000).toISOString()},session);
    sqlite.prepare("UPDATE posts SET scheduled_at=? WHERE status='scheduled'").run(Date.now()-1000);
    await worker.scheduled({scheduledTime:Date.now()},env,{});
    assert.equal(sqlite.prepare("SELECT count(*) n FROM posts WHERE status='published'").get().n,1);
    await worker.scheduled({scheduledTime:Date.now()},env,{});
    assert.equal(sqlite.prepare("SELECT count(*) n FROM posts WHERE status='published'").get().n,2);
    assert.equal(mock.history.filter(x=>x.path.endsWith('/threads_publish')).length,2);
  } finally {mock.restore();}
});

test('アカウント未連携の即時投稿は状態を変更しない',async()=>{
  const {env,sqlite}=setup();
  const session=await login(env);
  const created=await run(env,'/api/posts','POST',{text:'Meta未接続時の安全確認'},session);
  assert.equal(created.res.status,201);
  const result=await run(env,`/api/posts/${created.data.id}/publish`,'POST',{},session);
  assert.equal(result.res.status,400);
  assert.match(result.data.error,/未接続/);
  const persisted=sqlite.prepare('SELECT status,scheduled_at FROM posts WHERE id=?').get(created.data.id);
  assert.equal(persisted.status,'draft');
  assert.equal(persisted.scheduled_at,null);
});


test('OAuth診断はログイン後のみ表示し、認証開始とトークン交換で固定URLを使用',async()=>{
  const {env}=setup();
  env.THREADS_REDIRECT_URI='https://ti-threads-studio.utiltoools.workers.dev/auth/callback';
  assert.equal((await run(env,'/api/oauth-config')).res.status,401);
  const session=await login(env);
  const config=await run(env,'/api/oauth-config','GET',undefined,session);
  assert.equal(config.res.status,200);
  assert.equal(config.data.redirect_uri,env.THREADS_REDIRECT_URI);
  assert.equal(config.data.app_id_suffix,'p-id');
  assert.equal(config.data.app_id_length,env.THREADS_APP_ID.length);
  assert.equal('app_secret' in config.data,false);
  const oauth=await worker.fetch(request('/auth/start','GET',undefined,session),env);
  assert.equal(oauth.status,302);
  const url=new URL(oauth.headers.get('Location'));
  assert.equal(url.searchParams.get('redirect_uri'),env.THREADS_REDIRECT_URI);
  assert.equal(url.searchParams.get('client_id'),env.THREADS_APP_ID);
  const mock=installMetaMock();
  try {
    const callback=await worker.fetch(request('/auth/callback?state='+encodeURIComponent(url.searchParams.get('state'))+'&code=test-code','GET'),env);
    assert.equal(callback.status,302);
    const exchange=mock.history.find(x=>x.path==='/oauth/access_token');
    assert.ok(exchange);
    assert.equal(new URLSearchParams(exchange.opts.body).get('redirect_uri'),env.THREADS_REDIRECT_URI);
  } finally {mock.restore();}
});


test('Threads長期トークン交換は短期トークンをaccess_tokenとして渡す',async()=>{
  const {env}=setup();
  const mock=installMetaMock();
  try {
    const session=await login(env);
    await connect(env,session);
    const exchange=mock.history.find(x=>x.path==='/access_token');
    assert.ok(exchange);
    const uri=new URL(exchange.url);
    assert.equal(uri.searchParams.get('grant_type'),'th_exchange_token');
    assert.equal(uri.searchParams.get('access_token'),'short-access-token');
    assert.equal(uri.searchParams.get('client_secret'),env.THREADS_APP_SECRET);
    assert.equal(exchange.opts.headers.Authorization,undefined);
  } finally {mock.restore();}
});

test('Metaのエラーには短期・長期の処理段階を付与する',async()=>{
  const {env}=setup();
  const session=await login(env);
  const prev=globalThis.fetch;
  try {
    globalThis.fetch=async (url,opts={})=>{
      if(new URL(url).pathname==='/oauth/access_token')return Response.json({error:{message:'Session key invalid.'}},{status:400});
      throw new Error('Unexpected stage: '+url);
    };
    const oauth=await worker.fetch(request('/auth/start','GET',undefined,session),env);
    const state=new URL(oauth.headers.get('Location')).searchParams.get('state');
    const callback=await worker.fetch(request('/auth/callback?state='+encodeURIComponent(state)+'&code=one-time-code','GET'),env);
    assert.equal(callback.status,400);
    assert.match(await callback.text(),/認証コードから短期トークンを取得/);
  } finally {globalThis.fetch=prev;}
});

test('長期トークン交換失敗時も段階とMetaエラーだけを返す',async()=>{
  const {env}=setup();
  const session=await login(env);
  const prev=globalThis.fetch;
  try {
    globalThis.fetch=async (url)=>{
      const path=new URL(url).pathname;
      if(path==='/oauth/access_token')return Response.json({access_token:'secret-short-token',user_id:'123456'});
      if(path==='/access_token')return Response.json({error:{message:'Session key invalid.',code:452,error_subcode:4279019}},{status:400});
      throw new Error('Unexpected stage: '+path);
    };
    const oauth=await worker.fetch(request('/auth/start','GET',undefined,session),env);
    const state=new URL(oauth.headers.get('Location')).searchParams.get('state');
    const callback=await worker.fetch(request('/auth/callback?state='+encodeURIComponent(state)+'&code=test-code','GET'),env);
    assert.equal(callback.status,400);
    const body=await callback.text();
    assert.match(body,/短期トークンから長期トークンに交換/);
    assert.match(body,/Session key invalid/);
    assert.doesNotMatch(body,/secret-short-token/);
    assert.doesNotMatch(body,/test-code/);
  } finally {globalThis.fetch=prev;}
});
