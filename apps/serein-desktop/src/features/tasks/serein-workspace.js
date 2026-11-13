/* Serein collaboration: browser-first views, workspace-owned tasks and durable receipts. */
(()=>{
 const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c]);
 const MAX_FILE_BYTES=50000000;
 const paths={folder:'M3 7a2 2 0 0 1 2-2h5l2 2h7a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z',file:'M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8Zm0 0v6h6M8 13h8M8 17h5',upload:'M12 16V3m-5 5 5-5 5 5M4 16v4a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-4',plus:'M12 5v14M5 12h14',download:'M12 3v13m-5-5 5 5 5-5M4 17v4h16v-4',refresh:'M20 7v5h-5M4 17v-5h5M6 7a7 7 0 0 1 12-2l2 3M4 16l2 3a7 7 0 0 0 12-2',chevron:'m9 5 7 7-7 7',check:'m5 12 4 4L19 6',link:'m10 13 4-4M8 15l-2 2a4 4 0 0 1-6-6l4-4a4 4 0 0 1 6 0m4 2 2-2a4 4 0 0 1 6 6l-4 4a4 4 0 0 1-6 0',close:'m6 6 12 12M18 6 6 18',clock:'M12 8v5l3 2M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0',users:'M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2m20 0v-2a4 4 0 0 0-3-3.87M13 3.13a4 4 0 0 1 0 7.75M13 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0'};
 const icon=(name)=>`<svg class="st-svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${paths[name]||paths.file}"/></svg>`;
 paths.more='M5 12h.01M12 12h.01M19 12h.01';
 paths.adjust='M4 7h16M4 17h16M9 4v6M15 14v6';
 paths.remove='M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M17 9h6M13 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0';
 paths.lock='M5 10h14v11H5zM8 10V6a4 4 0 0 1 8 0v4';
 // Heroicons exclamation-triangle, MIT (tailwindlabs/heroicons, 24/outline).
 paths.flag='M12 9v3.75m-9.303 3.376c-.866 1.5.217 3.374 1.948 3.374h14.71c1.73 0 2.813-1.874 1.948-3.374L13.949 3.378c-.866-1.5-3.032-1.5-3.898 0L2.697 16.126ZM12 15.75h.007v.008H12v-.008Z';paths.adjust=paths.adjust||paths.refresh;
 paths.unlock='M5 10h14v11H5zM8 10V6a4 4 0 0 1 7-2';
 const size=n=>!Number.isFinite(n)?'待核对':n<1000?n+' B':new Intl.NumberFormat('zh-CN',{maximumFractionDigits:n>MAX_FILE_BYTES&&n<MAX_FILE_BYTES+10000?6:2}).format(n/(n>=1000000?1000000:1000))+(n>=1000000?' MB':' KB');
 const reactionLabels={like:'👍',heart:'❤️',thanks:'🙏',celebrate:'🎉',eyes:'👀'};
 const person=(email,name="")=>`<span class="st-person" title="${esc(email)}"><span class="st-avatar" aria-hidden="true">${esc((name||email||'?').slice(0,2).toUpperCase())}</span><span class="st-person-name">${esc(name?name+' · '+email:email||'待指派')}</span></span>`;
 const linked=text=>esc(text).replace(/https?:\/\/[^\s<>]+/g,url=>`<a href="${url}" target="_blank" rel="noopener noreferrer">${url}</a>`);
 const taskDirectory=id=>'任务-'+id;
 // Only browser-authored documents are retained as local blobs. Selected disk
 // files keep their original source and require explicit reselection after reload.
 function uploadDraft(action,key,file){return new Promise(resolve=>{
  if(!window.indexedDB){resolve(null);return}let settled=false,db;
  const finish=value=>{if(settled)return;settled=true;clearTimeout(timer);db?.close();resolve(value)},timer=setTimeout(()=>finish(null),3000);
  const opening=indexedDB.open('serein-upload-drafts',1);
  opening.onupgradeneeded=()=>{if(!opening.result.objectStoreNames.contains('drafts'))opening.result.createObjectStore('drafts')};
  opening.onerror=()=>finish(null);opening.onblocked=()=>finish(null);
  opening.onsuccess=()=>{db=opening.result;if(settled){db.close();return}try{const tx=db.transaction('drafts',action==='get'?'readonly':'readwrite'),store=tx.objectStore('drafts'),request=action==='put'?store.put(file,key):action==='delete'?store.delete(key):store.get(key);let result;request.onsuccess=()=>{result=request.result};tx.oncomplete=()=>finish(action==='get'?result:true);tx.onerror=tx.onabort=()=>finish(null)}catch{finish(null)}};
 })}
 const labels={draft:'草稿',assigned:'待接收',in_progress:'进行中',blocked:'有阻塞',submitted:'待验收',completed:'已完成',cancelled:'已取消'};
 const eventNames={project_assigned:'归入项目',task_import:'从任务计划导入',ai_result:'执行器回传成果',task_create:'发布任务',edit:'更新任务',accept:'确认接收',block:'报告阻塞',resume:'恢复执行',submit:'提交成果',return:'退回修改',complete:'验收完成',cancel:'取消任务',comment:'评论',due:'即将到期',overdue:'已逾期'};
 const time=n=>n?new Date(n*1000).toLocaleString('zh-CN'):'—';
 const read=(key,fallback)=>{try{return JSON.parse(localStorage.getItem(key)||'null')??fallback}catch{return fallback}};
 const save=(key,value)=>{try{localStorage.setItem(key,JSON.stringify(value));return true}catch{return false}};
 const operation=()=>crypto.randomUUID?crypto.randomUUID():Array.from(crypto.getRandomValues(new Uint8Array(24)),x=>x.toString(16).padStart(2,'0')).join('');
 const table=(headers,rows,empty)=>`<div class="st-table"><table><thead><tr>${headers.map(h=>`<th>${h}</th>`).join('')}</tr></thead><tbody>${rows||`<tr><td colspan="${headers.length}" class="st-empty">${empty}</td></tr>`}</tbody></table></div>`;
 window.SereinTaskWorkspace={icon,create(root,{request,accountID,onDocument,onSaveFile,reauthenticationRequired=()=>false,shellNavigation=false}){
  const q=s=>root.querySelector(s),cache='serein-collaboration:'+accountID;
  let view='tasks',workspaceID='',tab='tasks',scope='mine',state='',search='',sort='updated',offset=0,before=0;
  const preferenceKey=cache+':views';
  let preferences=read(preferenceKey,{});if(!preferences||typeof preferences!=='object'||Array.isArray(preferences))preferences={};
  const viewKey=()=>view==='workspace'?'workspace:'+workspaceID:'tasks';
  function rememberPreferences(){if(view!=='tasks'&&view!=='workspace')return;preferences[viewKey()]={scope,status:state,search,sort,...(view==='tasks'?{workspace:workspaceID}:{})};if(!save(preferenceKey,preferences))message('页面选择尚未保存，可继续操作；请检查本地存储。',true,false)}
  function restorePreferences(){const p=preferences[viewKey()]||{};scope=['mine','responsible','collaborating','published','review','all'].includes(p.scope)?p.scope:view==='workspace'?'all':'mine';state=Object.hasOwn(labels,p.status)?p.status:'';search=typeof p.search==='string'?p.search.slice(0,200):'';sort=['updated','due','priority'].includes(p.sort)?p.sort:'updated';if(view==='tasks')workspaceID=typeof p.workspace==='string'?p.workspace:'';offset=0;before=0}
  let filesLoadedScope='',fileUploaders={},fileType='',fileUploader='',fileFrom='',fileTo='',fileSort='modified_desc',fileScope='current',selectedFiles=new Set(),downloads=new Map(),menu=null,menuTrigger=null;
  let data=null,spaces=read(cache+':spaces',[]),detail=null,detailID='',filePath='',members=[],files=[],filesError='',membersError='',operationError='';
  let alive=true,generation=0,detailGeneration=0,editorGeneration=0,lastRefresh=0,catalogAt=0,refreshing=false,pending=read(cache+':pending',{}),busy=new Set(),controller=null,searchTimer,fileGeneration=0,storageGeneration=0,filesAt=0,filesWorkspace='',filesPath='',fileSearch='',storage=null,storageError='',queue=read(cache+':uploads',[]).map(item=>({...item,file:null,state:['done','oversize','cancelled'].includes(item.state)?item.state:item.sent?'unknown':'failed',error:['done','oversize','cancelled'].includes(item.state)?item.error:item.sent?'上次上传结果尚未确认，请先核对云端；重试需重新选择原文件。':'上次上传未完成，请重新选择原文件。'})),uploadRunning=false;
  root.classList.add('serein-task-root');root.innerHTML=`
   <header class="page-header st-header"><div><p>Serein</p><h1 data-st-title tabindex="-1">我的任务</h1><span data-st-subtitle hidden></span></div><div class="page-header-actions"><button type="button" class="st-button" data-wf-import ${window.SereinWorkflow?'':'hidden'}>导入任务</button><button type="button" class="st-button" data-wf-open ${window.SereinWorkflow?'':'hidden'}>运行归档</button><button type="button" class="st-icon-action" data-st="refresh" aria-label="刷新当前页面" title="刷新">${icon('refresh')}</button><button type="button" class="st-button st-primary" data-st="new">发布任务</button></div></header>
   <div class="st-feedback" role="status" aria-live="polite"><span data-st-status>正在读取任务与工作区…</span><span class="st-freshness" data-st-freshness hidden></span></div>
   <details class="st-error-details" data-st-error-details hidden><summary>详情</summary><p data-st-error-message></p></details>
   <div class="st-recovery" data-st-pending hidden><span>有请求尚未确认结果，输入已保留。</span><button type="button" class="st-button" data-st="recover">恢复待确认请求</button></div>
   <nav class="st-nav" aria-label="Serein 导航" ${shellNavigation?'hidden':''}><button data-st-view="tasks" type="button">我的任务</button><button data-st-view="projects" type="button">${icon('folder')}项目</button><button data-st-view="workspaces" type="button">工作区</button><button data-st-view="notifications" type="button">通知 <span data-st-unread>—</span></button></nav>
   <div class="st-workspace-head" data-st-workspace-head hidden></div><section data-st-pane="tasks">
    <div class="st-filters"><label>任务范围<select data-st-scope><option value="mine">我参与的</option><option value="responsible">我负责的</option><option value="collaborating">我协作的</option><option value="published">我发布的</option><option value="review">待我验收</option><option value="all">工作区全部任务</option></select></label><label data-st-workspace-filter>来源工作区<select data-st-team aria-label="来源工作区"><option value="">全部工作区</option></select></label><label>状态<select data-st-state><option value="">全部状态</option>${Object.entries(labels).map(([k,v])=>`<option value="${k}">${v}</option>`).join('')}</select></label><label class="st-search">搜索<input data-st-search type="search" placeholder="任务标题或说明"></label><label>排序<select data-st-sort><option value="updated">最近更新</option><option value="due">截止时间</option><option value="priority">优先级</option></select></label><span data-st-total>数量待核对</span></div>
    <div data-st-list></div><div class="st-pagination"><button type="button" class="st-button" data-st="previous" hidden>上一页</button><span data-st-page></span><button type="button" class="st-button" data-st="next" hidden>下一页</button></div>
   </section>
   <section data-st-pane="workspaces" hidden><div data-st-spaces></div></section>
   <section data-st-pane="members" hidden><div class="st-section-head"><h2>工作区成员</h2><button type="button" class="st-button st-primary" data-st="add-member">${icon('plus')}添加成员</button></div><p data-st-member-error class="st-error" role="status"></p><div data-st-members></div></section>
   <section data-st-pane="files" hidden>
    <div class="st-section-head st-file-toolbar"><div><h2>文件与成果</h2></div><div class="st-file-actions"><button type="button" class="st-button" data-st="new-directory">${icon('plus')}新建文件夹</button><button type="button" class="st-button" data-st="new-document">${icon('file')}新建文档</button><label class="st-button st-primary st-upload">${icon('upload')}上传文件<input type="file" aria-label="选择上传文件" data-st-upload multiple></label></div></div>
    <div class="st-file-layout"><aside class="st-folder-nav" aria-label="文件夹导航"><h3>文件夹</h3><div data-st-folders></div></aside><div class="st-file-main">
     <div class="st-file-location"><nav data-st-file-path aria-label="文件路径"></nav><label class="st-file-search"><span class="st-sr-only">搜索当前目录</span><input data-st-file-search type="search" placeholder="搜索当前目录"></label></div>
     <div class="st-storage" data-st-storage role="status">正在核对云端容量…</div>
<div class="st-file-filters" data-st-file-filters>
     <label>范围<select data-st-file-filter="scope"><option value="current">当前目录</option><option value="workspace">整个工作区</option></select></label>
     <label>类型<select data-st-file-filter="type"><option value="">全部类型</option><option value="directory">文件夹</option><option value="document">文档</option><option value="image">图片</option><option value="archive">压缩文件</option><option value="other">其他</option></select></label>
     <label>上传人<select data-st-file-filter="uploader"><option value="">全部上传人</option></select></label>
     <label>上传自<input type="date" data-st-file-filter="from"></label><label>至<input type="date" data-st-file-filter="to"></label>
     <label>排序<select data-st-file-filter="sort"><option value="modified_desc">最近修改</option><option value="modified_asc">最早修改</option><option value="uploaded_desc">最近上传</option><option value="uploaded_asc">最早上传</option><option value="name_asc">名称 A–Z</option><option value="name_desc">名称 Z–A</option><option value="size_desc">大小 降序</option><option value="size_asc">大小 升序</option></select></label>
     <button type="button" class="st-link" data-st="file-reset">重置</button><span class="st-note" data-st-file-count></span></div>
     <div class="st-file-batch" data-st-file-batch hidden><strong data-st-file-selected></strong><button type="button" class="st-button" data-st="files-download">下载所选</button><button type="button" class="st-button" data-st="files-move">移动所选</button><button type="button" class="st-button" data-st="files-delete">删除所选</button><button type="button" class="st-link" data-st="files-clear">取消选择</button></div>
          <p role="status"><span data-st-file-error class="st-error"></span><span data-st-file-cache class="st-file-cache" hidden></span></p><details class="st-error-details" data-st-file-error-details hidden><summary>详情</summary><p data-st-file-error-message></p></details><div data-st-files></div><section data-st-downloads class="st-downloads" aria-label="下载记录" hidden></section>
    </div></div><section class="st-upload-panel" data-st-queue hidden aria-label="上传队列"></section>
   </section>
   <section data-st-pane="notifications" hidden><div data-st-notifications></div><div class="st-pagination"><button class="st-button" data-st="notifications-first" type="button">最新通知</button><button class="st-button" data-st="notifications-next" type="button" hidden>更早通知</button></div></section>
   <dialog class="st-drawer" data-st-detail aria-label="任务详情"></dialog>
   <dialog class="st-drawer" data-st-editor aria-label="发布与编辑任务"></dialog>
   <dialog class="st-small-dialog" data-st-manage aria-label="工作区管理"></dialog><dialog class="st-attachment-preview" data-st-preview aria-label="附件预览"></dialog>`;
  const workflow=window.SereinWorkflow?.create(root,{request,accountID,spaces:()=>spaces,currentWorkspace:()=>workspaceID,currentTask:()=>detailID,tasks:()=>data?.tasks||[],refresh:()=>refresh(true)});
  const planning=window.SereinPlanning?.create(root,{request,accountID,openTask,openFiles:async(id,path)=>{navigate('workspace',id,'files');await goFolder(path)},refresh:()=>refresh(true),saveFile:onSaveFile,onRoute:selection=>{view='projects';workspaceID='';title();writeRoute(false)}});
  const ai=window.SereinTaskAI?.create({request,accountID,refreshTask:()=>openTask(detailID),saveFile:saveBlob,message:(text,error)=>message(text,error)});
  const space=()=>spaces.find(w=>w.id===workspaceID);
  const owner=(id=workspaceID)=>spaces.some(w=>w.id===id&&w.owner_id===accountID);
  const message=(text,error=false,contextual=true)=>{if(!alive)return;const dialog=contextual?[...root.querySelectorAll('dialog[open]')].at(-1):null;if(!dialog){q('[data-st-status]').textContent=text;q('[data-st-status]').dataset.error=String(error)}if(dialog){let feedback=dialog.querySelector('[data-st-dialog-feedback]');if(!feedback){feedback=document.createElement('p');feedback.dataset.stDialogFeedback='';feedback.setAttribute('role','status');feedback.className='st-dialog-feedback';(dialog.querySelector('header')||dialog).append(feedback)}feedback.textContent=text;feedback.dataset.error=String(error);if(Object.keys(pending).length){const button=document.createElement('button');button.type='button';button.className='st-button';button.dataset.st='recover';button.textContent='恢复待确认请求';feedback.append(' ',button)}}};
  const freshness=(cached)=>{
   const node=q('[data-st-freshness]');node.hidden=!data;
   if(!data)return;
   const observed=new Date(data.observed_at*1000);
   const stamp=Number.isFinite(observed.getTime())?observed.toLocaleString('zh-CN',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'}):'时间未知';
   node.textContent=(cached?'缓存 · ':'更新于 ')+stamp;
   node.title=(cached?'非实时数据 · ':'最近更新 · ')+time(data.observed_at);
   node.dataset.cached=String(cached);
  };
  const refreshFailure=error=>{
   freshness(true);
   const details=q('[data-st-error-details]');details.hidden=reauthenticationRequired();
   q('[data-st-error-message]').textContent=error.message||String(error);
   message(reauthenticationRequired()?'任务尚未更新':data?'更新失败，可刷新重试':'读取失败，可刷新重试',true,false);
  };
  const pendingUI=()=>{if(alive)q('[data-st-pending]').hidden=!Object.keys(pending).length};
  const persist=()=>{if(!save(cache+':pending',pending))message('本地存储失败，请保留窗口并复制输入。',true);pendingUI()};
  const emitRoute=()=>window.dispatchEvent(new CustomEvent('serein-route-changed',{detail:{view:view==='workspace'?'workspaces':view}}));
  function writeRoute(replace=false){
   if(onDocument)return;
   const params=new URLSearchParams();if(view==='projects'){const p=planning?.selection();if(p?.workspace)params.set('workspace',p.workspace);if(p?.project)params.set('project',p.project);if(p?.tab&&p.tab!=='overview')params.set('view',p.tab)}if(view==='tasks'||view==='workspace'&&tab==='tasks'){if(view==='tasks'&&workspaceID)params.set('workspace',workspaceID);if(scope!==(view==='workspace'?'all':'mine'))params.set('scope',scope);if(state)params.set('status',state);if(search)params.set('search',search);if(sort!=='updated')params.set('sort',sort);if(offset)params.set('offset',String(offset))}else if(view==='workspace'&&tab!=='tasks')params.set('tab',tab);
   if(detailID)params.set('task',detailID);
   const path=view==='workspace'?'workspaces/'+encodeURIComponent(workspaceID):view;
   if(view==='workspace'&&tab==='files'&&filePath)params.set('path',filePath);
   const route='/#serein/'+path+(params.size?'?'+params:'');
   if(location.pathname+location.hash!==route)history[replace?'replaceState':'pushState']({serein:true},'',route);emitRoute();
  }
  function parseRoute(){
   const match=location.hash.match(/^#serein\/(tasks|projects|workspaces|notifications)(?:\/([^?]+))?(?:\?(.*))?$/);if(!match)return;
   const params=new URLSearchParams(match[3]||'');view=match[2]?'workspace':match[1];workspaceID=match[2]?match[2]:params.get('workspace')||'';
   tab=['tasks','members','files'].includes(params.get('tab'))?params.get('tab'):'tasks';restorePreferences();if(view==='tasks'&&params.has('workspace'))workspaceID=params.get('workspace')||'';if(params.has('scope')&&['mine','responsible','collaborating','published','review','all'].includes(params.get('scope')))scope=params.get('scope');if(params.has('status'))state=Object.hasOwn(labels,params.get('status'))?params.get('status'):'';if(params.has('search'))search=params.get('search')||'';if(params.has('sort')&&['updated','due','priority'].includes(params.get('sort')))sort=params.get('sort');offset=Math.max(0,Number(params.get('offset'))||0);detailID=params.get('task')||'';routeEvent=Number(params.get('event'))||0;routeFile=params.get('file')||'';filePath=view==='workspace'&&tab==='files'?(params.get('path')||''):'';
  }
  function title(){q('.st-header').hidden=view==='projects';q('[data-st-status]').hidden=view==='projects';
   const active=space();q('[data-st-title]').textContent=view==='workspace'?(active?.name||'工作区'):({tasks:'我的任务',projects:'项目',workspaces:'工作区',notifications:'通知'}[view]);
   if(view==='workspace')q('[data-st-title]').innerHTML=`<button type="button" class="st-icon-action st-back" data-st-view="workspaces" aria-label="返回所有工作区" title="所有工作区">${icon('chevron')}</button><span>${esc(active?.name||'工作区')}</span>`;
   if(!onDocument)document.title=q('[data-st-title]').textContent+' · Serein · YSerein Cloud';
   q('[data-st-subtitle]').textContent=view==='workspace'?(active?`${active.owner_id===accountID?'Owner':'成员'} · ${active.owner_email} · ${active.state==='archived'?'已归档，历史和现有任务保留':'云工作区'}`:'正在核对工作区访问权。'):'';
   q('[data-st-subtitle]').hidden=view!=='workspace';
   q('[data-st="new"]').textContent=view==='workspaces'?'创建工作区':'发布任务';q('[data-st="new"]').hidden=view==='projects'||view==='notifications'||view==='workspace'&&(tab!=='tasks'||!owner()||active?.state==='archived');
   q('[data-st="new"]').innerHTML=icon('plus')+esc(q('[data-st="new"]').textContent);
   root.querySelectorAll('[data-st-pane]').forEach(node=>node.hidden=node.dataset.stPane!==(view==='workspace'?tab:view));
   root.querySelectorAll('[data-st-view]').forEach(node=>node.setAttribute('aria-current',String(node.dataset.stView===(view==='workspace'?'workspaces':view))));
   q('[data-st-workspace-head]').hidden=view!=='workspace';q('[data-st-workspace-filter]').hidden=view==='workspace';
   if(view==='workspace')q('[data-st-workspace-head]').innerHTML=`<nav class="st-tabs" aria-label="工作区内容">${[['tasks','任务'],['members','成员'],['files','文件']].map(([key,label])=>`<button type="button" data-st-tab="${key}" aria-current="${tab===key}">${label}</button>`).join('')}</nav>${owner()?'<div class="st-space-actions"><button class="st-link" type="button" data-st="rename">修改名称</button><button class="st-link" type="button" data-st="archive">'+(active?.state==='archived'?'恢复工作区':'归档工作区')+'</button></div>':''}`;
   // Workspace tabs belong above all three panels.

   q('[data-st="add-member"]').hidden=!owner();
   const options='<option value="">全部工作区</option>'+spaces.map(w=>`<option value="${esc(w.id)}">${esc(w.name)}</option>`).join('');q('[data-st-team]').innerHTML=options;q('[data-st-team]').value=workspaceID;
   q('[data-st-scope]').value=scope;q('[data-st-state]').value=state;q('[data-st-sort]').value=sort;if(document.activeElement!==q('[data-st-search]'))q('[data-st-search]').value=search;
  }
  function render(){
   title();if(!data)return;
   q('[data-st-unread]').textContent=String(data.unread_count);
   q('[data-st-total]').textContent=filesError&&!spaces.length?'任务范围待核对':`${data.task_count} 项任务`;
   q('[data-st-list]').innerHTML=table(['任务','项目 / 工作区','我的身份','执行者 / 负责人','状态','截止时间 / 优先级','更新'],(data.tasks||[]).map(t=>{
    const me=t.participants.find(p=>p.id===accountID),lead=t.participants.find(p=>p.role==='assignee');return `<tr><td><button class="st-link st-task-title" type="button" data-st-task="${esc(t.id)}">${icon('file')}${esc(t.title)}</button><small class="st-mobile-source"><button class="st-link" type="button" data-st-space="${esc(t.workspace_id)}">${esc(t.workspace_name)}</button></small>${t.needs_reassignment?'<small class="st-error">需重新指派负责人</small>':''}</td><td><button class="st-link" type="button" data-st-space="${esc(t.workspace_id)}">${esc(t.workspace_name)}</button><small>${esc(t.project_name||'未归类')}</small></td><td>${t.owner_id===accountID?'Owner':me?.role==='assignee'?'负责人':me?'协作者':'成员'}</td><td>${t.executor&&t.executor!=="human"?`<strong>${t.executor==="claude"?"Claude":"Codex"}</strong><small>验收：${esc(lead?.display_name||lead?.email)}</small>`:person(lead?.email,lead?.display_name)}</td><td><span class="st-state" data-state="${esc(t.status)}">${labels[t.status]}</span></td><td>${time(t.due_at)}<small><span class="st-priority" data-level="${t.priority}">${['普通','较高','高','紧急'][t.priority]}</span></small></td><td>${time(t.updated_at)}</td></tr>`
   }).join(''),spaces.length?'没有符合条件的任务。可以调整筛选，或进入工作区发布任务。':filesError?'工作区范围尚未完成核对，请刷新重试。':'你尚未加入云工作区。可创建工作区，或由 Owner 添加你的 Cloud 账号。');
   q('[data-st="previous"]').hidden=!offset;q('[data-st="next"]').hidden=!data.next_task_offset;q('[data-st-page]').textContent=data.task_count?`第 ${offset+1}至${Math.min(offset+data.tasks.length,data.task_count)} 项`:'';
   q('[data-st-spaces]').innerHTML=table(['工作区','Owner','我的身份','任务 / 未完成','状态','操作'],spaces.map(w=>`<tr><td><button type="button" class="st-link st-task-title" data-st-space="${esc(w.id)}">${esc(w.name)}</button></td><td>${person(w.owner_email)}</td><td>${w.owner_id===accountID?'Owner':'成员'}</td><td>${w.task_count} / ${w.pending_count}</td><td>${w.state==='archived'?'已归档':'正常'}</td><td><button class="st-icon-action" aria-label="查看 ${esc(w.name)} 的任务" title="查看任务" data-st-space="${esc(w.id)}" type="button"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><path d="m9 5 7 7-7 7"/></svg></button></td></tr>`).join(''),filesError?'工作区尚未完成读取，请刷新重试。':'尚未加入云工作区。创建工作区后即可添加成员和发布任务。');
   q('[data-st-notifications]').innerHTML=(data.notifications||[]).map(n=>`<article class="st-notification ${n.read?'is-read':''}"><div><button class="st-link st-task-title" type="button" data-st-task="${esc(n.task_id)}">${esc(n.title)}</button><p>${esc(eventNames[n.kind]||n.kind)}${n.body?' · '+esc(n.body):''}</p><small><button type="button" class="st-link" data-st-space="${esc(n.team_id)}">${esc(n.workspace_name)}</button> · ${time(n.created_at)} · ${n.read?'已读':'未读'}</small></div>${n.read?'':`<button type="button" class="st-button" data-st-read="${n.id}">标为已读</button>`}</article>`).join('')||'<p class="st-empty">没有任务通知。</p>';
   q('[data-st="notifications-next"]').hidden=!data.next_notification_id;
   if(queue.length)renderQueue();
   if(detail&&q('[data-st-detail]').open){const live=data.tasks.find(t=>t.id===detailID);const marker=q('[data-st-detail-update]');if(marker&&live&&live.revision!==detail.task.revision)marker.hidden=false}
  }
  async function loadCatalog(signal,epoch=generation){const result=await request('/workspaces',{signal,timeoutMs:18000});if(!alive||epoch!==generation||signal?.aborted)return;if(!Array.isArray(result.workspaces))throw Error('工作区目录响应不完整，请重试。');spaces=result.workspaces;filesError=result.files_error||'';save(cache+':spaces',spaces);catalogAt=Date.now();}
  function clearUnauthorized(){
   controller?.abort();generation++;refreshing=false;data=null;freshness(true);q('[data-st-error-details]').hidden=true;spaces=[];catalogAt=0;save(cache+':spaces',[]);save(cache+':snapshot',null);
   q('[data-st-list]').textContent='访问权已改变，请重新登录后重试。';q('[data-st-spaces]').replaceChildren();q('[data-st-notifications]').replaceChildren();q('[data-st-unread]').textContent='—';closeDialog(q('[data-st-detail]'));message('访问权已改变，请重新登录后重试。',true,false);
  }
  async function refresh(catalog=false){
   if(!alive)return;if(view==='projects'){const params=new URLSearchParams(location.hash.split('?')[1]||'');await planning?.show(!onDocument?{workspace:params.get('workspace')||'',project:params.get('project')||'',tab:params.get('view')||'overview'}:undefined);title();return}planning?.hide();controller?.abort();controller=new AbortController();const ownController=controller,epoch=++generation;refreshing=true;let taskReady=false;
   const current=()=>alive&&epoch===generation&&!ownController.signal.aborted;
   const showFresh=()=>{if(!current()||!taskReady)return;render();freshness(false);q('[data-st-error-details]').hidden=true;message([operationError,filesError].filter(Boolean).join('；'),!!operationError||!!filesError,false)};
   let catalogJob=Promise.resolve();
   if(catalog||!catalogAt||Date.now()-catalogAt>60000){
    filesError='正在核对工作区目录…';if(data)render();
    // Start both independent reads now. A slow document dependency must not
    // prevent the task snapshot from being requested or rendered.
    catalogJob=loadCatalog(ownController.signal,epoch).catch(error=>{
     if(!current())return;
     if([401,403].includes(error.status)){clearUnauthorized();return}
     filesError='工作区目录暂未更新，可重试';if(data)render();
    }).then(showFresh);
   }
   try{
    const params=new URLSearchParams({team:workspaceID,scope,status:state,search,sort,offset:String(offset),before_notification:String(before)});
    const result=await request('/workspace?'+params,{signal:ownController.signal,timeoutMs:15000});if(!current())return;
    if(result.account_id!==accountID)throw Error('登录账号已改变，请重新打开工作区');data=result;lastRefresh=Date.now();save(cache+':snapshot',{data,at:lastRefresh});taskReady=true;showFresh();
    // Each dependent panel owns its error feedback; member/file failures do not
    // turn a successful task refresh into a stale-task warning.
    if(view==='workspace'&&tab==='members')await loadMembers().catch(()=>{});if(view==='workspace'&&tab==='files')await loadFiles();
   }catch(error){if(!current())return;
    if([401,403].includes(error.status)){clearUnauthorized();return}
    if(error.status===404&&workspaceID){workspaceID='';view='tasks';offset=0;detailID='';closeDialog(q('[data-st-detail]'));writeRoute(true);catalogAt=0;await refresh(true);return}
    refreshFailure(error);
   }finally{await catalogJob;if(epoch===generation)refreshing=false}
  }
  function closeDialog(dialog){if(dialog.open)dialog.close()}
  function showDialog(dialog){dialog.querySelector('[data-st-dialog-feedback]')?.remove();if(!dialog.open)dialog.showModal()}
  function checkResult(result,entry){if(result?.operation_id!==entry.key||entry.path.startsWith('/tasks')&&(!result.task_id||(!Number.isSafeInteger(result.revision)||result.revision<1))||entry.path.startsWith('/workspaces')&&!result.workspace?.id||entry.path.endsWith('/directory')&&(typeof result.path!=='string'||!result.path))throw Error('服务回执不完整，结果尚未确认，请恢复原请求。')}
  async function send(path,body,form,label,feedback=message){
   const channel=path;if(busy.has(channel))return;const key=form?.dataset.stOperation||operation();if(form){form.dataset.stOperation=key;if(form.dataset.stForm==='task')draft(form)}
   if(pending[key]&&JSON.stringify(pending[key].body)!==JSON.stringify(body)){feedback('上次请求的结果尚未确认，请先恢复原请求；当前草稿已保留。',true);return}
   const entry={path,body,key,label};pending[key]=entry;persist();busy.add(channel);form?.setAttribute('aria-busy','true');operationError='';feedback('请求已发出，正在等待服务确认…');
   try{const result=await request(path,{method:'POST',body:JSON.stringify(body),headers:{'Idempotency-Key':key},timeoutMs:20000});checkResult(result,entry);if(!alive)return;delete pending[key];persist();if(form)delete form.dataset.stOperation;feedback(label+'，服务已确认。');return result}
   catch(error){if(!alive)return;if(error.status>=400&&error.status<500){delete pending[key];persist();if(form)delete form.dataset.stOperation}operationError=(error.message||String(error))+'；输入已保留。'+(!error.status?'结果尚未确认，可恢复相同请求。':'');feedback(operationError,true)}
   finally{busy.delete(channel);form?.removeAttribute('aria-busy')}
  }
  function bindRecovered(result,entry){
   if(entry.path.endsWith('/file-action')){selectedFiles.delete(entry.body.path);const form=q('[data-st-form=file-operation]');if(form&&form.dataset.workspace===workspaceID){form._files=(form._files||[]).filter(f=>f.path!==entry.body.path);if(!form._files.length)closeDialog(q('[data-st-manage]'))}}
   if(entry.path.endsWith('/comment_edit')){const key=cache+':event-edit:'+entry.body.event_id;if(read(key,null)===entry.body.body)save(key,null);const form=q('[data-st-form=event-edit]');if(form&&Number(form.dataset.eventId)===entry.body.event_id&&form.dataset.stOperation===entry.key){delete form.dataset.stOperation;if(form.elements.body.value===entry.body.body)closeDialog(q('[data-st-manage]'))}}

   const p=memberPicker;if(p&&entry.path==='/workspaces/'+encodeURIComponent(p.workspace)+'/members'){for(const [id,item] of p.selected)if(item.email===entry.body.email){item.state='done';item.error='';p.results.set(id,item);p.selected.delete(id);for(const c of p.candidates)if(c.email===item.email)c.existing=true}renderMemberCandidates()}

   const source=[...root.querySelectorAll('[data-st-operation]')].find(n=>n.dataset.stOperation===entry.key);
   if(result.workspace&&source){delete source.dataset.stOperation;const current=Object.fromEntries(new FormData(source));if(Object.keys(entry.body).every(key=>String(entry.body[key])===String(current[key])))closeDialog(q('[data-st-manage]'))}
   const action=entry.path.match(/^\/tasks\/([^/]+)\/(comment|submit|block|return)$/);if(action){const draftKey=cache+(action[2]==='comment'?':comment:'+action[1]:':action:'+action[1]+':'+action[2]);const saved=read(draftKey,'');if((typeof saved==='string'?saved:saved?.body)===entry.body.body&&(saved?.replyTo?.id||0)===(entry.body.reply_to_event_id||0)&&(typeof saved==='string'?'':saved?.mention||'')===(entry.body.mentions?.[0]||''))save(draftKey,'');clearSentAttachments(action[1],action[2],entry.body.attachment_ids);const structured=cache+':action:'+action[1]+':'+action[2],draft=read(structured,null);if(draft&&typeof draft==='object'){let sent=draft.body||'';if(draft.delivery_url)sent+='\n\n外部交付\n文件：'+draft.delivery_name+'\n大小：'+draft.delivery_size+'\n链接：'+draft.delivery_url;if(sent===entry.body.body)save(structured,'')}}
   if(!result.task_id||!entry.body.workspace_id)return;const form=q('[data-st-form="task"]');if(form?.dataset.stOperation===entry.key){delete form.dataset.stOperation;form.dataset.taskId=result.task_id;form.dataset.revision=result.revision;form.querySelector('[type=submit]').textContent='保存修改';q('[data-st-editor] h2').textContent='继续编辑任务';q('[data-st=editor-refresh]').hidden=false}const key=cache+':draft:'+entry.body.workspace_id,draft=read(key,null);if(draft){draft.id=result.task_id;draft.revision=result.revision;delete draft.operation_id;save(key,draft)}}
  async function recover(){for(const entry of Object.values(pending)){try{const result=await request(entry.path,{method:'POST',body:JSON.stringify(entry.body),headers:{'Idempotency-Key':entry.key},timeoutMs:20000});checkResult(result,entry);if(!alive)return;bindRecovered(result,entry);delete pending[entry.key];persist()}catch(error){if(error.status>=400&&error.status<500){delete pending[entry.key];persist()}message((error.message||String(error))+'；草稿已保留。',true);return}}operationError='';await refresh(true);if(detailID&&q('[data-st-detail]').open)await openTask(detailID);message('待确认请求已恢复，草稿仍可继续编辑。')}
  function navigate(next,id='',nextTab='tasks',replace=false){rememberPreferences();closeDialog(q('[data-st-detail]'));detailID='';view=next;workspaceID=id;tab=nextTab;restorePreferences();filePath='';fileSearch='';writeRoute(replace);title();refresh(true);q('[data-st-title]').tabIndex=-1;q('[data-st-title]').focus({preventScroll:true});root.scrollIntoView({block:'start'})}
  async function loadMembers(id=workspaceID){const epoch=id;try{const result=await request('/workspaces/'+encodeURIComponent(id)+'/members',{timeoutMs:18000});if(!alive)return;if(workspaceID!==epoch&&view==='workspace')return;members=result.members;membersError=result.files_error||'';renderMembers();return members}catch(error){if(alive){membersError=error.message||String(error);q('[data-st-member-error]').textContent=membersError}throw error}}
  function renderMembers(){
   q('[data-st-member-error]').textContent=membersError;
   q('[data-st-members]').innerHTML=table(['账号','身份','文件权限','共享状态','操作'],members.map(m=>{
    const isOwner=m.id===space()?.owner_id;
    const status=!m.active&&m.file_status==='revoking'?'任务访问已撤销，文件共享待确认':!m.active&&m.file_status==='granting'?'共享待确认':m.file_status==='revoked'?'已移出':m.active?'正常':'账号已停用';
    const tone=status==='正常'?'active':['revoking','granting'].includes(m.file_status)?'pending':'inactive';
    return `<tr><td>${person(m.email,m.display_name)}</td><td><span class="st-role ${isOwner?'is-owner':''}">${isOwner?'Owner':'成员'}</span></td><td><span class="st-permission">${icon(m.permission==='write'?'unlock':'lock')}${m.permission==='write'?'可读写':'只读'}</span></td><td><span class="st-member-state" data-state="${tone}">${status}</span></td><td>${owner()&&m.id!==accountID?`<button class="st-icon-action" type="button" data-st-permission="${esc(m.id)}" aria-label="调整权限 ${esc(m.email)}" title="调整权限">${icon('adjust')}</button> <button class="st-icon-action" type="button" data-st-remove="${esc(m.id)}" aria-label="${m.file_status==='revoking'?'重试移出':'移出'} ${esc(m.email)}" title="${m.file_status==='revoking'?'重试移出':'移出'}">${icon('remove')}</button>`:'—'}</td></tr>`;
   }).join(''),'暂无成员。');
  }
  function goFolder(path){filePath=path;fileScope='current';selectedFiles.clear();q('[data-st-file-filter=scope]').value='current';fileSearch='';q('[data-st-file-search]').value='';writeRoute();return loadFiles()}
  async function loadFiles(){
   const id=workspaceID,path=filePath,scope=fileScope,epoch=++fileGeneration;
   if(filesWorkspace!==id||filesPath!==path||filesLoadedScope!==scope){q('[data-st-file-count]').textContent='数量待核对';q('[data-st-files]').innerHTML='<p class="st-empty">正在读取当前目录…</p>';q('[data-st-file-error]').textContent='';q('[data-st-file-cache]').hidden=true;q('[data-st-file-error-details]').hidden=true;storage=null;storageError='';q('[data-st-folders]').innerHTML=`<button type="button" class="st-folder-item" data-st-folder="">${icon('folder')}根目录</button>${path?`<button type="button" class="st-folder-item" data-st-folder="${esc(path.split('/').slice(0,-1).join('/'))}">${icon('chevron')}返回上一级</button>`:''}`;renderFileLocation();renderStorage()}
   const capacity=loadStorage(id,path);
   try{const result=await request('/workspaces/'+encodeURIComponent(id)+'/files?path='+encodeURIComponent(scope==='workspace'?'':path)+(scope==='workspace'?'&recursive=1':''),{timeoutMs:18000});if(!alive||workspaceID!==id||filePath!==path||epoch!==fileGeneration)return;files=result.files;fileTitles=result.display_names||{};fileUploaders=result.uploaders||{};selectedFiles=new Set([...selectedFiles].filter(p=>files.some(f=>f.path===p)));restoreFileFilters();filesWorkspace=id;filesPath=path;filesLoadedScope=scope;filesAt=Date.now();renderFiles();if(routeFile){const row=[...root.querySelectorAll('[data-st-file-row]')].find(n=>n.dataset.stFileRow===routeFile);if(row){row.tabIndex=-1;row.focus();row.scrollIntoView({block:'center'})}routeFile=''};q('[data-st-file-error]').textContent='';q('[data-st-file-cache]').hidden=true;q('[data-st-file-error-details]').hidden=true;}
   catch(error){if(!alive||workspaceID!==id||filePath!==path||epoch!==fileGeneration)return;const same=filesWorkspace===id&&filesPath===path&&filesLoadedScope===scope;if(!same)q('[data-st-files]').innerHTML='<p class="st-empty">当前目录暂未读取，可刷新重试或返回上一级。</p>';q('[data-st-file-error]').textContent='目录更新失败，可刷新重试';const cached=q('[data-st-file-cache]');cached.hidden=!same;cached.textContent=same?'缓存 · '+new Date(filesAt).toLocaleTimeString('zh-CN',{hour:'2-digit',minute:'2-digit'}):'';cached.title='非实时目录 · '+new Date(filesAt).toLocaleString('zh-CN');q('[data-st-file-error-details]').hidden=false;q('[data-st-file-error-message]').textContent=error.message||String(error)}
   await capacity;
  }
  async function loadStorage(id=workspaceID,path=filePath){const epoch=++storageGeneration;try{const value=await request('/workspaces/'+encodeURIComponent(id)+'/storage?path='+encodeURIComponent(path),{timeoutMs:18000});if(!alive||epoch!==storageGeneration||workspaceID!==id||filePath!==path)return;storage=value;storageError=''}catch(error){if(!alive||epoch!==storageGeneration||workspaceID!==id||filePath!==path)return;storage=null;storageError=error.message||String(error)}renderStorage()}
  function renderStorage(){const box=q('[data-st-storage]');if(!storage){box.innerHTML=`${icon('folder')}<span>${storageError?'容量暂未取得；文件操作仍由云端校验，可刷新重试。':'正在核对云端容量…'}</span>`;return}const available=storage.available_bytes;box.innerHTML=`<span class="st-workspace-budget">工作区 <strong>${size(storage.workspace_bytes)} / ${Number.isFinite(storage.workspace_limit_bytes)?new Intl.NumberFormat('zh-CN',{maximumFractionDigits:2}).format(storage.workspace_limit_bytes/1073741824)+' GiB':'待核对'}</strong>${Number.isFinite(storage.workspace_bytes)&&storage.workspace_bytes>=0&&Number.isFinite(storage.workspace_limit_bytes)&&storage.workspace_limit_bytes>0?`<meter min="0" max="${storage.workspace_limit_bytes}" value="${Math.min(storage.workspace_bytes,storage.workspace_limit_bytes)}" aria-label="工作区容量"></meter>`:''}</span><span>${Number.isFinite(available)&&available>=0?'云端剩余 '+size(available):'云端总配额由文件服务校验'}</span>${storage.task_path?`<span class="st-task-budget">本任务 <strong>${size(storage.task_bytes)} / 50 MB</strong><meter min="0" max="50000000" value="${Math.min(storage.task_bytes||0,MAX_FILE_BYTES)}" aria-label="任务附件占用"></meter></span>`:''}<span class="st-storage-rule">单文件 最多  50 MB · 任务累计 最多  50 MB，超出请另行交付</span>`}
  function renderFileLocation(){const parts=filePath?filePath.split('/'):[];q('[data-st-file-path]').innerHTML=`<button type="button" class="st-link" data-st-folder="">${icon('folder')}${esc(space()?.name||'工作区')}</button>`+parts.map((part,i)=>`${icon('chevron')}<button type="button" class="st-link" data-st-folder="${esc(parts.slice(0,i+1).join('/'))}" ${i===parts.length-1?'aria-current="location"':''}>${esc(fileTitles[part]||(part.startsWith('任务-stk_')?'任务文件夹':part))}</button>`).join('')}
  function fileGroup(f){if(f.directory)return 'directory';const ext=f.name.split('.').at(-1).toLowerCase();return /^(png|jpg|jpeg|gif|webp|svg|bmp)$/.test(ext)?'image':/^(zip|rar|7z|tar|gz|xz)$/.test(ext)?'archive':/^(md|txt|pdf|docx?|xlsx?|csv|pptx?|json|yaml|yml)$/.test(ext)?'document':'other'}
  function fileLabel(f){return fileTitles[f.path]||(data?.tasks||[]).find(t=>taskDirectory(t.id)===f.path)?.title||(f.name.startsWith('任务-stk_')?'任务文件夹':f.name)}
  function fileFilterKey(){return cache+':file-filters:'+workspaceID}
  function rememberFileFilters(){save(fileFilterKey(),{type:fileType,uploader:fileUploader,from:fileFrom,to:fileTo,sort:fileSort})}
  function restoreFileFilters(){const p=read(fileFilterKey(),{});fileType=p.type||'';fileUploader=p.uploader||'';fileFrom=p.from||'';fileTo=p.to||'';fileSort=p.sort||'modified_desc';for(const [k,v] of Object.entries({type:fileType,from:fileFrom,to:fileTo,sort:fileSort}))q('[data-st-file-filter='+k+']').value=v}
  function visibleFiles(){const first=new Date(fileFrom+'T00:00:00').getTime()/1000,last=new Date(fileTo+'T23:59:59').getTime()/1000;
   return files.filter(f=>(fileLabel(f).toLocaleLowerCase().includes(fileSearch.toLocaleLowerCase())||f.path.toLocaleLowerCase().includes(fileSearch.toLocaleLowerCase()))&&(!fileType||fileGroup(f)===fileType)&&(!fileUploader||f.uploaded_by===fileUploader)&&(!fileFrom||f.uploaded_at>=first)&&(!fileTo||f.uploaded_at&&f.uploaded_at<=last)).sort((a,b)=>{const [field,dir]=fileSort.split('_'),key=field==='name'?'name':field==='uploaded'?'uploaded_at':field==='modified'?'modified_at':'size';const missing=!a[key]-!b[key];if(field!=='name'&&field!=='size'&&missing)return missing;const n=field==='name'?fileLabel(a).localeCompare(fileLabel(b),'zh-CN',{numeric:true}):(a[key]||0)-(b[key]||0);return Number(b.directory)-Number(a.directory)||(dir==='desc'?-n:n)||a.path.localeCompare(b.path)})
  }
  function renderFiles(){
   if(filesWorkspace!==workspaceID||filesPath!==filePath||filesLoadedScope!==fileScope){q('[data-st-files]').innerHTML='<p class="st-empty">当前范围尚未取得文件，可刷新重试或返回原目录。</p>';q('[data-st-file-count]').textContent='数量待核对';return}
   renderFileLocation();const visible=visibleFiles();
   const uploaders=q('[data-st-file-filter=uploader]');uploaders.innerHTML='<option value="">全部上传人</option>'+Object.entries(fileUploaders).map(([id,label])=>`<option value="${esc(id)}">${esc(label)}</option>`).join('');uploaders.value=fileUploader;
   q('[data-st-file-count]').textContent=`${visible.length} / ${files.length} 项`;
   q('[data-st-file-batch]').hidden=!selectedFiles.size;q('[data-st-file-selected]').textContent=`已选择 ${selectedFiles.size} 项`;
   q('[data-st-files]').innerHTML=table([`<input type="checkbox" data-st-file-select-all aria-label="选择当前筛选结果" ${visible.length&&visible.every(f=>selectedFiles.has(f.path))?'checked':''}>`,'名称','类型','大小','上传人','上传时间','修改时间','操作'],visible.map(f=>`<tr data-st-file-row="${esc(f.path)}"><td><input type="checkbox" data-st-file-select="${esc(f.path)}" aria-label="选择 ${esc(fileLabel(f))}" ${selectedFiles.has(f.path)?'checked':''}></td><td><div class="st-file-name"><span class="st-file-icon ${f.directory?'is-folder':''}">${icon(f.directory?'folder':'file')}</span><div>${f.directory?`<button type="button" class="st-link" data-st-folder="${esc(f.path)}">${esc(fileLabel(f))}</button>`:`<button type="button" class="st-link" data-st-file-info="${esc(f.path)}">${esc(fileLabel(f))}</button>`}${fileScope==='workspace'?`<small>${esc(f.path.split('/').slice(0,-1).join('/')||'根目录')}</small>`:''}<span class="st-file-transfer" data-st-file-transfer="${esc(f.path)}"></span></div></div></td><td>${f.directory?'文件夹':esc(f.name.split('.').length>1?f.name.split('.').at(-1).toUpperCase():'文件')}</td><td class="st-number">${f.directory?'—':size(f.size)}</td><td>${esc(fileUploaders[f.uploaded_by]||'—')}</td><td>${time(f.uploaded_at)}</td><td>${time(f.modified_at)}</td><td><div class="st-file-row-actions">${!f.directory?`<button type="button" class="st-icon-action" data-st-file-download="${esc(f.path)}" aria-label="下载 ${esc(fileLabel(f))}" title="下载">${icon('download')}</button>`:''}<button type="button" class="st-icon-action" data-st-file-more="${esc(f.path)}" aria-label="${esc(fileLabel(f))}的更多操作" title="更多操作">${icon('more')}</button></div></td></tr>`).join(''),fileSearch||fileType||fileFrom||fileTo||fileUploader?'没有符合筛选条件的文件，可调整条件或重置。':'此目录还没有内容，可新建文件夹、文档或上传文件。');
   q('[data-st-folders]').innerHTML=`<button type="button" class="st-folder-item" data-st-folder="">${icon('folder')}根目录</button>`+(filePath?`<button type="button" class="st-folder-item" data-st-folder="${esc(filePath.split('/').slice(0,-1).join('/'))}">${icon('chevron')}返回上一级</button>`:'')+files.filter(f=>f.directory&&f.path.split('/').slice(0,-1).join('/')===filePath).map(f=>`<button type="button" class="st-folder-item" data-st-folder="${esc(f.path)}">${icon('folder')}<span>${esc(fileLabel(f))}</span></button>`).join('');renderDownloads();
  }
  function fileDialog(kind){const box=q('[data-st-manage]');box.innerHTML=`<header class="st-section-head"><h2>${kind==='directory'?'新建文件夹':'新建文档'}</h2><button type="button" class="st-icon-action" data-st="close-manage" aria-label="关闭">${icon('close')}</button></header><form data-st-form="file-create" data-kind="${kind}" data-workspace="${esc(workspaceID)}" data-path="${esc(filePath)}"><p class="st-note">位置：${esc(space()?.name)} / ${esc(filePath||'根目录')}</p><label>名称<input name="name" required maxlength="160" placeholder="${kind==='directory'?'文件夹名称':'文档名称.md'}"></label>${kind==='document'?'<label>文档内容<textarea name="content" rows="7" placeholder="使用 Markdown 记录内容"></textarea></label>':''}<button type="submit" class="st-button st-primary">${icon('plus')}创建${kind==='directory'?'文件夹':'文档'}</button></form>`;showDialog(box);box.querySelector('input').focus()}
  async function queueFiles(selected,id=workspaceID,path=filePath,generated=false){for(const file of selected){const root=path.split('/')[0],taskID=root.startsWith('任务-stk_')?root.slice(3):'';const item={key:operation(),file:file.size>MAX_FILE_BYTES?null:file,generated,name:file.name,size:file.size,workspace:id,path,workspaceName:spaces.find(w=>w.id===id)?.name||'工作区',taskID,state:file.size>MAX_FILE_BYTES?'oversize':'queued',error:file.size>MAX_FILE_BYTES?'超过 50 MB，请登记外部交付。':''};if(generated&&item.file)item.draftSaved=!!await uploadDraft('put',cache+':'+item.key,item.file);queue.push(item)}if(!alive){save(cache+':uploads',queue.map(({file,controller,...item})=>item));return}renderQueue();runQueue()}
  function renderQueue(){const durable=queue.map(({file,controller,...item})=>item),saved=save(cache+':uploads',durable);const box=q('[data-st-queue]');box.hidden=!queue.length;if(!queue.length)return;const statuses={queued:'等待上传',uploading:'正在上传',done:'云端已确认',failed:'未完成',unknown:'结果待核对',oversize:'另行交付',cancelled:'已取消'};box.innerHTML=`<header class="st-section-head"><div><h3>上传队列 <span class="st-note">${queue.length} 个文件 · ${size(queue.reduce((n,item)=>n+item.size,0))}</span></h3><p class="st-note">${saved?'按文件处理；成功、失败和结果待核对分别保留。':'上传记录暂时无法保存，请保持此页面并保留原文件。'}</p></div><button type="button" class="st-link" data-st="clear-uploads">清除已结束记录</button></header>`+queue.map(item=>`<div class="st-upload-row" data-state="${item.state}"><span class="st-file-icon">${icon(item.state==='done'?'check':'file')}</span><div class="st-upload-info"><strong>${esc(item.name)}</strong><small>${esc(item.workspaceName)} / ${esc(item.path.split('/').map(part=>fileTitles[part]||(part.startsWith('任务-stk_')?'任务文件夹':part)).join('/')||'根目录')} · ${size(item.size)}</small>${item.error?`<p>${esc(item.error)}</p>`:''}${item.generated&&item.file&&!item.draftSaved?'<p>正文暂未保存为本地草稿，关闭前请先保存到本地。</p>':''}${item.state==='uploading'?'<progress aria-label="正在传输"></progress>':''}</div><span class="st-upload-state">${statuses[item.state]}</span><div class="st-upload-actions">${['queued','uploading'].includes(item.state)?`<button type="button" class="st-icon-action" data-st-cancel-upload="${item.key}" aria-label="取消上传 ${esc(item.name)}">${icon('close')}</button>`:''}${item.file&&['failed','unknown'].includes(item.state)?`<button type="button" class="st-link" data-st-retry-upload="${item.key}">重试</button>`:''}${!item.file&&['failed','unknown'].includes(item.state)?`<button type="button" class="st-link" data-st-reselect-upload="${item.key}">重新选择文件</button>`:''}${['failed','unknown'].includes(item.state)?`<button type="button" class="st-icon-action" data-st-dismiss-upload="${item.key}" aria-label="关闭 ${esc(item.name)} 的上传记录">${icon('close')}</button>`:''}${item.file&&item.generated?`<button type="button" class="st-link" data-st-save-upload="${item.key}">保存到本地</button>`:''}${item.state==='unknown'?`<button type="button" class="st-link" data-st-check-upload="${item.key}">核对云端</button>`:''}${['oversize','failed'].includes(item.state)&&item.taskID?`<button type="button" class="st-link" data-st-delivery="${esc(item.taskID)}">登记外部交付</button>`:''}</div></div>`).join('')}
  async function runQueue(){if(uploadRunning)return;uploadRunning=true;try{for(const item of queue){if(!alive)break;if(item.state!=='queued')continue;item.state='uploading';item.sent=false;item.controller=new AbortController();renderQueue();try{const result=await request('/workspaces/'+encodeURIComponent(item.workspace)+'/files?path='+encodeURIComponent(item.path),{signal:item.controller.signal,timeoutMs:18000});if(!alive)break;const existing=result.files.find(f=>f.name===item.name);if(existing?.directory)throw Error('同名文件夹已存在，请更改文件名称');if(existing&&!confirm('覆盖 '+item.workspaceName+' / '+(item.path?item.path+'/':'')+item.name+'？原版本由文件服务保留。')){item.state='cancelled';if(!item.generated)item.file=null;continue}item.sent=true;const uploaded=await request('/workspaces/'+encodeURIComponent(item.workspace)+'/file?path='+encodeURIComponent((item.path?item.path+'/':'')+item.name),{method:'PUT',body:item.file,signal:item.controller.signal,headers:{'Content-Type':'application/octet-stream',...(existing?{'If-Match':existing.etag}:{'If-None-Match':'*'})},timeoutMs:90000});if(typeof uploaded?.etag!=='string'||!uploaded.etag)throw Error('文件回执不完整，请核对云端结果');item.state='done';item.error='';item.file=null;if(item.generated){uploadDraft('delete',cache+':'+item.key);item.draftSaved=false}if(alive&&workspaceID===item.workspace&&filePath===item.path)await loadFiles()}
    catch(error){item.state=!item.sent||error.status>=400&&error.status<500&&![409,412].includes(error.status)?'failed':'unknown';item.error=(error.message||String(error))+(item.state==='unknown'?'；可能已写入，请先核对云端再决定重试。':'；内容保留在当前队列，可重试或登记外部交付。')}
    finally{delete item.controller;if(alive)renderQueue()}}
   }finally{uploadRunning=false;if(alive)renderQueue()}}
  function deliveryFields(previous={}){return `<details class="st-delivery-fields" ${previous.delivery_url?'open':''}><summary>${icon('link')}附加外部交付（超过 50 MB）</summary><div class="st-form-grid"><label>交付文件名称<input name="delivery_name" maxlength="160" value="${esc(previous.delivery_name)}"></label><label>文件大小<input name="delivery_size" maxlength="40" placeholder="例如 125 MB" value="${esc(previous.delivery_size)}"></label></div><label>交付链接<input name="delivery_url" type="url" placeholder="https://" value="${esc(previous.delivery_url)}"></label><p class="st-note">仅登记交付信息，不代表文件已由平台上传或验收。请确认接收人具备访问权限。</p></details>`}
  function externalForm(){const key=cache+':action:'+detailID+':comment',stored=read(key,{}),previous=typeof stored==='string'?{body:stored}:stored;q('[data-st-action-form]').innerHTML=`<form data-st-form="action" data-action="comment"><label>交付说明<textarea name="body" required rows="3" maxlength="3500">${esc(previous.body)}</textarea></label>${deliveryFields({...previous,delivery_url:previous.delivery_url||' '})}<button class="st-button st-primary" type="submit">登记交付</button><button class="st-button" type="button" data-st="cancel-action">取消</button></form>`;q('[name=delivery_url]').value=previous.delivery_url||'';attachPending(q('[data-st-form=action]'),'/tasks/'+detailID+'/comment');q('[data-st-action-form] textarea').focus()}
  async function openTask(id,earlier=0){if(!earlier)clearFileURLs();const epoch=++detailGeneration;detailID=id;try{
   const result=await request('/tasks/'+encodeURIComponent(id)+(earlier?'?before='+earlier:''),{timeoutMs:15000});if(!alive||detailID!==id||epoch!==detailGeneration)return false;
   if(earlier&&detail?.task.id===id){const known=new Set(detail.events.map(e=>e.id)),added=result.events.filter(e=>!known.has(e.id));detail.events.push(...added);detail.next_event_id=result.next_event_id;q('[data-st-events]').insertAdjacentHTML('beforeend',renderEvents(added));q('[data-st=events-earlier]').hidden=!detail.next_event_id;if(result.task.revision!==detail.task.revision)q('[data-st-detail-update]').hidden=false;loadThumbnails(id,epoch);return true}
   detail=result;operationError='';renderDetail();showDialog(q('[data-st-detail]'));q('[data-st-detail] h2').focus({preventScroll:true});writeRoute(true);
   await markTaskRead(id,Math.max(0,...result.events.map(e=>e.id)));if(routeEvent){const target=routeEvent;routeEvent=0;await jumpEvent(target)}return true;
  }catch(error){if(!alive||epoch!==detailGeneration)return false;if([401,403,404].includes(error.status))closeDialog(q('[data-st-detail]'));operationError=error.message||String(error);message(operationError,true);return false}}
  function commentDraft(id=detailID){const value=read(cache+':comment:'+id,'');return typeof value==='string'?{body:value,mention:'',replyTo:null}:value&&typeof value==='object'?value:{body:'',mention:'',replyTo:null}}
  function saveCommentDraft(){const form=q('[data-st-form=comment]');if(!form)return;save(cache+':comment:'+detailID,{...commentDraft(),body:form.elements.body.value,mention:form.elements.mention.value})}
  const replyQuote=(reply,composer=false)=>reply?`<blockquote class="st-reply-quote"><div><small>回复 ${esc(reply.actor_display_name||reply.actor_email||'成员')}</small>${composer?'<button type="button" class="st-link" data-st="cancel-reply">取消回复</button>':''}</div><p>${esc((reply.body||'附件或任务记录').slice(0,240))}</p></blockquote>`:'';
  function canComment(){return typeof detail.can_comment==='boolean'?detail.can_comment:detail.task.owner_id===accountID||detail.task.participants.some(p=>p.id===accountID)}
  function renderEvents(events){return events.map(e=>`<li data-st-event="${e.id}" tabindex="-1"><div class="st-event-heading"><strong>${esc(eventNames[e.kind]||e.kind)}${e.pinned?' · 置顶':''}</strong><span class="st-event-tools">${canComment()&&!e.withdrawn?`<button type="button" class="st-icon-action" data-st-reply="${e.id}" aria-label="回复此记录" title="回复">${icon('link')}</button>`:''}<button type="button" class="st-icon-action" data-st-event-more="${e.id}" aria-label="记录的更多操作" title="更多操作">${icon('more')}</button></span></div><small>${['due','overdue'].includes(e.kind)?'自动提醒':esc(e.actor_display_name||e.actor_email)} · ${time(e.created_at)}${e.edited_at?' · 已编辑':''}</small>${e.withdrawn?'<p class="st-note">此评论已撤回</p>':`${replyQuote(e.reply_to)}${e.body?`<p>${linked(e.body)}</p>`:''}${attachmentCards(e.attachments)}<div class="st-reactions">${(e.reactions||[]).map(r=>`<button type="button" class="st-reaction ${r.mine?'is-mine':''}" data-st-react="${e.id}" data-reaction="${esc(r.key)}" aria-pressed="${!!r.mine}" aria-label="${esc(reactionLabels[r.key]||r.key)} ${r.count} 人回应">${reactionLabels[r.key]||esc(r.key)} ${r.count}</button>`).join('')}</div>`}</li>`).join('')}
  function noticesChanged(){window.dispatchEvent(new Event('serein-task-notices-changed'))}
  async function markTaskRead(id,through){
   if(!Number.isSafeInteger(through)||through<=0)return;
   const path='/tasks/'+encodeURIComponent(id)+'/read',body={through_event_id:through},previous=Object.values(pending).find(e=>e.path===path&&e.body.through_event_id===through),form=previous?{dataset:{stOperation:previous.key},setAttribute(){},removeAttribute(){}}:null;
   const result=await send(path,body,form,'通知已标为已读',(text,error)=>{if(error)message('内容已打开，但通知已读状态尚未确认。'+text,true)});
   if(result&&alive){noticesChanged();await refresh()}
  }
  function renderDetail(){
   const t=detail.task,me=t.participants.find(p=>p.id===accountID),isOwner=t.can_manage??t.owner_id===accountID,closed=['completed','cancelled'].includes(t.status),actions=[];
   if(me&&!me.accepted_at&&!closed&&t.status!=='submitted')actions.push(['accept','确认接收']);
   if(me?.accepted_at&&['in_progress','blocked'].includes(t.status)){actions.push([t.status==='blocked'?'resume':'block',t.status==='blocked'?'恢复执行':'报告阻塞']);if(me.role==='assignee')actions.push(['submit','提交成果'])}
   if((t.can_review??isOwner)&&t.status==='submitted')actions.push(['complete','验收完成'],['return','退回修改']);if(isOwner&&!closed)actions.push(['cancel','取消任务']);
   q('[data-st-detail]').innerHTML=`<header class="st-section-head"><div><p><button type="button" class="st-link" data-st-space="${esc(t.workspace_id)}">${esc(t.workspace_name)}</button></p><h2 tabindex="-1">${esc(t.title)}</h2><span class="st-state" data-state="${t.status}">${labels[t.status]} · 版本 ${t.revision}</span></div><button type="button" class="st-icon-action" data-st="detail-refresh" aria-label="刷新详情" title="刷新详情">${icon('refresh')}</button><button type="button" class="st-icon-action" data-st="close-detail" aria-label="关闭任务详情"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg></button></header><div class="st-dialog-body"><p class="st-note" data-st-detail-update hidden>任务已有更新，未提交内容已保留。请刷新详情后核对。</p><div class="st-description">${esc(t.description||'暂无补充说明')}</div><p class="st-note">截止：${time(t.due_at)} · ${['普通','较高','高','紧急'][t.priority]}</p>${t.needs_reassignment?'<p class="st-error">负责人已不在工作区或账号已停用，请 Owner 重新指派。</p>':''}<ul class="st-receipts">${t.participants.map(p=>`<li>${person(p.email,p.display_name)}<span> · ${p.role==='assignee'?(t.executor&&t.executor!=='human'?'验收负责人':'负责人'):'协作者'} · ${p.accepted_at?'已接收 '+time(p.accepted_at):'待确认接收'}</span></li>`).join('')}</ul>${t.document_path?`<div class="st-document"><span>${esc(t.document_path)}</span>${onDocument?'<button type="button" class="st-link" data-st="document">在本地打开</button>':`<a class="st-link" href="/api/v1/serein/workspaces/${encodeURIComponent(t.workspace_id)}/file?path=${encodeURIComponent(t.document_path)}">下载关联文档</a>`}</div>`:''}<div class="st-actions">${actions.map(([a,label])=>`<button type="button" class="st-button ${a==='accept'||a==='complete'?'st-primary':''}" data-st-task-action="${a}">${label}</button>`).join('')}${isOwner?'<button type="button" class="st-button" data-st="edit">编辑 / 改派</button>':''}<button type="button" class="st-button" data-st-task-files="${esc(t.workspace_id)}" data-task-id="${esc(t.id)}">${icon('folder')}任务文件与成果</button>${isOwner||me?'<button type="button" class="st-link" data-st="external-delivery">登记外部交付</button>':''}</div>${ai?.summary(detail.ai,isOwner)||''}<div data-st-action-form></div><div class="st-discussion-history">${detail.pinned?.length?`<details class="st-pinned"><summary>置顶记录 ${detail.pinned.length}</summary>${detail.pinned.map(e=>`<button class="st-link" type="button" data-st-jump-event="${e.id}">${esc((e.body||eventNames[e.kind]||'任务记录').slice(0,100))}</button>`).join('')}</details>`:''}<h3>记录与评论</h3><ol class="st-events" data-st-events>${renderEvents(detail.events)}</ol><button type="button" class="st-button" data-st="events-earlier" ${detail.next_event_id?'':'hidden'}>更早记录</button></div>${canComment()?`<form class="st-comment-composer" data-st-form="comment"><div data-st-reply-composer>${replyQuote(commentDraft(t.id).replyTo,true)}</div><label>评论<textarea name="body" rows="3" maxlength="4000">${esc(commentDraft(t.id).body)}</textarea></label><label>提及成员<select name="mention"><option value="">不额外提及</option>${t.participants.map(p=>`<option value="${esc(p.id)}">${esc(p.email)}</option>`).join('')}</select></label>${attachmentFields()}<button type="submit" class="st-button st-primary">发送评论</button></form>`:'<p class="st-note">你可查看任务记录；参与讨论需由任务发布者添加为负责人或协作者。</p>'}</div>`;
   if(q('[data-st-form=comment]'))q('[data-st-form=comment]').elements.mention.value=commentDraft(t.id).mention||'';
   const composer=q('[data-st-form=comment]');if(composer)q('[data-st-detail]').append(composer);attachPending(composer,'/tasks/'+t.id+'/comment');renderAttachmentDrafts(t.id);restoreAttachmentFiles(t.id);loadThumbnails(t.id,detailGeneration);
  }
  function attachPending(form,path){const entry=Object.values(pending).find(e=>e.path===path);if(entry&&form)form.dataset.stOperation=entry.key}
  function taskBody(form){const v=Object.fromEntries(new FormData(form));return {project_id:form.elements.project_id?.value||form.dataset.projectId||'',workspace_id:v.workspace_id,team_id:v.workspace_id,title:v.title,description:v.description,assignee_id:v.assignee_id,collaborators:[...new Set(new FormData(form).getAll('collaborators'))].filter(id=>id!==v.assignee_id),priority:Number(v.priority),due_at:v.due_at?Math.floor(new Date(v.due_at).getTime()/1000):0,document_path:v.document_path,revision:Number(form.dataset.revision||0),...(ai?.body(form)||{})}}
  function draft(form){const value=taskBody(form);value.id=form.dataset.taskId||'';value.operation_id=form.dataset.stOperation||'';save(cache+':draft:'+value.workspace_id,value)}
  async function editor(task=null){
   const generation=++editorGeneration;const own=spaces.filter(w=>w.state!=='archived'||w.id===task?.workspace_id);if(!own.length){message('你尚无可发布任务的工作区。可先创建工作区，或由工作区 Owner 发布任务。',true);return}
   closeDialog(q('[data-st-detail]'));const selected=task?.workspace_id||(owner()&&space()?.state!=='archived'?workspaceID:own[0].id);const stored=read(cache+':draft:'+selected,null);const previous=stored&&(!task||stored.id===task.id)?stored:task||{};
   const box=q('[data-st-editor]');box.innerHTML=`<header class="st-section-head"><h2>${task||previous.id?'编辑任务':'发布任务'}</h2><button type="button" class="st-button" data-st="editor-refresh" ${task||previous.id?'':'hidden'}>核对最新版本</button><button type="button" class="st-icon-action" data-st="close-editor" aria-label="关闭任务编辑"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg></button></header><div class="st-dialog-body"><form data-st-form="task" data-project-id="${esc(previous.project_id||task?.project_id||'')}" data-task-id="${esc(previous.id||task?.id||'')}" data-revision="${previous.revision||0}" data-source-id="${esc(selected)}"><label>来源工作区<select name="workspace_id" required ${task?'aria-readonly="true"':''}>${own.map(w=>`<option value="${esc(w.id)}" ${w.id===selected?'selected':''}>${esc(w.name)}</option>`).join('')}</select></label><label>所属项目<select name="project_id" data-st-project><option value="">${previous.project_id?'正在核对项目…':'未归类'}</option></select></label><label>标题<input name="title" required maxlength="200" value="${esc(previous.title)}"></label><label>任务说明与验收要求<textarea name="description" rows="5" maxlength="8000">${esc(previous.description)}</textarea></label>${ai?.fields(previous,!!(task||previous.id))||'<p class="st-note">AI任务配置尚未读取，可刷新重试；真人任务仍可发布。</p>'}<div class="st-form-grid"><label><span data-ai-responsibility>负责人</span><select name="assignee_id" required><option value="">读取工作区成员后选择</option></select></label><label>优先级<select name="priority">${['普通','较高','高','紧急'].map((name,i)=>`<option value="${i}" ${i===(previous.priority||0)?'selected':''}>${name}</option>`).join('')}</select></label><label>截止时间<input name="due_at" type="datetime-local" value="${previous.due_at?new Date(previous.due_at*1000-new Date(previous.due_at*1000).getTimezoneOffset()*60000).toISOString().slice(0,16):''}"></label></div><fieldset><legend>协作者</legend><div data-st-collaborators></div></fieldset><label>关联文档（可选）<div class="st-input-action"><input name="document_path" maxlength="680" placeholder="从当前工作区选择文档" value="${esc(previous.document_path)}"><button type="button" class="st-button" data-st="pick-document">浏览</button></div></label><div data-st-picker hidden></div><p class="st-note" data-st-form-feedback>正在读取工作区成员…</p><footer><button type="submit" class="st-button st-primary">${previous.id||task?'保存修改':'发布任务'}</button><button type="button" class="st-button" data-st="close-editor">关闭并保留草稿</button></footer></form></div>`;if(previous.operation_id&&pending[previous.operation_id])box.querySelector('form').dataset.stOperation=previous.operation_id;showDialog(box);if(box.querySelector('form').dataset.stOperation)message('当前草稿有请求待确认，请恢复原请求。',true);box.querySelector(task?'[name=title]':'[name=workspace_id]')?.focus();

   await Promise.all([editorProjects(selected,previous,generation),ai?.load(box.querySelector('form'))]);ai?.choose(box.querySelector('form'));
  }
  async function editorProjects(id,previous={},epoch=++editorGeneration){const form=q('[data-st-form="task"]');if(!form)return;try{const result=await request('/planning?'+new URLSearchParams({workspace:id}),{timeoutMs:18000});if(!alive||epoch!==editorGeneration||form.elements.workspace_id.value!==id)return;const selected=previous.project_id||'';form.elements.project_id.innerHTML='<option value="">未归类</option>'+(result.projects||[]).map(p=>`<option value="${esc(p.id)}" ${p.id===selected?'selected':''}>${esc(p.name)}</option>`).join('');form.dataset.projectId=selected;form.elements.project_id.value=selected;if(selected&&!form.elements.project_id.value){form.elements.project_id.add(new Option('原项目（请核对访问权）',selected,true,true));}if(form.dataset.taskId)form.elements.project_id.setAttribute('aria-readonly','true');await editorMembers(id,{...previous,project_id:selected},epoch);}catch(error){if(alive&&epoch===editorGeneration){q('[data-st-form-feedback]').textContent='项目暂未读取，草稿已保留：'+(error.message||error);form.elements.project_id.innerHTML=`<option value="${esc(previous.project_id||'')}">${previous.project_id?'原项目（待核对）':'未归类'}</option>`;await editorMembers(id,previous,epoch);q('[data-st-form-feedback]').textContent='项目暂未读取，原归属和草稿已保留；可重试：'+(error.message||error)}}}
  async function editorMembers(id,previous={},epoch=++editorGeneration){
   try{let result;if(previous.project_id){const p=await request('/planning?'+new URLSearchParams({workspace:id,project:previous.project_id}),{timeoutMs:18000});result={members:p.project_members.filter(m=>m.active&&['manager','executor'].includes(m.role)).map(m=>({...m,...p.members.find(u=>u.id===m.id),display_name:p.members.find(u=>u.id===m.id)?.name||''}))}}else result=await request('/workspaces/'+encodeURIComponent(id)+'/members',{timeoutMs:18000});if(!alive||epoch!==editorGeneration)return;const form=q('[data-st-form="task"]');if(!form||form.elements.workspace_id.value!==id)return;
    const people=result.members.filter(m=>m.active),participants=previous.participants||[],assignee=previous.assignee_id||participants.find(p=>p.role==='assignee')?.id||(previous.executor&&previous.executor!=='human'?accountID:''),collaborators=previous.collaborators||participants.filter(p=>p.role==='collaborator').map(p=>p.id);
    form.elements.assignee_id.innerHTML='<option value="">请选择负责人</option>'+people.map(m=>`<option value="${esc(m.id)}" ${m.id===assignee?'selected':''}>${esc(m.display_name?m.display_name+" · "+m.email:m.email)}</option>`).join('');q('[data-st-collaborators]').innerHTML=people.map(m=>`<label class="st-member-choice"><input type="checkbox" name="collaborators" value="${esc(m.id)}" ${collaborators.includes(m.id)?'checked':''}>${person(m.email,m.display_name)}<span class="st-choice-role" data-st-person-role="${esc(m.id)}">${m.id===assignee?'负责人':''}</span></label>`).join('');q('[data-st-form-feedback]').textContent=result.files_error||'负责人自动参与任务；协作者可自由勾选。改派负责人后重新等待接收，已有记录保留。';
   }catch(error){if(alive&&epoch===editorGeneration)q('[data-st-form-feedback]').textContent=(error.message||String(error))+'；草稿保留，可重新选择工作区后重试。'}
  }
  async function picker(path=''){const form=q('[data-st-form="task"]');if(!form)return;const id=form.elements.workspace_id.value,epoch=editorGeneration;const box=q('[data-st-picker]');box.hidden=false;box.textContent='正在读取文档…';try{const value=await request('/workspaces/'+encodeURIComponent(id)+'/files?path='+encodeURIComponent(path),{timeoutMs:18000});if(!alive||epoch!==editorGeneration)return;box.innerHTML=`<div class="st-section-head"><span>${esc(path||'工作区根目录')}</span>${path?'<button type="button" class="st-link" data-st-pick-folder="'+esc(path.split('/').slice(0,-1).join('/'))+'">上一级</button>':''}</div>`+table(['名称','操作'],value.files.map(f=>`<tr><td>${esc(f.name)}</td><td><button type="button" class="st-link" ${f.directory?'data-st-pick-folder':'data-st-pick-file'}="${esc(f.path)}">${f.directory?'打开文件夹':'选择文档'}</button></td></tr>`).join(''),'没有可选择的文件。')}catch(error){if(alive)box.textContent=error.message||String(error)}}

  // The invitation list is scoped to this dialog and workspace. Selected accounts
  // survive searches/pages; unreadable lists never masquerade as an empty result.
  let memberPicker=null,memberSearchTimer;
  function disposeMemberPicker(){clearTimeout(memberSearchTimer);if(memberPicker){memberPicker.stopped=true;memberPicker.generation++;memberPicker.controller?.abort();memberPicker=null}q('[data-st-manage]').classList.remove('st-member-dialog')}
  q('[data-st-manage]').addEventListener('close',()=>{if(!q('[data-st-manage]').open)disposeMemberPicker()});
  function memberSelection(){
   const p=memberPicker;if(!p)return;
   q('[data-st-member-count]').textContent='已选 '+p.selected.size+' 人';
   q('[data-st-member-close]').textContent=p.adding?'停止后续添加并关闭':'完成';
   q('[data-st-member-submit]').textContent=p.adding?'正在添加…':'添加所选成员（'+p.selected.size+'）';
   q('[data-st-member-selected]').innerHTML=[...p.selected.values()].map(item=>`<span class="st-member-chip">${esc(item.email)}${item.state==='adding'?'<small>添加中</small>':`<button type="button" class="st-icon-action" data-st-member-unselect="${esc(item.id)}" aria-label="取消选择 ${esc(item.email)}">${icon('close')}</button>`}</span>`).join('');
   q('[data-st-member-results]').innerHTML=[...p.results.values()].map(item=>`<li><span>${esc(item.email)}</span><span class="st-member-result" data-result="${item.state}">${item.state==='done'?'已添加':item.state==='adding'?'添加中':item.state==='unknown'?'结果待核对':'未添加'}</span>${item.error?`<small>${esc(item.error)}</small>`:''}</li>`).join('');
  }
  function renderMemberCandidates(){
   const p=memberPicker;if(!p)return;const status=q('[data-st-member-list-status]');
   status.textContent=p.error||(p.loading?'正在读取可选成员…':p.candidates.length?'显示 '+p.candidates.length+' 个账号'+(p.next?'，可继续加载。':'。'):'没有匹配的可选账号，可调整搜索或按完整邮箱添加。');status.dataset.error=String(!!p.error);
   q('[data-st-member-retry]').hidden=!p.error;
   q('[data-st-member-more]').hidden=!p.next||p.loading;
   q('[data-st-member-candidates]').setAttribute('aria-busy',String(p.loading));
   q('[data-st-member-candidates]').innerHTML=p.candidates.map(c=>{
    const item=p.selected.get(c.id)||[...p.selected.values()].find(v=>v.email===c.email),done=p.results.get(c.id)?.state==='done';
    const joined=c.existing||done;
    return `<li class="st-invite-row">${joined?`<div class="st-invite-account">${icon('check')}${person(c.email,c.display_name)}</div><span class="st-state">已加入</span>`:item?.state==='adding'?`<div class="st-invite-account">${icon('clock')}${person(c.email,c.display_name)}</div><span class="st-state">添加中</span>`:`<label><input type="checkbox" data-st-member-select="${esc(c.id)}" ${item?'checked':''}>${person(c.email,c.display_name)}<span class="st-invite-hint">${item?'已选':'可添加'}</span></label>`}</li>`;
   }).join('');memberSelection();
  }
  async function loadMemberCandidates(reset=true){
   const p=memberPicker;if(!p)return;clearTimeout(memberSearchTimer);p.controller?.abort();p.controller=new AbortController();const epoch=++p.generation;
   if(reset){p.candidates=[];p.cursor='';p.next=''}p.loading=true;p.error='';renderMemberCandidates();
   const cursor=reset?'':p.next,query=p.query;
   try{
    const params=new URLSearchParams({query,cursor}),result=await request('/workspaces/'+encodeURIComponent(p.workspace)+'/member-candidates?'+params,{signal:p.controller.signal,timeoutMs:15000});
    if(!alive||memberPicker!==p||epoch!==p.generation)return;
    if(!Array.isArray(result.candidates)||typeof result.next_cursor!=='string'||result.candidates.some(c=>typeof c.id!=='string'||typeof c.email!=='string'||typeof c.existing!=='boolean'))throw Error('成员列表响应不完整，请重试');
    const seen=new Set(p.candidates.map(c=>c.id));p.candidates.push(...result.candidates.filter(c=>!seen.has(c.id)));p.cursor=cursor;p.next=result.next_cursor;
   }catch(error){if(!alive||memberPicker!==p||epoch!==p.generation)return;p.error=(error.message||String(error))+'；已选账号保留，可重试或按完整邮箱添加。'}
   finally{if(alive&&memberPicker===p&&epoch===p.generation){p.loading=false;renderMemberCandidates()}}
  }
  function openMemberPicker(){
   disposeMemberPicker();const w=space(),box=q('[data-st-manage]');
   memberPicker={workspace:w.id,query:'',cursor:'',next:'',candidates:[],selected:new Map(),results:new Map(),generation:0,loading:false,error:'',adding:false,controller:null};
   box.classList.add('st-member-dialog');
   box.innerHTML=`<header class="st-section-head"><div><h2>添加工作区成员</h2><p class="st-note">${esc(w.name)}</p></div><button type="button" class="st-icon-action" data-st="close-manage" aria-label="关闭添加成员">${icon('close')}</button></header>
    <form data-st-form="member-add" data-workspace="${esc(w.id)}"><label>搜索 Cloud 账号<input type="search" name="member_search" data-st-member-search placeholder="搜索账号邮箱" autocomplete="off"></label>
    <div class="st-member-list-meta"><span data-st-member-list-status role="status"></span><button type="button" class="st-link" data-st="member-retry" data-st-member-retry hidden>重新读取</button></div>
    <ul class="st-member-candidates" data-st-member-candidates aria-label="可选工作区成员"></ul><button type="button" class="st-button" data-st="member-more" data-st-member-more hidden>加载更多账号</button>
    <details class="st-member-manual"><summary>按完整邮箱添加</summary><div class="st-input-action"><input name="manual_email" type="email" aria-label="完整 Cloud 账号邮箱" placeholder="输入完整账号邮箱"><button type="button" class="st-button" data-st="member-email">加入待选</button></div></details>
    <div class="st-member-selection"><strong data-st-member-count role="status">已选 0 人</strong><div data-st-member-selected class="st-member-selected" aria-label="已选账号"></div></div>
    <label>所选成员的文件权限<select name="permission"><option value="read">只读文件</option><option value="write">读写文件</option></select></label><p class="st-note">加入后可接收工作区任务；文件权限单独设置。已加入的账号可在成员列表调整权限。</p>
    <ul class="st-member-results" data-st-member-results aria-label="添加结果" aria-live="polite"></ul><footer><button type="submit" class="st-button st-primary" data-st-member-submit>添加所选成员（0）</button><button type="button" class="st-button" data-st="close-manage" data-st-member-close>完成</button></footer></form>`;
   showDialog(box);box.querySelector('[data-st-member-search]').focus();loadMemberCandidates();
  }
  async function addSelectedMembers(form){
   const p=memberPicker;if(!p||p.workspace!==form.dataset.workspace)return;
   if(p.adding){message('所选成员仍在添加，请等待逐项结果。');return}
   if(!p.selected.size){message('请先勾选需要添加的账号。',true);return}
   const items=[...p.selected.values()],permission=form.elements.permission.value,path='/workspaces/'+encodeURIComponent(p.workspace)+'/members';
   p.adding=true;let confirmed=0;memberSelection();
   try{
    for(const item of items){
     if(!alive||p.stopped)break;if(!p.selected.has(item.id))continue;
     // A pending write always resumes its original key and permissions, including
     // after reopening the dialog. Never turn an uncertain result into a new grant.
     const saved=Object.values(pending).find(entry=>entry.path===path&&entry.body.email===item.email);
     if(!item.token)item.token=document.createElement('span');
     if(saved)item.token.dataset.stOperation=saved.key;
     const body=saved?saved.body:{email:item.email,permission};
     item.state='adding';item.error='';p.results.set(item.id,item);if(memberPicker===p)renderMemberCandidates();
     const result=await send(path,body,item.token,'成员 '+item.email+' 已添加',(text,error)=>{if(memberPicker===p)message(text,error)});
     if(!alive)return;
     if(result){item.state='done';confirmed++;p.selected.delete(item.id);for(const c of p.candidates)if(c.id===item.id||c.email===item.email)c.existing=true}
     else{item.state=item.token.dataset.stOperation&&pending[item.token.dataset.stOperation]?'unknown':'failed';item.error=operationError||'尚未取得添加结果，请核对后重试。'}
     if(memberPicker===p)renderMemberCandidates();
    }
   }finally{
    p.adding=false;if(alive&&memberPicker===p){renderMemberCandidates();message('本次已确认添加 '+confirmed+' 人。'+(p.selected.size?'其余所选账号保留，请查看逐项结果后重试。':'可继续查找账号或完成。'),p.selected.size>0)}
    if(alive&&workspaceID===p.workspace)await refresh(true);
   }
  }
  function manage(kind,member=null){if(kind==='member'&&!member){openMemberPicker();return}disposeMemberPicker();const box=q('[data-st-manage]'),w=space();const title=kind==='create'?'创建云工作区':kind==='rename'?'修改工作区名称':member?'调整成员文件权限':'添加工作区成员';box.innerHTML=`<header class="st-section-head"><h2>${title}</h2><button type="button" class="st-icon-action" data-st="close-manage" aria-label="关闭管理"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg></button></header><form data-st-form="manage" data-kind="${kind}">${kind==='create'||kind==='rename'?`<label>工作区名称<input name="name" required maxlength="80" value="${esc(kind==='rename'?w.name:'')}"></label>`:`<label>Cloud 账号邮箱<input name="email" type="email" required value="${esc(member?.email||'')}"></label><label>文件权限<select name="permission"><option value="read" ${member?.permission!=='write'?'selected':''}>只读文件</option><option value="write" ${member?.permission==='write'?'selected':''}>读写文件</option></select></label><p class="st-note">该成员加入当前工作区后可接收任务。任务处理与文件读写分别校验。</p>`}<button type="submit" class="st-button st-primary">${title}</button></form>`;showDialog(box);box.querySelector('form input')?.focus()}
  const attachmentFiles=new Map(),attachmentControllers=new Map(),fileURLs=new Set(),unsavedPastes=new Set();
  let fileTitles={};
  const attachmentKey=(task,action)=>cache+':attachments:'+task+':'+action;
  const attachmentDraft=(task,action)=>read(attachmentKey(task,action),[]);
  function saveAttachments(task,action,items){if(!save(attachmentKey(task,action),items))message('附件草稿暂时无法保存，请保留页面和原文件。',true)}
  const formAction=form=>form.dataset.stForm==='comment'?'comment':form.dataset.action;
  function attachmentFields(){return `<section class="st-attachment-editor" data-st-attachment-editor><div class="st-section-head"><strong>附件</strong><label class="st-button st-upload">${icon('upload')}添加图片或文档<input type="file" multiple data-st-attachment-input aria-label="添加评论附件"></label></div><p class="st-note">可选择、放入文件或粘贴截图。上传到工作区后，随此条记录发送；单文件不超过50 MB。</p><div data-st-attachment-drafts aria-live="polite"></div></section>`}
  function renderAttachmentDrafts(task=detailID){
   if(!alive||detailID!==task)return;
   root.querySelectorAll('[data-st-form]').forEach(form=>{
    const box=form.querySelector('[data-st-attachment-drafts]');if(!box)return;
    box.innerHTML=attachmentDraft(task,formAction(form)).map(item=>`<div class="st-attachment-draft"><div><strong>${esc(item.name)}</strong><small>${size(item.size)} · ${item.state==='uploaded'?'已上传，待随记录发送':item.state==='queued'?'等待上传':attachmentControllers.has(item.id)?'正在上传':item.state==='unknown'?'结果待核对':item.error||'未完成，请重新选择原文件'}</small></div><div>${attachmentFiles.has(item.id)?`<button type="button" class="st-link" data-st-attachment-save="${item.id}">保存原文件</button>`:''}${item.state==='uploaded'?'':attachmentControllers.has(item.id)?`<button type="button" class="st-link" data-st-attachment-cancel="${item.id}">取消上传</button>`:`<label class="st-button st-upload">重新选择原文件<input type="file" data-st-attachment-input data-retry-id="${item.id}" aria-label="重试 ${esc(item.name)}"></label>`}<button type="button" class="st-link" data-st-attachment-remove="${item.id}">移出草稿</button></div></div>`).join('');
   });
  }
  function attachmentCards(items){return (items||[]).map(a=>`<article class="st-attachment-card"><div>${['image/png','image/jpeg','image/gif','image/webp'].includes(a.content_type)?`<button type="button" class="st-attachment-image" data-st-attachment-preview="${esc(a.id)}"><img alt="${esc(a.name)}" data-st-thumb="${esc(a.id)}" hidden><span>查看图片</span></button>`:''}<strong>${esc(a.name)}</strong><small>${size(a.size)}</small></div><div>${a.content_type==='application/pdf'?`<button type="button" class="st-link" data-st-attachment-preview="${esc(a.id)}">预览</button>`:''}<button type="button" class="st-link" data-st-attachment-download="${esc(a.id)}">下载</button></div></article>`).join('')}
  function attachmentPath(task,id){return '/tasks/'+encodeURIComponent(task)+'/attachments/'+encodeURIComponent(id)}
  function clearFileURLs(){for(const href of fileURLs)URL.revokeObjectURL(href);fileURLs.clear()}
  async function fileBlob(path,signal){
   const controller=new AbortController(),abort=()=>controller.abort();signal?.addEventListener('abort',abort,{once:true});
   const timer=setTimeout(abort,90000);
   try{if(signal?.aborted)controller.abort();const response=await request(path,{raw:true,signal:controller.signal,timeoutMs:90000});return await response.blob()}
   finally{clearTimeout(timer);signal?.removeEventListener('abort',abort)}
  }
  async function saveBlob(blob,name){if(onSaveFile)return onSaveFile(blob,name);const href=URL.createObjectURL(blob);const link=document.createElement('a');link.href=href;link.download=name;link.hidden=true;document.body.append(link);link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(href),30000);return true}
  async function openAttachment(id,preview=false){
   const task=detailID,epoch=detailGeneration,a=detail?.events.flatMap(e=>e.attachments||[]).find(a=>a.id===id);if(!a)return;
   message('正在读取 '+a.name+'…');const blob=await fileBlob(attachmentPath(task,id));if(!alive||task!==detailID||epoch!==detailGeneration)return;
   if(!preview){if(await saveBlob(blob,a.name))message(onSaveFile?'附件已保存。':'已读取附件，下载已交给浏览器。');else message('已取消保存，云端附件保留。');return}
   const safeImage=['image/png','image/jpeg','image/gif','image/webp'].includes(a.content_type),pdf=a.content_type==='application/pdf';
   if(!safeImage&&!pdf){await saveBlob(blob,a.name);return}
   const href=URL.createObjectURL(new Blob([blob],{type:a.content_type}));fileURLs.add(href);const dialog=q('[data-st-preview]');
   dialog.innerHTML=`<header class="st-section-head"><h2>${esc(a.name)}</h2><button type="button" class="st-button" data-st="close-preview">关闭预览</button></header>${safeImage?`<img src="${href}" alt="${esc(a.name)}">`:`<iframe sandbox title="${esc(a.name)}" src="${href}"></iframe>`}<p class="st-note">${size(a.size)} · <button type="button" class="st-link" data-st-attachment-download="${esc(a.id)}">下载原文件</button></p>`;
   dialog.addEventListener('close',()=>{URL.revokeObjectURL(href);fileURLs.delete(href);dialog.replaceChildren()},{once:true});showDialog(dialog);
  }
  async function loadThumbnails(task,epoch){
   for(const a of detail.events.flatMap(e=>e.attachments||[])){
    if(!alive||detailID!==task||detailGeneration!==epoch)return;
    if(a.size>2_000_000||!['image/png','image/jpeg','image/gif','image/webp'].includes(a.content_type))continue;
    try{const blob=await fileBlob(attachmentPath(task,a.id));if(!alive||detailID!==task||detailGeneration!==epoch)return;const img=[...root.querySelectorAll('[data-st-thumb]')].find(n=>n.dataset.stThumb===a.id);if(img){const href=URL.createObjectURL(blob);fileURLs.add(href);img.src=href;img.hidden=false;img.nextElementSibling.hidden=true}}
    catch{if(alive&&detailID===task){const img=[...root.querySelectorAll('[data-st-thumb]')].find(n=>n.dataset.stThumb===a.id);if(img)img.nextElementSibling.textContent='图片暂未读取，点击重试'}}
   }
  }
  async function addAttachments(form,selected,retryID='',pasted=false){
   const task=detailID,action=formAction(form);if(!task)return;
   const items=attachmentDraft(task,action),added=[];
   if(items.length+selected.length-(retryID?1:0)>20)throw Error('每条记录最多添加20个附件，请分条发送');
   for(const file of selected){
    if(file.size>MAX_FILE_BYTES){message(file.name+' 超过50 MB，原文件保留；其他文件可继续上传。',true);continue}
    let item=retryID?items.find(a=>a.id===retryID):null;
    if(retryID&&(!item||item.name!==file.name||item.size!==file.size)){message('请选择原名称和大小的文件；内容将由云端核对。',true);continue}
    if(!item){item={id:operation(),name:file.name,size:file.size,state:'queued'};items.push(item)}
    if(attachmentControllers.has(item.id))continue;
    attachmentFiles.set(item.id,file);if(pasted){item.pasted=true;unsavedPastes.add(item.id)}added.push(item.id);
   }
   saveAttachments(task,action,items);renderAttachmentDrafts(task);
   for(const id of added){
    if(!alive)break;const controller=new AbortController();attachmentControllers.set(id,controller);
    let items=attachmentDraft(task,action),item=items.find(a=>a.id===id);if(!item){attachmentControllers.delete(id);continue}
    if(item.pasted){item.draftSaved=Boolean(await uploadDraft('put',cache+':attachment:'+id,attachmentFiles.get(id)));if(item.draftSaved)unsavedPastes.delete(id);else message('截图暂未保存为本地草稿，请保持页面，并在附件中保存原文件。',true)}
    item.state='unknown';item.error='';saveAttachments(task,action,items);renderAttachmentDrafts(task);
    try{const result=await request(attachmentPath(task,id)+'?name='+encodeURIComponent(item.name),{method:'PUT',body:attachmentFiles.get(id),signal:controller.signal,headers:{'Content-Type':'application/octet-stream'},timeoutMs:90000});if(result?.id!==id||result.task_id!==task||!result.etag||!result.sha256)throw Error('附件回执不完整，请用原文件核对重试');
     items=attachmentDraft(task,action);const current=items.find(a=>a.id===id);if(current){Object.assign(current,result,{state:'uploaded',error:''});saveAttachments(task,action,items)}attachmentFiles.delete(id);unsavedPastes.delete(id);uploadDraft('delete',cache+':attachment:'+id);
    }catch(error){items=attachmentDraft(task,action);const current=items.find(a=>a.id===id);if(current){current.state=error.status>=400&&error.status<500?'failed':'unknown';current.error=(error.status===404?'当前服务暂不支持附件上传，可继续发送文字或通过工作区交付文件':error.message||String(error))+'；原文件和编号保留，可重新选择核对重试。';saveAttachments(task,action,items)}}
    finally{attachmentControllers.delete(id);renderAttachmentDrafts(task)}
   }
  }
  async function restoreAttachmentFiles(task){
   for(const action of ['comment','submit','block','return'])for(const item of attachmentDraft(task,action)){
    if(!alive||detailID!==task)return;if(item.state==='uploaded'||attachmentFiles.has(item.id))continue;
    if(item.pasted&&item.draftSaved){const file=await uploadDraft('get',cache+':attachment:'+item.id);if(file instanceof Blob){attachmentFiles.set(item.id,file);renderAttachmentDrafts(task)}}
   }
  }
  function clearSentAttachments(task,action,ids){const sent=new Set(ids||[]);saveAttachments(task,action,attachmentDraft(task,action).filter(a=>!sent.has(a.id)));renderAttachmentDrafts(task)}
  let routeEvent=0,routeFile="";
  let menuContext=null,filePreviewGeneration=0;
  function closeMenu(restore=true){menu?.remove();menu=null;const target=menuTrigger;menuTrigger=null;if(restore&&target?.isConnected)target.focus({preventScroll:true})}
  function showMenu(items,trigger,point,context){closeMenu(false);menuContext=context;menuTrigger=trigger;menu=document.createElement('div');menu.className='st-context-menu';menu.setAttribute('role','menu');menu.setAttribute('aria-label','可用操作');menu.innerHTML=items.map(([action,label])=>`<button type="button" role="menuitem" data-st-menu-action="${esc(action)}">${label}</button>`).join('');(trigger.closest('dialog[open]')||root).append(menu);const rect=trigger.getBoundingClientRect(),m=menu.getBoundingClientRect();menu.style.left=Math.max(8,Math.min(point?.x??rect.right,innerWidth-m.width-8))+'px';menu.style.top=Math.max(8,Math.min(point?.y??rect.bottom,innerHeight-m.height-8))+'px';menu.querySelector('button')?.focus()}
  function showEventMenu(id,trigger,point){const e=detail?.events.find(e=>String(e.id)===String(id));if(!e)return;const items=[['event-copy','复制内容'],['event-link','复制记录链接']];if(!e.withdrawn&&canComment()){items.unshift(['event-reply','引用回复']);items.push(['event-pin',e.pinned?'取消置顶':'置顶记录']);items.push(...Object.entries(reactionLabels).map(([key,label])=>['reaction-'+key,label+' 回应']));if(e.kind==='comment'&&e.actor_id===accountID)items.push(['event-edit','编辑评论'],['event-withdraw','撤回评论'])}showMenu(items,trigger,point,{kind:'event',id:e.id,task:detailID})}
  function showFileMenu(path,trigger,point){const f=files.find(f=>f.path===path);if(!f)return;showMenu([['file-info','查看详情'],...(!f.directory?[['file-download','下载'],['file-preview','预览文件']]:[['file-open','打开文件夹']]),['file-link','复制链接'],['file-path','复制路径'],['file-rename','重命名'],['file-move','移动'],...(!f.directory?[['file-delete','删除文件']]:[])],trigger,point,{kind:'file',file:f,workspace:workspaceID})}
  const contextMenu=event=>{if(event.target.closest('input,textarea,select,[contenteditable=true]'))return;const item=event.target.closest('[data-st-event],[data-st-file-row]');if(!item)return;event.preventDefault();item.dataset.stEvent?showEventMenu(item.dataset.stEvent,item,{x:event.clientX,y:event.clientY}):showFileMenu(item.dataset.stFileRow,item,{x:event.clientX,y:event.clientY})};
  const outsideMenu=event=>{if(menu&&!menu.contains(event.target))closeMenu(false)};
  const menuKey=event=>{if(!menu)return;if(event.key==='Escape'){event.preventDefault();event.stopImmediatePropagation();closeMenu();return}if(['ArrowDown','ArrowUp','Home','End'].includes(event.key)){event.preventDefault();const items=[...menu.querySelectorAll('button')],at=items.indexOf(document.activeElement);items[event.key==='Home'?0:event.key==='End'?items.length-1:(at+(event.key==='ArrowDown'?1:-1)+items.length)%items.length]?.focus()}};
  root.addEventListener('contextmenu',contextMenu);root.addEventListener('keydown',menuKey);document.addEventListener('pointerdown',outsideMenu,true);
  async function jumpEvent(id){if(!Number.isSafeInteger(id)||id<=0)return;let node=q('[data-st-event="'+id+'"]');if(!node){const task=detailID,result=await request('/tasks/'+encodeURIComponent(task)+'?before='+(id+1),{timeoutMs:15000});if(!alive||task!==detailID)return;const target=result.events.find(e=>e.id===id);if(!target){message('原记录不可读取，可刷新任务核对。',true);return}detail.events.push(target);detail.events.sort((a,b)=>b.id-a.id);q('[data-st-events]').innerHTML=renderEvents(detail.events);node=q('[data-st-event="'+id+'"]')}node?.scrollIntoView({block:'center'});node?.focus({preventScroll:true})}
  async function copyText(text){if(navigator.clipboard?.writeText){await navigator.clipboard.writeText(text)}else{const input=document.createElement('textarea');input.value=text;(q('dialog[open]')||root).append(input);input.select();const ok=document.execCommand('copy');input.remove();if(!ok)throw Error('复制未完成，请选择文本手动复制')}message('已复制。')}
  function taskLink(id,event){return 'https://cloud.yserein.com/#serein/tasks?task='+encodeURIComponent(id)+'&event='+event}
  function fileLink(workspace,path){return 'https://cloud.yserein.com/#serein/workspaces/'+encodeURIComponent(workspace)+'?tab=files&path='+encodeURIComponent(path.split('/').slice(0,-1).join('/'))+'&file='+encodeURIComponent(path)}
  async function menuAction(action){const c=menuContext;closeMenu(false);if(!c)return;
   if(c.kind==='event'){if(detailID!==c.task)return;const e=detail.events.find(e=>e.id===c.id);if(!e)return;
    if(action==='event-copy'){await copyText(e.withdrawn?'此评论已撤回':e.body||eventNames[e.kind]||e.kind);return}
    if(action==='event-link'){await copyText(taskLink(c.task,c.id));return}
    if(action==='event-reply'){q(`[data-st-reply="${c.id}"]`)?.click();return}
    if(action==='event-pin'){await eventAction('event_pin',c.id,{enabled:!e.pinned});return}
    if(action.startsWith('reaction-')){const key=action.slice(9);await eventAction('event_react',c.id,{reaction:key,enabled:!e.reactions?.find(r=>r.key===key)?.mine});return}
    if(action==='event-withdraw'){if(confirm('撤回这条评论？讨论中将保留撤回标记，工作区文件仍保留。'))await eventAction('comment_withdraw',c.id);return}
    if(action==='event-edit'){const box=q('[data-st-manage]');box.innerHTML=`<header class="st-section-head"><h2>编辑评论</h2><button type="button" class="st-icon-action" data-st="close-manage" aria-label="关闭">${icon('close')}</button></header><form data-st-form="event-edit" data-event-id="${e.id}" data-event-revision="${e.event_revision||1}"><label>评论内容<textarea name="body" rows="6" maxlength="4000" required>${esc(read(cache+':event-edit:'+e.id,e.body))}</textarea></label><p class="st-note">原有附件与回复关系保留。</p><button type="submit" class="st-button st-primary">保存修改</button></form>`;showDialog(box);box.querySelector('textarea').focus();return}
   }else{
    const f=c.file;if(c.workspace!==workspaceID)return;
    if(action==='file-info'||action==='file-preview'){await fileInfo(f.path,action==='file-preview');return}
    if(action==='file-open'){await goFolder(f.path);return}
    if(action==='file-download'){await downloadFile(f,c.workspace);return}
    if(action==='file-link'){await copyText(fileLink(c.workspace,f.path));return}
    if(action==='file-path'){await copyText(f.path);return}
    if(action==='file-delete'){await batchFiles('delete',[f]);return}
    if(action==='file-move'||action==='file-rename'){fileOperationDialog(action==='file-rename'?'rename':'move',[f]);return}
   }
  }
  async function eventAction(kind,id,extra={},form=null){const task=detailID,e=detail?.events.find(e=>e.id===id);if(!e)return;saveCommentDraft();const result=await send('/tasks/'+encodeURIComponent(task)+'/'+kind,{event_id:id,event_revision:Number(form?.dataset.eventRevision||e.event_revision||1),...extra},form,'讨论记录已更新');if(result&&alive&&detailID===task){if(kind==='comment_edit')save(cache+':event-edit:'+id,null);await openTask(task)}return result}
  function renderDownloads(){const box=q('[data-st-downloads]');if(!box)return;box.hidden=!downloads.size;box.innerHTML='<h3>下载记录</h3>'+[...downloads.values()].map(d=>`<div class="st-download-row" role="status"><div><strong>${esc(d.name)}</strong><p>${esc(d.error||d.status)}${d.received?' · '+size(d.received)+(d.total?' / '+size(d.total):''):''}</p>${d.controller?d.total&&d.received?`<progress max="${d.total}" value="${d.received}" aria-label="下载进度"></progress>`:'<progress aria-label="正在读取文件"></progress>':''}</div>${d.controller?`<button type="button" class="st-link" data-st-download-cancel="${esc(d.key)}">取消</button>`:d.error?`<button type="button" class="st-link" data-st-download-retry="${esc(d.key)}">重试下载</button>`:''}</div>`).join('');for(const node of root.querySelectorAll('[data-st-file-transfer]')){const d=downloads.get(workspaceID+':'+node.dataset.stFileTransfer);node.textContent=d?d.error||d.status:''}}
  async function downloadFile(f,workspace=workspaceID){if(!f||f.directory)return;const key=workspace+':'+f.path,previous=downloads.get(key);if(previous?.controller){renderDownloads();return}const d=previous||{key,file:{...f},workspace,name:fileLabel(f),received:0,total:f.size,parts:[],etag:f.etag};d.error='';d.status='正在连接文件服务…';const c=new AbortController();d.controller=c;downloads.set(key,d);renderDownloads();let idle,totalTimer;
   const resetIdle=()=>{clearTimeout(idle);idle=setTimeout(()=>{d.error='文件传输长时间没有进展，请重试';c.abort()},45000)};
   try{resetIdle();totalTimer=setTimeout(()=>{d.error='下载等待超时，请重试';c.abort()},600000);
    const offset=onDocument?0:d.received,headers={...(offset&&d.etag?{Range:'bytes='+offset+'-','If-Range':d.etag}:{}),...(offset?{}:d.etag?{'If-Match':d.etag}:{})};
    const response=await request('/workspaces/'+encodeURIComponent(workspace)+'/file?path='+encodeURIComponent(f.path),{raw:true,headers,signal:c.signal,timeoutMs:600000});
    if(c.signal.aborted)throw Error('已取消下载');
    if(response.status===206){if(!response.headers.get('Content-Range')?.startsWith('bytes '+offset+'-'))throw Error('续传位置不一致，请重新下载')}else{d.parts=[];d.received=0}
    const length=Number(response.headers.get('Content-Length'));if(length>0)d.total=response.status===206?offset+length:length;
    d.etag=response.headers.get('ETag')||d.etag;d.status='正在下载…';renderDownloads();
    const reader=response.body?.getReader();if(reader){const abort=()=>reader.cancel().catch(()=>{});c.signal.addEventListener('abort',abort,{once:true});try{while(true){const part=await reader.read();if(c.signal.aborted)throw Error('已取消下载');if(part.done)break;d.parts.push(part.value);d.received+=part.value.byteLength;if(d.received>MAX_FILE_BYTES)throw Error('下载内容超过文件大小限制');resetIdle();renderDownloads()}}finally{c.signal.removeEventListener('abort',abort);reader.releaseLock()}}else{const blob=await response.blob();d.parts=[blob];d.received=blob.size}
    if(d.received!==d.total)throw Error('文件未完整接收，请重试下载');if(!alive)return;d.status='文件已完整接收，正在保存…';renderDownloads();const saved=await saveBlob(new Blob(d.parts),d.name);d.status=saved?(onSaveFile?'文件已保存':'已交给浏览器保存，请查看浏览器下载记录'):'已取消保存，可重新下载';d.parts=[];d.received=0;
   }catch(error){d.error=d.error||(c.signal.aborted?'已取消下载':error.message||'文件下载中断，请重试');if(error.status===409||error.status===412){d.parts=[];d.received=0;d.etag=''}if(c.signal.aborted){d.parts=[];d.received=0}}finally{clearTimeout(idle);clearTimeout(totalTimer);delete d.controller;if(alive)renderDownloads()}
  }
  async function fileInfo(path,preview=false){const f=files.find(f=>f.path===path);if(!f)return;const box=q('[data-st-preview]'),workspace=workspaceID,epoch=++filePreviewGeneration;box.innerHTML=`<header class="st-section-head"><h2>${esc(fileLabel(f))}</h2><button type="button" class="st-button" data-st="close-preview">关闭</button></header><dl class="st-file-details"><dt>路径</dt><dd>${esc(f.path)}</dd><dt>大小</dt><dd>${f.directory?'文件夹':size(f.size)}</dd><dt>上传人</dt><dd>${esc(fileUploaders[f.uploaded_by]||'未记录')}</dd><dt>上传时间</dt><dd>${f.uploaded_at?time(f.uploaded_at):'未记录'}</dd><dt>修改时间</dt><dd>${time(f.modified_at)}</dd></dl>${!f.uploaded_at?'<p class="st-note">历史文件未记录上传时间；修改时间单独显示。</p>':''}<div data-st-file-preview></div>${!f.directory?`<button type="button" class="st-button" data-st-file-download="${esc(f.path)}">下载文件</button>`:''}`;showDialog(box);if(!preview||f.directory)return;const ext=f.name.split('.').at(-1).toLowerCase();const area=box.querySelector('[data-st-file-preview]');if(!/^(png|jpg|jpeg|gif|webp|pdf|txt|md|json|csv|yaml|yml)$/.test(ext)){area.textContent='此格式可下载后使用对应应用打开。';return}area.textContent='正在读取预览…';try{const blob=await fileBlob('/workspaces/'+encodeURIComponent(workspace)+'/file?path='+encodeURIComponent(path));if(!alive||!box.open||workspace!==workspaceID||epoch!==filePreviewGeneration)return;if(/^(txt|md|json|csv|yaml|yml)$/.test(ext)){area.replaceChildren();const pre=document.createElement('pre');pre.textContent=await blob.slice(0,262144).text();area.append(pre);if(blob.size>262144)area.append('预览仅显示前256 KB，请下载查看完整内容。')}else{const href=URL.createObjectURL(new Blob([blob],{type:ext==='pdf'?'application/pdf':'image/'+(ext==='jpg'?'jpeg':ext)}));fileURLs.add(href);area.innerHTML=ext==='pdf'?`<iframe sandbox title="文件预览" src="${href}"></iframe>`:`<img alt="${esc(f.name)}" src="${href}">`}}catch(error){area.textContent=error.message||'预览未完成，可重试或下载文件'}}
  function fileOperationDialog(action,items){const box=q('[data-st-manage]');box.innerHTML=`<header class="st-section-head"><h2>${action==='rename'?'重命名':'移动文件'}</h2><button type="button" class="st-icon-action" data-st="close-manage" aria-label="关闭">${icon('close')}</button></header><form data-st-form="file-operation" data-action="${action}" data-workspace="${esc(workspaceID)}"><p>${items.length} 项：${items.map(f=>esc(fileLabel(f))).join('、')}</p><label>${action==='rename'?'新名称':'目标文件夹路径（留空为根目录）'}<input name="destination" maxlength="2048" value="${action==='rename'?esc(items[0].name):''}" ${action==='rename'?'required':''}></label><p class="st-note">保留文件内容，目标同名文件不会被覆盖。</p><button type="submit" class="st-button st-primary">确认${action==='rename'?'重命名':'移动'}</button></form>`;box.querySelector('form')._files=items.map(f=>({...f}));showDialog(box);box.querySelector('input').focus()}
  async function batchFiles(action,explicit){const items=explicit||files.filter(f=>selectedFiles.has(f.path));if(!items.length)return;if(action==='move'){fileOperationDialog('move',items);return}const removable=items.filter(f=>!f.directory);if(!removable.length){message('文件夹请打开后处理其中的文件。');return}if(!confirm('删除 '+removable.length+' 个文件：'+removable.map(f=>fileLabel(f)).join('、')+'？文件列表将移除这些文件，已有引用可能无法继续下载。'))return;await runFileOperations(removable,'delete',workspaceID)}
  async function submitFileOperation(form,values){if(form.dataset.workspace!==workspaceID)throw Error('工作区已改变，请重新选择文件');let dest=values.destination.trim().replace(/\/$/,'');if(form.dataset.action==='rename'&&(!dest||/[\\/:*?"<>|]/.test(dest)||dest==='.'||dest==='..'||/[. ]$/.test(dest)))throw Error('请输入有效的文件名称');await runFileOperations(form._files,'move',workspaceID,form.dataset.action==='rename'?f=>[...f.path.split('/').slice(0,-1),dest].join('/'):f=>(dest?dest+'/':'')+f.name,form)}
  async function runFileOperations(items,action,workspace,destination,form){if(busy.has('/workspaces/'+encodeURIComponent(workspace)+'/file-action'))return;let succeeded=0;for(const f of items){const target=destination?.(f);if(target===f.path){succeeded++;continue}const result=await send('/workspaces/'+encodeURIComponent(workspace)+'/file-action',{action,path:f.path,etag:f.directory?'directory':f.etag,...(target?{destination:target}:{})},null,'文件已更新');if(!result)break;succeeded++;selectedFiles.delete(f.path)}if(form)form._files=items.slice(succeeded);if(form&&succeeded===items.length)closeDialog(q('[data-st-manage]'));if(alive&&workspace===workspaceID)await loadFiles();message(succeeded===items.length?'已完成 '+succeeded+' 项文件操作。':'已完成 '+succeeded+' / '+items.length+' 项；'+(operationError||'其余项目保留，请刷新核对后重试。'),succeeded!==items.length)}
  const paste=event=>{const form=event.target.closest('[data-st-form]');if(!form?.querySelector('[data-st-attachment-editor]'))return;const files=Array.from(event.clipboardData?.files||[]);if(files.length){event.preventDefault();addAttachments(form,files,'',true).catch(e=>message(e.message,true))}};
  const dragover=event=>{if(Array.from(event.dataTransfer?.types||[]).includes('Files')&&event.target.closest('[data-st-form]')?.querySelector('[data-st-attachment-editor]'))event.preventDefault()};
  const drop=event=>{const form=event.target.closest('[data-st-form]');if(form?.querySelector('[data-st-attachment-editor]')&&event.dataTransfer?.files.length){event.preventDefault();addAttachments(form,Array.from(event.dataTransfer.files)).catch(e=>message(e.message,true))}};

  const click=async event=>{try{if(await ai?.click(event,detail))return}catch(error){message(error.message||String(error),true);return}if(event.target.matches('[data-st-upload]')){event.target.value='';return}const button=event.target.closest('button');if(!button||!root.contains(button))return;try{
   if(button.dataset.stJumpEvent){await jumpEvent(Number(button.dataset.stJumpEvent));return}
   if(button.dataset.stEventMore){showEventMenu(button.dataset.stEventMore,button);return}
   if(button.dataset.stFileMore){showFileMenu(button.dataset.stFileMore,button);return}
   if(button.dataset.stFileInfo){await fileInfo(button.dataset.stFileInfo);return}
   if(button.dataset.stMenuAction){await menuAction(button.dataset.stMenuAction);return}
   if(button.dataset.stReact){await eventAction('event_react',Number(button.dataset.stReact),{reaction:button.dataset.reaction,enabled:button.getAttribute('aria-pressed')!=='true'});return}
   if(button.dataset.stDownloadCancel){downloads.get(button.dataset.stDownloadCancel)?.controller?.abort();return}
   if(button.dataset.stDownloadRetry){const item=downloads.get(button.dataset.stDownloadRetry);if(item)await downloadFile(item.file,item.workspace);return}
   if(button.dataset.stAttachmentPreview){await openAttachment(button.dataset.stAttachmentPreview,true);return}
   if(button.dataset.stAttachmentDownload){await openAttachment(button.dataset.stAttachmentDownload);return}
   if(button.dataset.stAttachmentCancel){attachmentControllers.get(button.dataset.stAttachmentCancel)?.abort();return}
   if(button.dataset.stAttachmentSave){const file=attachmentFiles.get(button.dataset.stAttachmentSave);if(file)await saveBlob(file,file.name||'截图.png');return}
   if(button.dataset.stAttachmentRemove){const form=button.closest('[data-st-form]'),action=formAction(form),id=button.dataset.stAttachmentRemove;attachmentControllers.get(id)?.abort();attachmentFiles.delete(id);unsavedPastes.delete(id);uploadDraft('delete',cache+':attachment:'+id);saveAttachments(detailID,action,attachmentDraft(detailID,action).filter(a=>a.id!==id));renderAttachmentDrafts();message('已移出本条草稿；如已上传，工作区文件仍保留。');return}
   if(button.dataset.stFileDownload){await downloadFile(files.find(f=>f.path===button.dataset.stFileDownload));return}

   if(button.dataset.stMemberUnselect){const p=memberPicker,item=p?.selected.get(button.dataset.stMemberUnselect);if(item?.state!=='adding'){p?.selected.delete(button.dataset.stMemberUnselect);renderMemberCandidates()}return}
   if(button.dataset.st==='member-retry'){await loadMemberCandidates();return}
   if(button.dataset.st==='member-more'){await loadMemberCandidates(false);return}
   if(button.dataset.st==='member-email'){const p=memberPicker,input=q('[data-st-form="member-add"] [name=manual_email]'),email=input.value.trim().toLowerCase();if(!email||!input.checkValidity()){input.reportValidity();message('请输入完整有效的账号邮箱。',true);return}if(![...p.selected.values()].some(item=>item.email===email)){const known=p.candidates.find(c=>c.email.toLowerCase()===email);const id=known?.id||'email:'+email;p.selected.set(id,{id,email,state:'selected'})}input.value='';renderMemberCandidates();return}
   if(button.dataset.stView){navigate(button.dataset.stView);return}if(button.dataset.stSpace){navigate('workspace',button.dataset.stSpace);return}if(button.dataset.stTab){tab=button.dataset.stTab;writeRoute();title();if(tab==='members')await loadMembers();if(tab==='files')await loadFiles();return}
   if(button.dataset.stReply){saveCommentDraft();const target=detail.events.find(e=>String(e.id)===button.dataset.stReply);if(target){const {id,actor_id,actor_email,actor_display_name,kind,body}=target;save(cache+':comment:'+detailID,{...commentDraft(),replyTo:{id,actor_id,actor_email,actor_display_name,kind,body:body.slice(0,240)}});q('[data-st-reply-composer]').innerHTML=replyQuote(commentDraft().replyTo,true);q('[data-st-form=comment] textarea').focus()}return}
   if(button.dataset.stTask){await openTask(button.dataset.stTask);return}if(button.dataset.stTaskFiles){const id=button.dataset.stTaskFiles,taskID=button.dataset.taskId;const result=await send('/workspaces/'+encodeURIComponent(id)+'/directory',{task_id:taskID},button,'任务目录已就绪');if(result){navigate('workspace',id,'files');await goFolder(result.path)}return}
   if(button.dataset.stDelivery){await openTask(button.dataset.stDelivery);externalForm();return}
   if(button.dataset.stCancelUpload){const item=queue.find(x=>x.key===button.dataset.stCancelUpload);if(item?.state==='queued'){item.state='cancelled';if(!item.generated)item.file=null}else if(item?.controller)item.controller.abort();renderQueue();return}
   if(button.dataset.stDismissUpload){const item=queue.find(x=>x.key===button.dataset.stDismissUpload);if(item?.generated&&!confirm('关闭记录会移除这份文档的本地草稿。可先保存到本地。是否继续？'))return;if(item?.state==='unknown'&&!confirm('移除这条待核对记录？此操作不删除云端文件，也不会再次上传。'))return;if(item?.generated)uploadDraft('delete',cache+':'+item.key);queue=queue.filter(x=>x.key!==button.dataset.stDismissUpload);renderQueue();return}
   if(button.dataset.stReselectUpload){const item=queue.find(x=>x.key===button.dataset.stReselectUpload);if(!item)return;if(item.state==='unknown'&&!confirm('上次上传结果尚未确认。重新选择后会核对同名文件，覆盖需另行确认。是否继续？'))return;const input=document.createElement('input');input.type='file';input.multiple=true;input.hidden=true;input.addEventListener('change',()=>{if(input.files.length){queue=queue.filter(x=>x!==item);queueFiles(Array.from(input.files),item.workspace,item.path)}input.remove()},{once:true});input.addEventListener('cancel',()=>input.remove(),{once:true});root.append(input);input.click();return}
   if(button.dataset.stRetryUpload){const item=queue.find(x=>x.key===button.dataset.stRetryUpload);if(item?.state==='unknown'&&!confirm('上次上传结果尚未确认。重试会先核对同名文件，覆盖时再次确认。是否继续？'))return;if(item?.file){item.state='queued';item.error='';renderQueue();runQueue()}return}
   if(button.dataset.stSaveUpload){const item=queue.find(x=>x.key===button.dataset.stSaveUpload);if(item?.file){const href=URL.createObjectURL(item.file),link=document.createElement('a');link.href=href;link.download=item.name;link.click();setTimeout(()=>URL.revokeObjectURL(href),1000)}return}
   if(button.dataset.stCheckUpload){const item=queue.find(x=>x.key===button.dataset.stCheckUpload);if(item){navigate('workspace',item.workspace,'files');await goFolder(item.path);message('请核对云端同名文件的内容；文件存在或大小一致不能单独证明上次上传成功。')}return}
   if(button.dataset.stRead){if(await send('/notifications/'+button.dataset.stRead+'/read',{},button,'通知已标为已读')){noticesChanged();await refresh()}return}
   if(button.dataset.stPermission){manage('member',members.find(m=>m.id===button.dataset.stPermission));return}
   if(button.dataset.stRemove){const member=members.find(m=>m.id===button.dataset.stRemove);if(confirm('移出 '+member.email+' 后，该账号将失去本工作区任务与文件的在线访问权。任务记录保留，未完成任务需改派。是否继续？')){await send('/workspaces/'+workspaceID+'/members/remove',{member_id:member.id},button,'成员已移出');await refresh(true);await loadMembers()}return}
   if(button.hasAttribute('data-st-folder')){await goFolder(button.dataset.stFolder);return}if(button.hasAttribute('data-st-pick-folder')){await picker(button.dataset.stPickFolder);return}if(button.hasAttribute('data-st-pick-file')){const form=q('[data-st-form="task"]');form.elements.document_path.value=button.dataset.stPickFile;draft(form);q('[data-st-picker]').hidden=true;return}
   if(button.dataset.stLocal){await onDocument(space().engine_id,button.dataset.stLocal);return}
   if(button.dataset.stTaskAction){const action=button.dataset.stTaskAction;
    if(['block','submit','return'].includes(action)){const saved=read(cache+':action:'+detailID+':'+action,''),previous=typeof saved==='string'?{body:saved}:saved;q('[data-st-action-form]').innerHTML=`<form data-st-form="action" data-action="${action}"><label>${eventNames[action]}说明<textarea name="body" rows="3" maxlength="4000">${esc(previous.body)}</textarea></label>${action==='submit'?deliveryFields(previous):''}${attachmentFields()}<button class="st-button st-primary" type="submit">确认${eventNames[action]}</button><button class="st-button" type="button" data-st="cancel-action">取消</button></form>`;attachPending(q('[data-st-form=action]'),'/tasks/'+detailID+'/'+action);renderAttachmentDrafts();q('[data-st-action-form] textarea').focus();if(q('[data-st-form=action]').dataset.stOperation)message('该操作有请求待确认，请先恢复原请求。',true);return}
    if(action==='cancel'&&!confirm('取消后不再等待执行，已有成果和记录保留。是否继续？'))return;
    if(await send('/tasks/'+detailID+'/'+action,{revision:detail.task.revision},button,eventNames[action])){await refresh();await openTask(detailID)}return;
   }
   switch(button.dataset.st){
    case 'close-preview':closeDialog(q('[data-st-preview]'));break;
    case 'refresh':await refresh(true);if(detailID&&q('[data-st-detail]').open)await openTask(detailID);break;
    case 'new':if(view==='workspaces')manage('create');else await editor();break;
    case 'recover':await recover();break;
    case 'detail-refresh':await openTask(detailID);break;
    case 'close-detail':closeDialog(q('[data-st-detail]'));detailID='';writeRoute(true);break;
    case 'close-editor':closeDialog(q('[data-st-editor]'));editorGeneration++;break;
    case 'close-manage':closeDialog(q('[data-st-manage]'));break;
    case 'edit':await editor({...detail.task,...(detail.ai?{ai:{mesh_server_id:detail.ai.mesh_server_id,model:detail.ai.model,project_id:detail.task.project_id,max_seconds:detail.ai.max_seconds}}:{})});break;
    case 'editor-refresh':{
     const form=q('[data-st-form=task]');if(!form?.dataset.taskId)break;
     const latest=await request('/tasks/'+form.dataset.taskId,{timeoutMs:15000});if(!alive)break;
     const lead=latest.task.participants.find(p=>p.role==='assignee');
     const summary='云端版本 '+latest.task.revision+'\n标题：'+latest.task.title+'\n负责人：'+(lead?.email||'待指派')+'\n状态：'+labels[latest.task.status]+'\n说明：'+latest.task.description.slice(0,220)+'\n\n保留当前草稿，并按此版本继续保存？保存会覆盖相应的云端字段。';
     if(confirm(summary)){form.dataset.revision=latest.task.revision;draft(form);operationError='';message('已核对最新版本，当前草稿保留；可继续保存。')}break;
    }
    case 'events-earlier':await openTask(detailID,detail.next_event_id);break;
    case 'file-reset':fileType=fileUploader=fileFrom=fileTo=fileSearch='';fileSort='modified_desc';rememberFileFilters();q('[data-st-file-search]').value='';restoreFileFilters();renderFiles();break;
    case 'files-clear':selectedFiles.clear();renderFiles();break;
    case 'files-download':{for(const f of files.filter(f=>selectedFiles.has(f.path)&&!f.directory))await downloadFile(f);break}
    case 'files-move':await batchFiles('move');break;
    case 'files-delete':await batchFiles('delete');break;
    case 'cancel-reply':saveCommentDraft();save(cache+':comment:'+detailID,{...commentDraft(),replyTo:null});q('[data-st-reply-composer]').replaceChildren();break;
    case 'cancel-action':q('[data-st-action-form]').replaceChildren();break;
    case 'previous':offset=Math.max(0,offset-100);writeRoute(true);await refresh();break;
    case 'next':offset=data.next_task_offset;writeRoute(true);await refresh();break;
    case 'notifications-first':before=0;await refresh();break;
    case 'notifications-next':before=data.next_notification_id;await refresh();break;
    case 'add-member':manage('member');break;
    case 'rename':manage('rename');break;
    case 'archive':if(confirm(space().state==='archived'?'恢复工作区后可以继续发布新任务。是否继续？':'归档后保留成员、文件和历史，现有任务仍可处理；恢复后可继续发布新任务。是否继续？')){await send('/workspaces/'+workspaceID+'/archive',{state:space().state==='archived'?'active':'archived'},button,'工作区状态已更新');await refresh(true)}break;
    case 'file-up':await goFolder(filePath.split('/').slice(0,-1).join('/'));break;
    case 'new-directory':fileDialog('directory');break;
    case 'new-document':fileDialog('document');break;
    case 'clear-uploads':if(queue.some(item=>item.generated&&item.file&&item.state==='cancelled')&&!confirm('清除记录也会移除已取消文档的本地草稿，可先保存到本地。是否继续？'))break;for(const item of queue)if(item.generated&&item.state==='cancelled')uploadDraft('delete',cache+':'+item.key);queue=queue.filter(item=>['queued','uploading','unknown','failed'].includes(item.state));renderQueue();break;
    case 'external-delivery':externalForm();break;
    case 'pick-document':await picker();break;
    case 'document':{const w=spaces.find(w=>w.id===detail.task.workspace_id);if(!w)throw Error('工作区信息尚未核对，请刷新重试');await onDocument(w.engine_id,detail.task.document_path);break}
   }
  }catch(error){message(error.message||String(error),true)}};
  const submit=async event=>{const form=event.target.closest('[data-st-form]');if(!form)return;event.preventDefault();try{
   const values=Object.fromEntries(new FormData(form));
   if(form.dataset.stForm==='event-edit'){const id=Number(form.dataset.eventId);const result=await eventAction('comment_edit',id,{body:values.body},form);if(result)closeDialog(q('[data-st-manage]'));return}
   if(form.dataset.stForm==='file-operation'){await submitFileOperation(form,values);return}
   if(form.dataset.stForm==='task'){
    const body=taskBody(form);
    if(form.dataset.taskId&&body.executor&&body.executor!=='human'&&!confirm('保存后会取消旧AI运行并生成新的待授权请求，已产生的文档保留。是否继续？'))return;
    const result=await send(form.dataset.taskId?'/tasks/'+form.dataset.taskId+'/edit':'/tasks',body,form,form.dataset.taskId?'任务已修改':'任务已发布');if(!result)return;
    const changed=JSON.stringify(body)!==JSON.stringify(taskBody(form));form.dataset.taskId=result.task_id;form.dataset.revision=result.revision;
    if(changed){draft(form);form.querySelector('[type=submit]').textContent='保存修改';message('任务已确认保存，新输入仍保留，可继续编辑。')}else{save(cache+':draft:'+body.workspace_id,null);closeDialog(q('[data-st-editor]'))}
    await refresh(true);if(!changed)await openTask(result.task_id);if(result.files_error)message(result.files_error,true);
   }else if(form.dataset.stForm==='file-create'){
    const id=form.dataset.workspace,path=form.dataset.path,name=values.name.trim();if(!name||/[\\/:*?"<>|]/.test(name)||name==='.'||name==='..'||/[. ]$/.test(name))throw Error('名称不能包含路径分隔符或 Windows 不支持的字符');
    const target=(path?path+'/':'')+name;
    if(form.dataset.kind==='directory'){const result=await send('/workspaces/'+encodeURIComponent(id)+'/directory',{path:target},form,'文件夹已就绪');if(result){closeDialog(q('[data-st-manage]'));if(workspaceID===id&&filePath===path)await loadFiles()}}
    else{if(form.dataset.fileSaving)return;form.dataset.fileSaving='true';try{await queueFiles([new File([values.content||''],name,{type:'text/markdown'})],id,path,true)}finally{delete form.dataset.fileSaving}if(alive)closeDialog(q('[data-st-manage]'))}
   }else if(form.dataset.stForm==='member-add'){await addSelectedMembers(form);
   }else if(form.dataset.stForm==='manage'){
    const kind=form.dataset.kind,path=kind==='create'?'/workspaces':'/workspaces/'+workspaceID+(kind==='rename'?'/rename':'/members');const body=kind==='create'||kind==='rename'?{name:values.name}:{email:values.email,permission:values.permission};const result=await send(path,body,form,'工作区信息已保存');if(result){closeDialog(q('[data-st-manage]'));if(kind==='create')navigate('workspace',result.workspace.id);else await refresh(true)}
   }else if(detail){const taskID=detailID,action=form.dataset.stForm==='comment'?'comment':form.dataset.action,key=cache+(form.dataset.stForm==='comment'?':comment:'+taskID:':action:'+taskID+':'+action),stored=JSON.stringify(read(key,''));let body=values.body||'';if(values.delivery_url||values.delivery_name||values.delivery_size){if(!values.delivery_name?.trim()||!values.delivery_size?.trim()||!/^https?:\/\//i.test(values.delivery_url||''))throw Error('请填写交付文件名、大小和完整的 HTTP/HTTPS 链接');body+='\n\n外部交付\n文件：'+values.delivery_name+'\n大小：'+values.delivery_size+'\n链接：'+values.delivery_url}if(body.length>4000)throw Error('交付说明过长，请缩短后提交');const attachments=attachmentDraft(taskID,action),confirmed=attachments.filter(a=>a.state==='uploaded').map(a=>a.id);if(attachments.some(a=>a.state!=='uploaded')&&!confirm('部分附件尚未确认。仅发送文字和已确认的附件？未完成项会保留在草稿。'))return;if(!body.trim()&&!confirmed.length)throw Error('请填写说明或添加已确认的附件');const result=await send('/tasks/'+taskID+'/'+action,{revision:detail.task.revision,body,mentions:values.mention?[values.mention]:[],...(form.dataset.stForm==='comment'&&commentDraft(taskID).replyTo?.id?{reply_to_event_id:commentDraft(taskID).replyTo.id}:{}),...(confirmed.length?{attachment_ids:confirmed}:{})},form,eventNames[action]);if(result)clearSentAttachments(taskID,action,confirmed);if(result){if(JSON.stringify(read(key,''))===stored)save(key,'');await refresh();if(detailID===taskID)await openTask(taskID)}}
  }catch(error){message(error.message||String(error),true)}};
  const input=event=>{
   if(event.target.closest("[data-st-form=event-edit]")){save(cache+':event-edit:'+event.target.closest("form").dataset.eventId,event.target.value);return}

   if(event.target.matches('[data-st-member-search]')){const p=memberPicker;if(!p)return;p.controller?.abort();p.generation++;p.query=event.target.value;p.candidates=[];p.next='';p.loading=true;p.error='';renderMemberCandidates();clearTimeout(memberSearchTimer);memberSearchTimer=setTimeout(()=>loadMemberCandidates(),250);return}
const form=event.target.closest('[data-st-form]');if(form?.dataset.stForm==='task')draft(form);if(form?.dataset.stForm==='comment')saveCommentDraft();if(form?.dataset.stForm==='action')save(cache+':action:'+detailID+':'+form.dataset.action,Object.fromEntries(new FormData(form)));if(event.target.matches('[data-st-file-search]')){fileSearch=event.target.value;if(filesWorkspace===workspaceID&&filesPath===filePath)renderFiles()}if(event.target.matches('[data-st-search]')){search=event.target.value;clearTimeout(searchTimer);rememberPreferences();searchTimer=setTimeout(()=>{offset=0;writeRoute(true);refresh()},300)}};
  const change=async event=>{
   if(event.target.matches('[data-st-project]')){const form=event.target.form;if(form.dataset.taskId){event.target.value=form.dataset.projectId||'';message('已有任务请通过项目中的归类操作调整归属，当前编辑保留。');return}form.dataset.projectId=event.target.value;const body=taskBody(form);draft(form);await editorMembers(form.elements.workspace_id.value,body);return}

   if(event.target.matches('[data-st-file-select-all]')){for(const f of visibleFiles())event.target.checked?selectedFiles.add(f.path):selectedFiles.delete(f.path);renderFiles();return}
   if(event.target.matches('[data-st-file-select]')){event.target.checked?selectedFiles.add(event.target.dataset.stFileSelect):selectedFiles.delete(event.target.dataset.stFileSelect);renderFiles();return}
   if(event.target.dataset.stFileFilter){const k=event.target.dataset.stFileFilter,v=event.target.value;if(k==='scope'){fileScope=v;selectedFiles.clear();await loadFiles();return}if(k==='type')fileType=v;if(k==='uploader')fileUploader=v;if(k==='from')fileFrom=v;if(k==='to')fileTo=v;if(k==='sort')fileSort=v;rememberFileFilters();renderFiles();return}
try{
   if(event.target.matches('[data-st-form=comment] [name=mention]')){saveCommentDraft();return}
   if(event.target.matches('[data-ai-engine],[data-ai-server],[data-ai-project]')){ai?.choose(event.target.form);draft(event.target.form);return}
   if(event.target.matches('[data-st-attachment-input]')){const input=event.target,selected=Array.from(input.files),form=input.closest('[data-st-form]');input.value='';await addAttachments(form,selected,input.dataset.retryId||'');return}

   if(event.target.matches('[data-st-member-select]')){const p=memberPicker,c=p?.candidates.find(c=>c.id===event.target.dataset.stMemberSelect);if(c){if(event.target.checked)p.selected.set(c.id,{...c,state:'selected'});else p.selected.delete(c.id);memberSelection()}return}

   if(event.target.matches('[data-st-team],[data-st-scope],[data-st-state],[data-st-sort]')){workspaceID=q('[data-st-team]').value;scope=q('[data-st-scope]').value;state=q('[data-st-state]').value;sort=q('[data-st-sort]').value;offset=0;rememberPreferences();writeRoute(true);await refresh();return}
   if(event.target.matches('[data-st-form="task"] [name=workspace_id]')){const form=event.target.form;if(form.dataset.taskId){event.target.value=form.dataset.sourceId;message('编辑任务保留原工作区归属。',true);draft(form);return}form.dataset.sourceId=event.target.value;form.elements.assignee_id.innerHTML='<option value="">读取成员后选择</option>';form.elements.document_path.value='';q('[data-st-collaborators]').replaceChildren();q('[data-st-picker]').hidden=true;delete form.dataset.stOperation;await Promise.all([editorProjects(event.target.value),ai?.load(form)]);draft(form);return}
   if(event.target.matches('[data-st-upload]')){const input=event.target,selected=Array.from(input.files);input.value='';await queueFiles(selected)}
   if(event.target.matches('[name=assignee_id]')){root.querySelectorAll('[data-st-person-role]').forEach(node=>node.textContent=node.dataset.stPersonRole===event.target.value?'负责人':'')}
  }catch(error){operationError=error.message||String(error);message(operationError,true)}};
  const keydown=event=>{if(event.key==='Enter'&&event.target.matches('[data-st-member-search]')){event.preventDefault();loadMemberCandidates();return}if(event.key==='Enter'&&event.target.matches('[data-st-form=member-add] [name=manual_email]')){event.preventDefault();q('[data-st=member-email]').click();return}if(event.key==='Escape'){for(const dialog of [q('[data-st-preview]'),q('[data-st-manage]'),q('[data-st-editor]'),q('[data-st-detail]')])if(dialog.open){event.preventDefault();event.stopPropagation();dialog.close();return}}};
  const pop=()=>{if(!location.hash.startsWith('#serein/'))return;closeDialog(q('[data-st-detail]'));parseRoute();refresh(true).then(()=>{if(detailID)openTask(detailID)});emitRoute()};
  const online=()=>refresh(true),poll=setInterval(()=>{if(view!=='projects'&&!document.hidden&&!refreshing&&Date.now()-lastRefresh>25000)refresh()},10000);
  root.addEventListener('paste',paste);root.addEventListener('dragover',dragover);root.addEventListener('drop',drop);root.addEventListener('click',click);root.addEventListener('submit',submit);root.addEventListener('input',input);root.addEventListener('change',change);root.addEventListener('keydown',keydown);window.addEventListener('online',online);window.addEventListener('popstate',pop);
  const beforeUnload=event=>{if(unsavedPastes.size||queue.some(item=>item.generated&&item.file&&!item.draftSaved)){event.preventDefault();event.returnValue=''}};window.addEventListener('beforeunload',beforeUnload);
  async function restoreUploadDrafts(){for(const item of queue){if(!item.generated||!item.draftSaved||item.state==='done')continue;const file=await uploadDraft('get',cache+':'+item.key);if(!alive)return;if(file instanceof Blob){item.file=file;item.error=item.sent?'正文已恢复，上次结果仍待核对；可核对后重试。':'正文草稿已恢复，可重试或保存到本地。'}else{item.draftSaved=false;item.error='本地正文草稿尚未取得，请选择已保存的文件后重试。'}renderQueue()}}
  restorePreferences();parseRoute();pendingUI();renderQueue();restoreUploadDrafts();const cached=read(cache+':snapshot',null);if(cached?.data?.account_id===accountID){data=cached.data;render();freshness(true);message('正在更新…')}else title();
  refresh(true).then(()=>{if(detailID)openTask(detailID)});
  return {refresh,setView(next){navigate(next)},destroy(){closeMenu(false);document.removeEventListener('pointerdown',outsideMenu,true);root.removeEventListener('contextmenu',contextMenu);root.removeEventListener('keydown',menuKey);for(const d of downloads.values())d.controller?.abort();planning?.destroy();ai?.destroy();for(const c of attachmentControllers.values())c.abort();attachmentFiles.clear();clearFileURLs();root.removeEventListener('paste',paste);root.removeEventListener('dragover',dragover);root.removeEventListener('drop',drop);workflow?.destroy();disposeMemberPicker();alive=false;generation++;detailGeneration++;editorGeneration++;controller?.abort();for(const item of queue)item.controller?.abort();fileGeneration++;storageGeneration++;clearInterval(poll);clearTimeout(searchTimer);window.removeEventListener('beforeunload',beforeUnload);window.removeEventListener('online',online);window.removeEventListener('popstate',pop);root.removeEventListener('click',click);root.removeEventListener('submit',submit);root.removeEventListener('input',input);root.removeEventListener('change',change);root.removeEventListener('keydown',keydown);root.querySelectorAll('dialog').forEach(closeDialog);root.replaceChildren()}};
 }};
})();
