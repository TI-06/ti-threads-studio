import {ensureResearch} from './research-store.js';
export async function exportResearch(env,input={}){
 const day=String(input.day||'');
 if(!/^\d{4}-\d{2}-\d{2}$/.test(day))throw new Error('日付をYYYY-MM-DDで指定してください');
 const start=new Date(day+'T00:00:00+09:00');
 if(!Number.isFinite(+start)||new Date(+start+32400000).toISOString().slice(0,10)!==day)throw new Error('日付が不正です');
 const end=new Date(+start+86400000);
 const limit=Math.min(100,Math.max(1,Math.floor(Number(input.limit)||50)));
 const after=String(input.after||'').slice(0,128);
 await ensureResearch(env);
 const rows=await env.DB.prepare('SELECT id,url,published_at,observed_at,keyword,search_type,features FROM research_posts WHERE observed_at>=? AND observed_at<? AND id>? ORDER BY id LIMIT ?').bind(start.toISOString(),end.toISOString(),after,limit+1).all();
 const all=rows.results||[],page=all.slice(0,limit);
 return {schema_version:1,day,timezone:'Asia/Tokyo',source:'Threads keyword search',metric_status:'unavailable',posts:page.map(p=>({...p,features:JSON.parse(p.features),views:null,likes:null,replies:null})),next_cursor:all.length>limit?page.at(-1).id:null};
}
