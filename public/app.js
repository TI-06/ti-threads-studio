'use strict';
const app={page:'home',posts:[],state:null,editing:null,loggedIn:false,busy:false};
const $=s=>document.querySelector(s);
const $$=s=>Array.from(document.querySelectorAll(s));
const safe=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const fmt=n=>Number(n||0).toLocaleString('ja-JP');
const jstDate=n=>!n?'未設定':new Intl.DateTimeFormat('ja-JP',{timeZone:'Asia/Tokyo',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hour12:false}).format(new Date(n));
const toJstInput=ms=>new Date(ms+9*3600_000).toISOString().slice(0,16);
const jstIso=v=>/^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(v)?`${v}:00+09:00`:null;
const stateNames={draft:'下書き',scheduled:'予約済み',publishing:'投稿処理中',published:'投稿済み',failed:'準備エラー',needs_check:'公開確認が必要'};
function toast(s,isError=false){const e=$('#toast');e.textContent=s;e.className='toast'+(isError?' error':'');clearTimeout(toast.timeout);toast.timeout=setTimeout(()=>e.classList.add('hidden'),4300);}
async function api(path,method='GET',data=undefined){
  const opt={method,credentials:'same-origin',headers:{'Accept':'application/json'}};
  if(data!==undefined){opt.headers['Content-Type']='application/json';opt.body=JSON.stringify(data);}
  let res;try{res=await fetch(path,opt);}catch{throw new Error('通信できませんでした。ネットワークを確認してください。');}
  let body;try{body=await res.json();}catch{body={};}
  if(!res.ok)throw new Error(body.error||`通信エラー（${res.status}）`);
  return body;
}
function setBusy(b){app.busy=b;$$('button').filter(e=>e.id!=='menuBtn').forEach(e=>{if(e.dataset.goto||e.closest('nav'))return;e.disabled=b;});}
async function useBusy(fn){if(app.busy)return;setBusy(true);try{await fn();}catch(e){toast(e.message||String(e),true);}finally{setBusy(false);}}
function showLogin(){app.loggedIn=false;$('#loginScreen').classList.remove('hidden');$('#app').classList.add('hidden');}
function showApp(){app.loggedIn=true;$('#loginScreen').classList.add('hidden');$('#app').classList.remove('hidden');}
async function load(){const [state,posts]=await Promise.all([api('/api/state'),api('/api/posts')]);app.state=state;app.posts=posts.posts||[];renderAll();}
async function init(){
  try{const s=await api('/api/session');if(!s.authenticated){showLogin();return;}showApp();await load();}
  catch(e){showLogin();$('#loginError').textContent=e.message;}
  if(new URLSearchParams(location.search).has('connected')){history.replaceState(null,'','/');toast('Threadsアカウントを接続しました。');}
}
function goto(page){app.page=page;$$('.page').forEach(e=>e.classList.remove('active'));$(`#${page}Page`)?.classList.add('active');$$('.nav-btn').forEach(e=>e.classList.toggle('active',e.dataset.page===page));$('#breadCurrent').textContent=({home:'ダッシュボード',posts:'投稿一覧',editor:'投稿を作成',bulk:'一括登録',analysis:'投稿分析',automation:'自動運用',engagement:'返信・交流',research:'SNSリサーチ',settings:'設定'})[page]||'';$('.sidebar').classList.remove('open');if(page==='posts')renderPosts();if(page==='analysis')renderAnalysis();if(page==='settings')renderSettings();if(page==='automation'||page==='engagement')loadAutomation().catch(e=>toast(e.message,true));if(page==='research')loadResearch().catch(e=>toast(e.message,true));window.scrollTo(0,0);}
function kpi(title,num,foot){return `<div class="kpi"><div class="metric-label">${safe(title)}</div><div class="metric-num">${safe(num)}</div><div class="metric-foot">${safe(foot)}</div></div>`;}
function renderHome(){
  const s=app.state;const list=app.posts;
  $('#sideLed').classList.toggle('ok',s.connected&&s.expires_at>Date.now());
  $('#sideStatus').textContent=s.connected?`@${s.username}`:'Threads未接続';
  if(s.site_url&&/^https:\/\//.test(s.site_url))$('#siteLink').href=s.site_url;
  const problem=list.filter(x=>['failed','needs_check'].includes(x.status)).length;
  const banner=$('#statusBanner');
  banner.className='notice'+(!s.connected||problem?' warn':'');
  banner.textContent=!s.connected?'Threadsアカウントが未接続です。「設定」から接続すると予約投稿を開始できます。':
    problem?`${problem}件の要確認・エラーがあります。投稿一覧から内容を確認してください。`:
    `Threads @${s.username} と接続中。予約投稿は5分ごとに確認します。`;
  $('#kpiCards').innerHTML=kpi('下書き',fmt(s.counts.draft),'公開前の投稿')+kpi('予約済み',fmt(s.counts.scheduled),'次回の投稿を確認')+kpi('公開済み',fmt(s.counts.published),'投稿の累計')+kpi('確認・エラー',fmt(problem),'対応が必要な投稿');
  const upcoming=list.filter(x=>x.status==='scheduled').sort((a,b)=>a.scheduled_at-b.scheduled_at).slice(0,5);
  $('#upcomingPosts').innerHTML=upcoming.length?upcoming.map(x=>`<div class="mini-item"><div class="mini-date">${safe(jstDate(x.scheduled_at))}</div><div class="mini-text">${safe((x.raw_text||'').slice(0,120))}</div></div>`).join(''):'<div class="empty">予約投稿はまだありません。</div>';
}
function postCard(x){
  const editable=['draft','scheduled','failed'].includes(x.status);
  const actions=[];
  if(editable){actions.push(`<button class="btn subtle sm" data-action="edit" data-id="${safe(x.id)}">編集</button>`);
    if(x.status==='scheduled')actions.push(`<button class="btn subtle sm" data-action="unschedule" data-id="${safe(x.id)}">予約取消</button>`);
    else actions.push(`<button class="btn subtle sm" data-action="schedule" data-id="${safe(x.id)}">日時を予約</button>`);
    actions.push(`<button class="btn primary sm" data-action="publish" data-id="${safe(x.id)}">今すぐ投稿</button>`);
    actions.push(`<button class="btn danger-link sm" data-action="delete" data-id="${safe(x.id)}">削除</button>`);
  }
  if(x.status==='needs_check')actions.push(`<button class="btn danger-link sm" data-action="reconcile" data-id="${safe(x.id)}">公開結果を照合</button>`);
  const link=x.remote_id?`<span>Threads ID: ${safe(x.remote_id)}</span>`:'';
  const metrics=x.status==='published'?`<span>表示 ${fmt(x.views)} ・ いいね ${fmt(x.likes)} ・ 返信 ${fmt(x.replies)}</span>`:'';
  return `<article class="post-card"><div class="post-card-head"><span class="badge ${safe(x.status)}">${stateNames[x.status]||'不明'}</span><span>${safe(x.category)}</span><span>${safe(x.topic?'#'+x.topic:'')}</span></div><div class="post-card-body">${safe(x.body)}</div><div class="post-meta">${x.scheduled_at?`<div>予約：${safe(jstDate(x.scheduled_at))}</div>`:''}${x.published_at?`<div>公開：${safe(jstDate(x.published_at))}</div>`:''}${metrics?`<div>${metrics}</div>`:''}${link?`<div>${link}</div>`:''}${x.last_error?`<div class="form-error">${safe(x.last_error)}</div>`:''}</div><div class="post-buttons">${actions.join('')}</div></article>`;
}
function renderPosts(){const filter=$('#statusFilter').value;const p=app.posts.filter(x=>!filter||x.status===filter);$('#postsList').innerHTML=p.length?p.map(postCard).join(''):'<div class="empty">該当する投稿はありません。</div>';}
function renderAnalysis(){
  const p=app.posts.filter(x=>x.status==='published');
  const sum=key=>p.reduce((a,x)=>a+Number(x[key]||0),0);
  $('#analysisKpis').innerHTML=kpi('公開済み',fmt(p.length),'投稿数')+kpi('合計表示数',fmt(sum('views')),'取得済み投稿の合計')+kpi('合計返信数',fmt(sum('replies')),'投稿への返信')+kpi('反応数',fmt(sum('likes')+sum('reposts')+sum('quotes')+sum('shares')),'いいね・再投稿等');
  const ranked=p.slice().sort((a,b)=>(b.views||0)-(a.views||0)).slice(0,30);
  $('#insightsList').innerHTML=ranked.length?ranked.map(x=>`<div class="analysis-row"><div class="analysis-text">${safe((x.raw_text||'').slice(0,145))}<div class="muted small">${safe(x.category)} ・ ${x.insights_at?'取得：'+jstDate(x.insights_at):'数値は未取得'}</div></div><div class="analysis-amount">${fmt(x.views)}<small>表示</small></div><div class="analysis-amount">${fmt(x.likes)}<small>いいね</small></div><div class="analysis-amount">${fmt(x.replies)}<small>返信</small></div></div>`).join(''):'<div class="empty">まだ公開済みの投稿がありません。</div>';
}
function renderSettings(){
  const s=app.state,el=$('#connectionInfo');
  el.innerHTML=s.connected?`<b>接続中：@${safe(s.username)}</b><small>認証期限：${safe(jstDate(s.expires_at))}</small>${s.connection_error?`<div class="form-error">${safe(s.connection_error)}</div>`:''}`:'<b>Threadsアカウントは未接続です。</b><small>Meta開発者アプリの設定を済ませてから接続してください。</small>';
  $('#connectBtn').textContent=s.connected?'アカウントを再接続する':'Metaアカウントと接続する';
  $('#refreshTokenBtn').classList.toggle('hidden',!s.connected);
  $('#disconnectBtn').classList.toggle('hidden',!s.connected);
}
function renderAll(){renderHome();renderPosts();renderAnalysis();renderSettings();}
function clearEditor(){app.editing=null;$('#editorTitle').textContent='投稿を作成';$('#postForm').reset();$('#postCategory').value='業務あるある';$('#postDestination').value='';$('#scheduledAt').value=toJstInput(Date.now()+3600_000);$('#editorError').textContent='';preview();}
function fillEditor(x){app.editing=x.id;$('#editorTitle').textContent='投稿を編集';$('#postText').value=x.raw_text;$('#postTopic').value=x.topic;$('#postCategory').value=x.category;$('#postDestination').value=x.destination_url;$('#postImage').value=x.image_url;$('#postAlt').value=x.alt_text;$('#scheduledAt').value=toJstInput(x.scheduled_at||Date.now()+3600_000);$('#editorError').textContent='';preview();goto('editor');}
function preview(){
  const t=$('#postText').value,link=$('#postDestination').value;
  const count=[...t].length;
  $('#charCounter').textContent=`${count} / 500文字`;
  $('#charCounter').classList.toggle('over',count>500);
  $('#postPreview').textContent=(t||'投稿文を入力するとここに表示されます。')+(link?'\n\n［保存時に計測用リンクを追加します］':'');
  $('#topicPreview').textContent=$('#postTopic').value.trim()?'#'+$('#postTopic').value.trim():'';
  $('#topicPreview').classList.toggle('hidden',!$('#postTopic').value.trim());
  const url=$('#postImage').value.trim();
  const show=/^https:\/\//.test(url);
  $('#imagePreviewBox').classList.toggle('hidden',!show);
  if(show){$('#imagePreview').src=url;$('#imagePreview').alt=$('#postAlt').value||'投稿画像';}
}
function editorData(){return {text:$('#postText').value,topic:$('#postTopic').value,category:$('#postCategory').value,destination_url:$('#postDestination').value,image_url:$('#postImage').value,alt_text:$('#postAlt').value};}
async function saveEditor(schedule=false){
  $('#editorError').textContent='';
  const data=editorData();
  if(!data.text.trim())throw new Error('投稿文を入力してください。');
  if([...data.text].length>500)throw new Error('投稿文を500文字以内にしてください。');
  let result;
  if(app.editing){if(!confirm('保存すると既存の予約は解除されます。保存しますか？'))return;result=await api('/api/posts/'+app.editing+'/save','POST',data);}
  else result=await api('/api/posts','POST',data);
  if(schedule){
    const ts=jstIso($('#scheduledAt').value);if(!ts){toast('下書きは保存しましたが、予約日時が不正です。',true);await load();goto('posts');return;}
    await api('/api/posts/'+result.id+'/schedule','POST',{scheduled_at:ts});
    toast('投稿を予約しました。');
  }else toast('下書きを保存しました。');
  clearEditor();await load();goto('posts');
}
async function doAction(action,id){
  const x=app.posts.find(p=>p.id===id);if(!x)return;
  if(action==='edit'){fillEditor(x);return;}
  if(action==='schedule'){
    const time=prompt('投稿する日本時間を入力してください（例：2026-12-01T19:00）',toJstInput(Date.now()+3600_000));if(time==null)return;
    const iso=jstIso(time);if(!iso){toast('日時の形式が違います。',true);return;}
    await useBusy(async()=>{await api('/api/posts/'+id+'/schedule','POST',{scheduled_at:iso});toast('予約しました。');await load();});return;
  }
  if(action==='unschedule' && confirm('この投稿の予約を取り消しますか？'))await useBusy(async()=>{await api('/api/posts/'+id+'/unschedule','POST');toast('予約を取り消しました。');await load();});
  if(action==='publish' && confirm('この内容を今すぐThreadsへ公開します。よろしいですか？'))await useBusy(async()=>{const r=await api('/api/posts/'+id+'/publish','POST');toast(r.ok?'Threadsへ投稿しました。':r.needs_check?'結果が不確かです。Threads画面で確認してください。':'投稿準備に失敗しました。',!r.ok);await load();});
  if(action==='delete' && confirm('この投稿を管理画面から削除しますか？'))await useBusy(async()=>{await api('/api/posts/'+id+'/delete','POST');toast('削除しました。');await load();});
  if(action==='reconcile'){
    const result=prompt('Threads公式画面で確認した結果を入力してください。\n\n公開されている：1\n公開されていない：2\n\n確認できない場合はキャンセルしてください。');
    if(result==='1'){
      const remote=prompt('Threadsの投稿ID（数字）を入力してください。');if(!remote)return;
      await useBusy(async()=>{await api('/api/posts/'+id+'/reconcile','POST',{result:'published',remote_id:remote});toast('投稿済みにしました。');await load();});
    }else if(result==='2'){
      if(!confirm('公式の投稿一覧を確認し、同じ投稿が存在しないと確認しましたか？'))return;
      await useBusy(async()=>{await api('/api/posts/'+id+'/reconcile','POST',{result:'not_published',confirm:'未投稿確認済み'});toast('準備エラーへ戻しました。必要なら手動で再投稿してください。');await load();});
    }
  }
}
function splitBulk(text){return text.split(/^---\s*$/m).map(s=>s.trim()).filter(Boolean);}
async function bulkImport(){
  $('#bulkError').textContent='';const texts=splitBulk($('#bulkText').value);if(texts.length===0)throw new Error('投稿文を入力してください。');
  if(texts.length>30)throw new Error('一度に登録できるのは30件までです。');
  if(texts.some(t=>[...t].length>500))throw new Error('500文字を超える投稿があります。');
  if(!confirm(`${texts.length}件の投稿を下書きに登録しますか？`))return;
  const data={items:texts.map(text=>({text,category:$('#bulkCategory').value,topic:'',image_url:'',destination_url:''}))};
  const result=await api('/api/posts/bulk','POST',data);
  $('#bulkText').value='';toast(`${result.count}件の下書きを登録しました。`);await load();goto('posts');
}
function updateClock(){if($('#clockJst'))$('#clockJst').textContent=new Intl.DateTimeFormat('ja-JP',{timeZone:'Asia/Tokyo',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit'}).format(new Date())+' JST';}
function listeners(){
  $('#loginForm').addEventListener('submit',e=>{e.preventDefault();useBusy(async()=>{try{await api('/api/login','POST',{password:$('#loginPassword').value});$('#loginPassword').value='';$('#loginError').textContent='';showApp();await load();}catch(err){$('#loginError').textContent=err.message;}});});
  document.addEventListener('click',e=>{const jump=e.target.closest('[data-goto]');if(jump){if(jump.dataset.goto==='editor')clearEditor();goto(jump.dataset.goto);return;}const nav=e.target.closest('[data-page]');if(nav){goto(nav.dataset.page);return;}const action=e.target.closest('[data-action]');if(action){doAction(action.dataset.action,action.dataset.id);}});
  $('#menuBtn').addEventListener('click',()=>$('.sidebar').classList.toggle('open'));
  $('#logoutBtn').addEventListener('click',()=>useBusy(async()=>{await api('/api/logout','POST',{});showLogin();}));
  $('#refreshBtn').addEventListener('click',()=>useBusy(async()=>{await load();if(['automation','engagement'].includes(app.page))await loadAutomation();toast('最新情報に更新しました。');}));
  $('#statusFilter').addEventListener('change',renderPosts);
  document.querySelectorAll('[data-destination]').forEach(btn=>btn.addEventListener('click',()=>{const base=app.state?.site_url||'https://ti-automation-studio.utiltoools.workers.dev/';$('#postDestination').value=new URL(btn.dataset.destination,base).toString();preview();}));
  $('#exportBtn').addEventListener('click',()=>{window.location.href='/api/export';});
  $('#editorReset').addEventListener('click',clearEditor);
  ['postText','postTopic','postDestination','postImage','postAlt'].forEach(id=>$('#'+id).addEventListener('input',preview));
  $('#postForm').addEventListener('submit',e=>{e.preventDefault();useBusy(async()=>{try{await saveEditor(false);}catch(err){$('#editorError').textContent=err.message;}});});
  $('#scheduleSaveBtn').addEventListener('click',()=>useBusy(async()=>{try{await saveEditor(true);}catch(err){$('#editorError').textContent=err.message;}}));
  $('#bulkImportBtn').addEventListener('click',()=>useBusy(async()=>{try{await bulkImport();}catch(err){$('#bulkError').textContent=err.message;}}));
  $('#insightsRefreshBtn').addEventListener('click',()=>useBusy(async()=>{const r=await api('/api/insights/refresh','POST',{});toast(`取得完了：${r.success}件${r.failed?'、失敗：'+r.failed+'件':''}`,!!r.failed);await load();}));
  $('#refreshTokenBtn').addEventListener('click',()=>useBusy(async()=>{const r=await api('/api/token/refresh','POST',{});toast(r.ok?'認証情報を更新しました。':(r.error||'更新できませんでした。'),!r.ok);await load();}));
  $('#disconnectBtn').addEventListener('click',()=>{const confirmText=prompt('本当にThreadsとの接続を解除する場合は「接続解除」と入力してください。');if(confirmText!=='接続解除')return;useBusy(async()=>{await api('/api/connection/disconnect','POST',{confirm:'接続解除'});toast('接続を解除しました。');await load();});});
}

const replySource={reply:'自分の投稿への返信',mention:'メンション',search:'関連投稿'};
const replyStatus={new:'未対応',ready:'返信案あり',sent:'返信済み',skipped:'見送り',sending:'送信中',needs_check:'要確認'};
let autoData=null;
async function loadAutomation(){
  autoData=await api('/api/automation');renderAutomation();renderEngagement();
}
function renderAutomation(){
  if(!autoData)return;
  const {config,days,report,day,knowledge,nextSlots,editorialReady,editorialDate,nextCategories,editorialDays}=autoData;
  $('#nextSchedule').innerHTML='<p class="muted small">'+safe(day)+(editorialReady?'・ChatGPT原稿あり':'・原稿待ち（時刻は参考候補）')+'</p>'+ (nextSlots||[]).map((slot,i)=>'<div class="spec-line"><b>'+safe(slot)+'</b><span>'+safe(nextCategories?.[i]||['朝','昼','午後','夕方','夜'][i])+'</span></div>').join('');
  $('#knowledgeStatus').textContent=!knowledge?.configured?'未設定：Cloudflare Secret KNOWLEDGE_GITHUB_TOKEN が必要です。':knowledge.error?'同期エラー：'+knowledge.error:knowledge.successDay?'最終成功：'+knowledge.successDay+'（比較可能な投稿：'+knowledge.count+'件）':'設定済み・初回同期待ち';
  $('#knowledgeSyncBtn').disabled=!knowledge?.configured;
  $('#autoEnabled').value=String(config.enabled);$('#autoMode').value=config.mode;$('#autoEngagement').value=String(config.engagement);
  $('#automationAi').textContent=editorialReady?'ChatGPT完成原稿：'+(editorialDays?.[0]||day)+'〜'+(editorialDays?.at(-1)||day)+'（未登録分を取り込み）':'ChatGPT完成原稿：'+day+' 分の反映待ち（最新 '+(editorialDate||'なし')+'）';
  $('#generateDailyBtn').textContent='週間完成原稿を取り込む';
  $('#dailyRuns').innerHTML=days.length?days.map(d=>{
    const posts=(d.ids||[]).map(x=>({slot:x.slot,pattern:x.pattern,p:app.posts.find(p=>p.id===x.id)}));
    const hasDraft=posts.some(x=>x.p?.status==='draft'&&Date.parse(d.day+'T'+x.slot+':00+09:00')>Date.now()+60000);
    return '<article class="daily-block"><div class="panel-head"><h3>'+safe(d.day)+'</h3><span class="pill">'+safe(({done:'作成済み',running:'作成中',failed:'作成失敗'})[d.state]||d.state)+'</span></div>'+
    (d.error?'<p class="form-error">'+safe(d.error)+'</p>':'')+
    (d.summary?'<p class="notice subdued">'+safe(d.summary)+'</p>':'')+
    (d.snapshot?'<p class="muted small">作成時の比較：'+fmt(d.snapshot.n)+'件・表示中央値 '+safe(d.snapshot.median_views??'—')+'・返信 '+fmt(d.snapshot.replies)+'件</p>':'')+
    (d.source?'<p class="muted small">作成元：'+safe(d.source)+'</p>':'')+
    posts.map(x=>'<div class="daily-item"><div><b>'+safe(x.p?.scheduled_at?new Date(x.p.scheduled_at).toLocaleTimeString('ja-JP',{timeZone:'Asia/Tokyo',hour:'2-digit',minute:'2-digit',hour12:false}):x.slot)+'</b><small>'+safe(x.p?stateNames[x.p.status]:'削除済み／一覧外')+'</small><small>'+safe(x.pattern||'未分類')+'</small></div><div>'+safe(x.p?.raw_text||'')+'</div>'+(x.p&&['draft','scheduled','failed'].includes(x.p.status)?'<button type="button" class="btn subtle sm" data-action="edit" data-id="'+safe(x.p.id)+'">編集</button>':'')+'</div>').join('')+
    (hasDraft?'<button type="button" class="btn primary" data-approve-day="'+safe(d.day)+'">確認済みの原稿を予約する</button>':'')+'</article>';
  }).join(''):'<div class="empty">原稿はまだありません。ChatGPTで完成原稿を用意すると取り込めます。</div>';
  $('#automationReport').innerHTML='<p class="muted">'+safe(report.note)+'</p><div class="kpis">'+kpi('比較できる投稿',fmt(report.n),'公開から24時間以上')+kpi('表示数の中央値',report.median_views??'—','14日間の取得済み投稿')+kpi('合計返信数',fmt(report.replies),'同じ対象投稿')+'</div>'+
  (report.categories.length?'<h3>投稿の種類別</h3><div class="auto-table"><table><thead><tr><th>種類</th><th>件数</th><th>表示中央値</th><th>返信数</th><th>いいね</th></tr></thead><tbody>'+report.categories.map(x=>'<tr><td>'+safe(x.category)+'</td><td>'+fmt(x.n)+'</td><td>'+fmt(x.median_views)+'</td><td>'+fmt(x.replies)+'</td><td>'+fmt(x.likes)+'</td></tr>').join('')+'</tbody></table></div>':'')+
  (report.time_experiments?.length?'<h3>予約時刻の検証（公開反応）</h3><div class="auto-table"><table><thead><tr><th>時刻</th><th>件数</th><th>反応中央値</th></tr></thead><tbody>'+report.time_experiments.map(x=>'<tr><td>'+safe(x.slot)+'</td><td>'+fmt(x.n)+'</td><td>'+fmt(x.median)+'</td></tr>').join('')+'</tbody></table></div>':'')+
  (report.times.length?'<h3>投稿時間別（日本時間）</h3><div class="auto-table"><table><thead><tr><th>公開時刻</th><th>件数</th><th>表示中央値</th></tr></thead><tbody>'+report.times.map(x=>'<tr><td>'+safe(x.hour)+':00台</td><td>'+fmt(x.n)+'</td><td>'+fmt(x.median_views)+'</td></tr>').join('')+'</tbody></table></div>':'')+
  (report.top.length?'<h3>返信や表示が多かった投稿</h3>'+report.top.map(x=>'<div class="mini-item"><div class="mini-text">'+safe(x.text)+'</div><span class="muted small">表示 '+fmt(x.views)+' / 返信 '+fmt(x.replies)+' / いいね '+fmt(x.likes)+'</span></div>').join(''):'');
}
function renderEngagement(){
  if(!autoData)return;
  const log=autoData.log;
  $('#engagementLog').innerHTML=log?'<b>最終取得：'+safe(jstDate(log.at))+'</b><p>新規 '+fmt(log.added)+'件・返信案 '+fmt(log.drafted)+'件</p>'+Object.entries(log.errors||{}).map(([k,v])=>'<p class="form-error">'+safe(k+'：'+v)+'</p>').join(''):'まだ自動取得していません。追加権限で再接続後、候補を取得してください。';
  const filter=$('#replyFilter').value;
  const rows=autoData.replies.filter(x=>filter==='all'||(filter==='pending'?['new','ready'].includes(x.status):x.status===filter));
  $('#replyList').innerHTML=rows.length?rows.map(x=>{
    const pending=['new','ready'].includes(x.status);
    return '<article class="post-card"><div class="post-card-head"><span class="pill">'+safe(replySource[x.source]||x.source)+'</span><span>'+safe(replyStatus[x.status]||x.status)+'</span><b>@'+safe(x.author)+'</b><span>'+safe(jstDate(x.posted_at))+'</span></div>'+
    (x.context?'<p class="muted small">元の投稿：'+safe(x.context)+'</p>':'')+
    '<div class="post-card-body">'+safe(x.body)+'</div>'+
    (x.permalink?'<p><a href="'+safe(x.permalink)+'" target="_blank" rel="noopener noreferrer">Threadsで元の投稿と返信を確認 ↗</a></p>':'')+
    (x.error?'<p class="form-error">'+safe(x.error)+'</p>':'')+
    (pending?'<label for="reply-'+safe(x.id)+'">返信する文章</label><textarea id="reply-'+safe(x.id)+'" rows="4" maxlength="500" placeholder="相手に合った返信を書いてください。">'+safe(x.draft)+'</textarea><div class="post-buttons"><button class="btn subtle" data-reply="save" data-reply-id="'+safe(x.id)+'">下書き保存</button><button class="btn primary" data-reply="send" data-reply-id="'+safe(x.id)+'">この内容で返信</button><button class="btn danger-link" data-reply="skip" data-reply-id="'+safe(x.id)+'">見送り</button></div>':(x.draft?'<p class="notice subdued">'+safe(x.draft)+'</p>':''))+'</article>';
  }).join(''):'<div class="empty">該当する候補はありません。</div>';
}
function automationListeners(){
  $('#knowledgeSyncBtn').addEventListener('click',()=>useBusy(async()=>{const r=await api('/api/automation/knowledge-sync','POST',{});await loadAutomation();toast(r.skipped?r.message:r.ok?'実測結果を保存しました。':r.error,!r.skipped&&!r.ok);}));
  $('#saveAutoSettings').addEventListener('click',()=>useBusy(async()=>{
    const config={enabled:$('#autoEnabled').value==='true',mode:$('#autoMode').value,engagement:$('#autoEngagement').value==='true'};
    if(config.enabled&&config.mode==='scheduled'&&autoData?.config.mode!=='scheduled'&&!confirm('毎日作成された5件を確認なしで予約・公開する設定です。ChatGPTの完成原稿がそのまま公開されます。変更しますか？'))return;
    await api('/api/automation/settings','POST',config);await loadAutomation();toast('自動運用設定を保存しました。');
  }));
  $('#generateDailyBtn').addEventListener('click',()=>useBusy(async()=>{
    if(autoData?.config.enabled&&autoData?.config.mode==='scheduled'&&!confirm('未登録の週間原稿を予約し、改訂があれば未編集・未公開の原稿だけ差し替えます。よろしいですか？'))return;
    const r=await api('/api/automation/generate','POST',{});await load();await loadAutomation();toast(r.count+'件を新規登録、'+(r.revised||0)+'件を改訂しました。'+(r.preserved?'既存の'+r.preserved+'件は維持しました。':'')+(r.results?.some(x=>x.error)?'一部未反映です。日別原稿を確認してください。':''));
  }));
  $('#syncEngagementBtn').addEventListener('click',()=>useBusy(async()=>{
    const r=await api('/api/automation/engagement','POST',{});await loadAutomation();toast(r.skipped?r.message:'候補 '+fmt(r.added)+'件・返信案 '+fmt(r.drafted)+'件'+(Object.keys(r.errors||{}).length?'（取得エラーは画面で確認）':''));
  }));
  $('#replyFilter').addEventListener('change',renderEngagement);
  document.addEventListener('click',e=>{
    const approval=e.target.closest('[data-approve-day]');
    if(approval){if(!confirm('この日の未予約の下書きを、予定時刻に公開するよう予約しますか？'))return;useBusy(async()=>{const r=await api('/api/automation/approve','POST',{day:approval.dataset.approveDay});await load();await loadAutomation();toast(r.count+'件を予約しました。');});return;}
    const button=e.target.closest('[data-reply]');if(!button)return;
    const id=button.dataset.replyId,action=button.dataset.reply,text=$('#reply-'+id)?.value||'';
    if(action==='send'&&!confirm('相手の投稿と返信欄を確認しましたか？ この文章をThreadsへ公開します。'))return;
    useBusy(async()=>{const r=await api('/api/automation/replies/'+id+'/'+action,'POST',{text});await loadAutomation();toast(r.ok?(action==='send'?'返信しました。':action==='skip'?'見送りました。':'下書きを保存しました。'):r.error,!r.ok);});
  });
}

let researchOffset=0,researchCursor=null,researchQuery=null;
async function loadResearchSettings(){
 const r=await api('/api/research/settings');
 $('#researchEnabled').checked=r.enabled;
 $('#researchKeywords').textContent=r.keywords.join('、');
 const list=$('#researchRuns');list.replaceChildren();
 for(const run of r.runs){const p=document.createElement('p');p.textContent=new Date(run.slot*3600000).toLocaleString('ja-JP',{timeZone:'Asia/Tokyo'})+' / '+run.keyword+' / '+({ok:'成功',failed:'失敗',running:'処理中'}[run.status]||run.status)+' / 新規 '+run.added+'件';list.append(p);}
}
async function loadResearch(){
 await loadResearchSettings();
 const r=await api('/api/research?limit=50&offset='+researchOffset);
 $('#researchTotal').textContent=fmt(r.total)+'件';
 const list=$('#researchList');list.replaceChildren();
 for(const p of r.posts){
  const item=document.createElement('div');item.className='mini-item';
  const a=document.createElement('a');a.textContent='元投稿を確認';
  try{const u=new URL(p.url);if(u.protocol==='https:'&&['threads.net','www.threads.net','threads.com','www.threads.com'].includes(u.hostname)){a.href=u.href;a.target='_blank';a.rel='noopener noreferrer';}}catch{}
  const detail=document.createElement('p');detail.textContent=p.keyword+' / '+p.search_type+' / '+p.features.characters+'文字 / '+p.features.paragraphs+'段落 / '+(p.published_at||'投稿日不明');
  item.append(a,detail);list.append(item);
 }
 if(!r.posts.length)list.textContent='収集済みの投稿はありません。';
 $('#researchPrev').disabled=researchOffset===0;
 $('#researchMore').disabled=researchOffset+50>=r.total;
}
async function runResearch(next){
 if(!next){researchQuery={q:$('#researchKeyword').value,search_type:$('#researchType').value,limit:25};researchCursor=null;$('#researchNext').disabled=true;}
 if(!researchQuery)return;
 $('#researchStatus').textContent='Threadsから投稿を取得中です…';
 let r;try{r=await api('/api/research/collect','POST',{...researchQuery,after:next?researchCursor:null});}catch(e){$('#researchStatus').textContent='収集失敗：'+e.message;return;}
 researchCursor=r.has_next?r.after:null;
 $('#researchNext').disabled=!researchCursor;
 $('#researchStatus').textContent='API応答 '+(r.raw_count??'不明')+'件 / 対象外 '+(r.excluded_count??'不明')+'件 / 取得 '+r.received+'件 / 新規保存 '+r.added+'件'+(r.raw_count===0?'（検索結果が空です。人気検索や別のキーワードをお試しください）':'');
 researchOffset=0;await loadResearch();
}
$('#researchSave').addEventListener('click',()=>useBusy(async()=>{await api('/api/research/settings','POST',{enabled:$('#researchEnabled').checked});await loadResearchSettings();toast('設定を保存しました。');}));
$('#researchForm').addEventListener('submit',e=>{e.preventDefault();useBusy(()=>runResearch(false));});
$('#researchNext').addEventListener('click',()=>useBusy(()=>runResearch(true)));
$('#researchPrev').addEventListener('click',()=>useBusy(async()=>{researchOffset=Math.max(0,researchOffset-50);await loadResearch();}));
$('#researchMore').addEventListener('click',()=>useBusy(async()=>{researchOffset+=50;await loadResearch();}));
listeners();automationListeners();clearEditor();updateClock();setInterval(updateClock,60000);init();

