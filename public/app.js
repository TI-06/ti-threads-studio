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
function goto(page){app.page=page;$$('.page').forEach(e=>e.classList.remove('active'));$(`#${page}Page`)?.classList.add('active');$$('.nav-btn').forEach(e=>e.classList.toggle('active',e.dataset.page===page));$('#breadCurrent').textContent=({home:'ダッシュボード',posts:'投稿一覧',editor:'投稿を作成',bulk:'一括登録',analysis:'投稿分析',settings:'設定'})[page]||'';$('.sidebar').classList.remove('open');if(page==='posts')renderPosts();if(page==='analysis')renderAnalysis();if(page==='settings')renderSettings();window.scrollTo(0,0);}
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
  $('#refreshBtn').addEventListener('click',()=>useBusy(async()=>{await load();toast('最新情報に更新しました。');}));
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
listeners();clearEditor();updateClock();setInterval(updateClock,60000);init();
