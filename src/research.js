import {getAuth,metaApi} from './threads.js';

// Search results are candidates, not verified view counts.
export async function searchResearch(env,input={}) {
  const q=String(input.q||'').trim();
  if(!q || q.length>100) throw new Error('検索語を1〜100文字で指定してください。');
  const search_type=input.search_type==='RECENT'?'RECENT':'TOP';
  const limit=Math.min(50,Math.max(1,Number(input.limit)||25));
  const auth=await getAuth(env);
  const params={q,search_type,limit,fields:'id,text,permalink,timestamp,media_type'};
  if(input.after) params.after=String(input.after).slice(0,2048);
  const result=await metaApi('/keyword_search',params,auth.accessToken);
  if(!Array.isArray(result.data))throw new Error('Threads検索APIの応答に投稿一覧がありません。');
  const observed_at=new Date().toISOString();
  const seen=new Set();
  const posts=(Array.isArray(result.data)?result.data:[]).filter(p=>{
    if(!p.id||!p.permalink||typeof p.text!=='string'||seen.has(String(p.id)))return false;
    seen.add(String(p.id));return true;
  }).map(p=>({id:String(p.id),url:p.permalink,published_at:p.timestamp||null,observed_at,keyword:q,search_type,views:null,likes:null,replies:null,features:describeText(p.text),text:p.text}));
  return {posts,raw_count:result.data.length,excluded_count:result.data.length-posts.length,after:result.paging?.cursors?.after||null,has_next:Boolean(result.paging?.next)};
}
export function describeText(text) {
  const lines=String(text).split(/\r?\n/);
  const nonempty=lines.filter(x=>x.trim());
  return {characters:[...text].length,lines:lines.length,paragraphs:text.trim()?text.trim().split(/\n\s*\n/).length:0,question:/[?？]/.test(text),opening_length:[...(nonempty[0]||'')].length,closing_question:/[?？]\s*$/.test(nonempty.at(-1)||''),contains_url:/https?:\/\//i.test(text)};
}
