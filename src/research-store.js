import {searchResearch} from './research.js';

export async function ensureResearch(env){
 await env.DB.prepare('CREATE TABLE IF NOT EXISTS research_posts (id TEXT PRIMARY KEY, url TEXT NOT NULL, published_at TEXT, observed_at TEXT NOT NULL, keyword TEXT NOT NULL, search_type TEXT NOT NULL, features TEXT NOT NULL)').run();
}
export async function collectResearch(env,input){
 await ensureResearch(env);
 const result=await searchResearch(env,input);
 let added=0;
 for(const p of result.posts){
  const r=await env.DB.prepare('INSERT OR IGNORE INTO research_posts(id,url,published_at,observed_at,keyword,search_type,features) VALUES(?,?,?,?,?,?,?)').bind(p.id,p.url,p.published_at,p.observed_at,p.keyword,p.search_type,JSON.stringify(p.features)).run();
  added+=Number(r.meta?.changes||0);
 }
 return {raw_count:result.raw_count,excluded_count:result.excluded_count,received:result.posts.length,added,after:result.after,has_next:result.has_next};
}
export async function listResearch(env,input={}){
 await ensureResearch(env);
 const limit=Math.min(100,Math.max(1,Math.floor(Number(input.limit)||50)));
 const offset=Math.max(0,Math.floor(Number(input.offset)||0));
 const total=await env.DB.prepare('SELECT COUNT(*) AS count FROM research_posts').first();
 const rows=await env.DB.prepare('SELECT * FROM research_posts ORDER BY observed_at DESC,id DESC LIMIT ? OFFSET ?').bind(limit,offset).all();
 return {total:Number(total?.count||0),posts:(rows.results||[]).map(p=>({...p,features:JSON.parse(p.features),views:null,likes:null,replies:null}))};
}
