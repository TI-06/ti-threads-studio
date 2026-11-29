// Dedicated Google OAuth credentials are stored as Worker secrets, never in Git.
const base='https://www.googleapis.com/drive/v3';
async function token(env){
 const r=await fetch('https://oauth2.googleapis.com/token',{method:'POST',body:new URLSearchParams({client_id:env.RESEARCH_DRIVE_CLIENT_ID,client_secret:env.RESEARCH_DRIVE_CLIENT_SECRET,refresh_token:env.RESEARCH_DRIVE_REFRESH_TOKEN,grant_type:'refresh_token'})});
 if(!r.ok)throw new Error('Drive認証失敗: '+r.status);
 const data=await r.json();if(!data.access_token)throw new Error('Drive認証情報なし');return data.access_token;
}
export function driveConfigured(env){return ['RESEARCH_DRIVE_CLIENT_ID','RESEARCH_DRIVE_CLIENT_SECRET','RESEARCH_DRIVE_REFRESH_TOKEN','RESEARCH_DRIVE_FOLDER_ID'].every(k=>!!env[k]);}
async function request(url,t,options={}){
 const r=await fetch(url,{...options,headers:{...options.headers,Authorization:'Bearer '+t}});
 if(!r.ok)throw new Error('Drive同期失敗: '+r.status);
 return r.json();
}
export async function syncResearchDay(env,day){
 if(!driveConfigured(env))return {skipped:true,reason:'Drive未設定'};
 if(!/^\d{4}-\d{2}-\d{2}$/.test(day))throw new Error('日付が不正です');
 const start=new Date(day+'T00:00:00+09:00');if(!Number.isFinite(+start))throw new Error('日付が不正です');
 const end=new Date(+start+86400000);
 const rows=await env.DB.prepare('SELECT * FROM research_posts WHERE observed_at>=? AND observed_at<? ORDER BY id').bind(start.toISOString(),end.toISOString()).all();
 if(!rows.results?.length)return {skipped:true,reason:'対象なし'};
 const folder=env.RESEARCH_DRIVE_FOLDER_ID;if(!/^[A-Za-z0-9_-]+$/.test(folder))throw new Error('保存先IDが不正です');
 const name='threads-observations-'+day+'.json';
 const data=JSON.stringify({schema_version:1,day,timezone:'Asia/Tokyo',source:'Threads keyword search',metric_status:'unavailable',posts:rows.results.map(p=>({...p,features:JSON.parse(p.features),views:null,likes:null,replies:null}))});
 const t=await token(env);
 const query=new URLSearchParams({q:"'"+folder+"' in parents and name = '"+name+"' and trashed = false",fields:'files(id,name),nextPageToken',pageSize:'100'});
 const found=await request(base+'/files?'+query,t);
 if(found.nextPageToken||found.files?.length>1)throw new Error('同名ファイルが複数あります');
 const existing=found.files?.[0];
 const boundary='research_'+crypto.randomUUID();
 const metadata=existing?{name}:{name,parents:[folder],mimeType:'application/json'};
 const body='--'+boundary+'\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n'+JSON.stringify(metadata)+'\r\n--'+boundary+'\r\nContent-Type: application/json\r\n\r\n'+data+'\r\n--'+boundary+'--';
 const url='https://www.googleapis.com/upload/drive/v3/files'+(existing?'/'+encodeURIComponent(existing.id):'')+'?uploadType=multipart&fields=id,name,modifiedTime';
 const saved=await request(url,t,{method:existing?'PATCH':'POST',headers:{'Content-Type':'multipart/related; boundary='+boundary},body});
 const verify=await request(base+'/files/'+encodeURIComponent(saved.id)+'?alt=media',t);
 if(JSON.stringify(verify)!==data)throw new Error('Drive保存内容の照合に失敗');
 return {ok:true,id:saved.id,count:rows.results.length,modifiedTime:saved.modifiedTime};
}
