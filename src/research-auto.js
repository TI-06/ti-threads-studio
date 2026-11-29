import {collectResearch,ensureResearch} from './research-store.js';
export const KEYWORDS='日常,子育て,節約,主婦,楽天ROOM,買ってよかった,仕事,副業,あるある,本音,共感,失敗談,家計,献立,時短,育児,小学生,夫婦,家事,掃除,収納,料理,便利グッズ,無印良品,100均,買い物,給料日,貯金,固定費,電気代,転職,エンジニア,プログラミング,在宅勤務,会社員,業務効率化,Excel,AI活用,働き方,資格,朝活,習慣,悩み,気づき,体験談,おすすめ,比較,レビュー,やめてよかった,初心者'.split(',');
export async function ensureResearchConfig(env){
 await ensureResearch(env);
 await env.DB.prepare('CREATE TABLE IF NOT EXISTS research_config (id INTEGER PRIMARY KEY, enabled INTEGER NOT NULL DEFAULT 0)').run();
 await env.DB.prepare('INSERT OR IGNORE INTO research_config(id,enabled) VALUES(1,0)').run();
 await env.DB.prepare('CREATE TABLE IF NOT EXISTS research_runs (slot INTEGER PRIMARY KEY, day TEXT NOT NULL, keyword TEXT NOT NULL, status TEXT NOT NULL, received INTEGER DEFAULT 0, added INTEGER DEFAULT 0)').run();
}
export async function researchStatus(env){
 await ensureResearchConfig(env);
 const config=await env.DB.prepare('SELECT enabled FROM research_config WHERE id=1').first();
 const runs=await env.DB.prepare('SELECT * FROM research_runs ORDER BY slot DESC LIMIT 20').all();
 return {enabled:!!config.enabled,keywords:KEYWORDS,runs:runs.results||[]};
}
export async function setResearchEnabled(env,input){
 await ensureResearchConfig(env);
 if(typeof input.enabled!=='boolean')throw new Error('有効・無効を指定してください。');
 await env.DB.prepare('UPDATE research_config SET enabled=? WHERE id=1').bind(input.enabled?1:0).run();
 return {enabled:input.enabled};
}
export async function researchTick(env,now=Date.now()){
 await ensureResearchConfig(env);
 const config=await env.DB.prepare('SELECT enabled FROM research_config WHERE id=1').first();
 if(!config.enabled)return {skipped:true};
 const local=new Date(now+9*3600000),day=local.toISOString().slice(0,10);
 const hour=local.getUTCHours(),minute=local.getUTCMinutes();
 // 20 slots daily, 25 candidates per slot; leave other cron runs alone.
 if(hour<2||hour>=22||minute!==25)return {skipped:true};
 const slot=Math.floor(now/3600000);
 const keyword=KEYWORDS[((Math.floor((now+9*3600000)/86400000)*20+hour-2)%KEYWORDS.length+KEYWORDS.length)%KEYWORDS.length];
 const claim=await env.DB.prepare("INSERT OR IGNORE INTO research_runs(slot,day,keyword,status) VALUES(?,?,?,'running')").bind(slot,day,keyword).run();
 if(!claim.meta?.changes)return {skipped:true};
 try{
  const r=await collectResearch(env,{q:keyword,search_type:(hour-2)%10<7?'TOP':'RECENT',limit:25});
  await env.DB.prepare("UPDATE research_runs SET status='ok',received=?,added=? WHERE slot=?").bind(r.received,r.added,slot).run();
  return r;
 }catch{
  await env.DB.prepare("UPDATE research_runs SET status='failed' WHERE slot=?").bind(slot).run();
  return {failed:true};
 }
}
