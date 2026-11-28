import {decryptToken,encryptToken} from './security.js';
import {metricsFromInsights,cleanError} from './logic.js';
export const API_BASE='https://graph.threads.net/v1.0';
const AUTH_BASE='https://graph.threads.net';
async function call(url,method='GET',accessToken='',data=null) {
  const headers = {'Accept':'application/json'};
  if (accessToken) headers.Authorization=`Bearer ${accessToken}`;
  let body;
  if(data) { headers['Content-Type']='application/x-www-form-urlencoded'; body=new URLSearchParams(data).toString(); }
  let res;
  try {res=await fetch(url,{method,headers,body});}
  catch {throw new Error('Meta APIへ接続できませんでした。通信状況を確認してください。');}
  const text=await res.text();
  let json;
  try { json=JSON.parse(text); }catch {json={};}
  if (!res.ok || json.error) {
    const msg=json.error?.message || `Meta API HTTP ${res.status}`;
    throw new Error(`Meta API: ${String(msg).slice(0,170)} (HTTP ${res.status})`);
  }
  return json;
}
export async function metaApi(path,params={},token='',method='GET') {
  const url = new URL(API_BASE+path);
  if(method==='GET') for(const [k,v] of Object.entries(params)) url.searchParams.set(k,String(v));
  return call(url.toString(),method,token,method==='POST'?params:null);
}
// OAuthが失敗した処理段階だけを返す。認証コードやトークンはエラーへ含めない。
async function oauthStage(label,operation) {
  try { return await operation(); }
  catch(e) { throw new Error(`${label}: ${cleanError(e)}`); }
}
export async function exchangeCode(code,env,redirectUri) {
  const short=await oauthStage('認証コードから短期トークンを取得',()=>call(AUTH_BASE+'/oauth/access_token','POST','',{
    client_id:env.THREADS_APP_ID,client_secret:env.THREADS_APP_SECRET,code,
    grant_type:'authorization_code',redirect_uri:redirectUri
  }));
  if (!short.access_token) throw new Error('短期トークンを取得できませんでした。');
  const url=new URL(AUTH_BASE+'/access_token');
  url.searchParams.set('grant_type','th_exchange_token');
  url.searchParams.set('client_secret',env.THREADS_APP_SECRET);
  // Threads公式仕様に従い、短期トークンをaccess_tokenとして渡す。
  url.searchParams.set('access_token',short.access_token);
  const long=await oauthStage('短期トークンから長期トークンに交換',()=>call(url.toString()));
  if (!long.access_token) throw new Error('長期トークンを取得できませんでした。');
  const profile=await oauthStage('Threadsアカウント情報を取得',()=>metaApi('/me',{fields:'id,username'},long.access_token));
  return {token:long.access_token,userId:String(profile.id||short.user_id),username:String(profile.username||''),expiresIn:Number(long.expires_in||5184000)};
}
export async function saveConnection(env,profile) {
  const now=Date.now();
  const encrypted=await encryptToken(profile.token,env.TOKEN_ENCRYPTION_SECRET);
  await env.DB.prepare(`INSERT INTO connections(id,user_id,username,token_iv,token_cipher,expires_at,token_refreshed_at,last_error)
  VALUES('main',?,?,?,?,?,?, '') ON CONFLICT(id) DO UPDATE SET user_id=excluded.user_id,username=excluded.username,token_iv=excluded.token_iv,
  token_cipher=excluded.token_cipher,expires_at=excluded.expires_at,token_refreshed_at=excluded.token_refreshed_at,last_error=''`)
  .bind(profile.userId,profile.username,encrypted.iv,encrypted.cipher,now+profile.expiresIn*1000,now).run();
}
export async function readConnection(env) {
  return env.DB.prepare("SELECT * FROM connections WHERE id='main'").first();
}
export async function getAuth(env) {
  const row=await readConnection(env);
  if (!row) throw new Error('Threadsアカウントが未接続です。設定から接続してください。');
  if (row.expires_at < Date.now()+60_000) throw new Error('Threadsの認証期限が切れています。再接続してください。');
  return {accessToken:await decryptToken(row.token_iv,row.token_cipher,env.TOKEN_ENCRYPTION_SECRET),userId:row.user_id};
}
export async function refreshConnection(env,force=false) {
  const row=await readConnection(env); if(!row) return {skipped:true,why:'not_connected'};
  const now=Date.now();
  if (!force && (row.expires_at>now+20*86400_000 || row.token_refreshed_at>now-86400_000)) return {skipped:true};
  if (row.expires_at<now) return {skipped:true,why:'expired'};
  try {
    const token=await decryptToken(row.token_iv,row.token_cipher,env.TOKEN_ENCRYPTION_SECRET);
    const url=new URL(AUTH_BASE+'/refresh_access_token');
    url.searchParams.set('grant_type','th_refresh_token');
    url.searchParams.set('access_token',token);
    const data=await call(url.toString());
    if(!data.access_token) throw new Error('更新されたトークンが返されませんでした。');
    const encrypted=await encryptToken(data.access_token,env.TOKEN_ENCRYPTION_SECRET);
    await env.DB.prepare("UPDATE connections SET token_iv=?,token_cipher=?,expires_at=?,token_refreshed_at=?,last_error='' WHERE id='main'")
      .bind(encrypted.iv,encrypted.cipher,now+Number(data.expires_in||5184000)*1000,now).run();
    return {ok:true};
  } catch(e) {
    await env.DB.prepare("UPDATE connections SET last_error=? WHERE id='main'").bind(cleanError(e)).run();
    return {ok:false,error:cleanError(e)};
  }
}
export async function createContainer(post,auth) {
  const data={media_type:post.image_url?'IMAGE':'TEXT',text:post.body};
  if(post.topic) data.topic_tag=post.topic;
  if(post.image_url){data.image_url=post.image_url; if(post.alt_text) data.alt_text=post.alt_text;}
  return metaApi(`/${encodeURIComponent(auth.userId)}/threads`,data,auth.accessToken,'POST');
}
// The create response contains a container ID, not proof that Meta has finished processing.
export async function getContainerStatus(containerId,auth){
  const result=await metaApi('/'+encodeURIComponent(containerId),{fields:'status,error_message'},auth.accessToken);
  return {status:String(result.status||''),error:String(result.error_message||'').slice(0,120)};
}
const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
export async function waitContainerReady(containerId,auth,sleep=delay){
  // Meta recommends ~30 seconds before trying to publish, and at most five status checks, once per minute.
  await sleep(30_000);
  let last='準備状況を取得できませんでした。';
  for(let i=0;i<5;i++){
    if(i)await sleep(60_000);
    let state;
    try{state=await getContainerStatus(containerId,auth);}
    catch(e){
      last=cleanError(e);
      // A newly created container may temporarily be unavailable. Retry only reads, never a publish request.
      if(/requested resource does not exist|HTTP (429|5[0-9][0-9])|接続できません/i.test(last))continue;
      throw new Error('公開前の準備状況確認: '+last);
    }
    if(state.status==='FINISHED'||state.status==='PUBLISHED')return state.status;
    if(state.status==='ERROR'||state.status==='EXPIRED')throw new Error('公開前の準備に失敗: '+state.status+(state.error?' '+cleanError(state.error):''));
    if(state.status!=='IN_PROGRESS')throw new Error('Metaから不明な準備状態が返りました。公開は中止しました。');
    last='Metaで投稿の準備中です。';
  }
  throw new Error('公開前の準備完了を確認できませんでした: '+last);
}
export async function publishContainer(containerId,auth) {
  return metaApi(`/${encodeURIComponent(auth.userId)}/threads_publish`,{creation_id:containerId},auth.accessToken,'POST');
}
export async function pullInsights(postId,auth) {
  const data=await metaApi(`/${encodeURIComponent(postId)}/insights`,{metric:'views,likes,replies,reposts,quotes,shares'},auth.accessToken);
  const m=metricsFromInsights(data);
  const observed={};
  for(const entry of data?.data||[]){
    if(!['likes','replies','reposts','quotes'].includes(entry.name))continue;
    const v=entry.total_value?.value??entry.values?.[0]?.value;
    if(typeof v==='number'&&Number.isSafeInteger(v)&&v>=0)observed[entry.name]=v;
  }
  return {...m,observed};
}
