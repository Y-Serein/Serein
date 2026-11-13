/* AI assignment belongs to the ordinary task editor and its result belongs to the task. */
(()=>{
 const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 const options=(items,value)=>items.map(x=>`<option value="${esc(x.id)}" ${x.id===value?'selected':''}>${esc(x.name||x.id)}</option>`).join('');
 const labels={pending:'待授权',queued:'已排队',running:'执行中',submitted:'成果待验收',failed:'失败',unknown:'结果待核对',cancelled:'已取消',completed:'已完成'};
 window.SereinTaskAI={create({request,accountID,refreshTask,saveFile,message}){
  let alive=true;const requests=new WeakMap(),controllers=new Set(),pending=new Map(),sending=new Set(),terminals=new Set();
  function fields(previous={},editing=false){
   const engine=previous.executor||'human',a={project_id:previous.project_id||'',...(previous.ai||{})};
   return `<label>执行者<select name="executor" data-ai-engine>${options([{id:'human',name:'真人'},{id:'codex',name:'Codex'},{id:'claude',name:'Claude'}],engine)}</select></label>
    ${editing?'<p class="st-note">保存新的执行配置会取消旧AI运行，已有成果保留；新运行需要重新授权。</p>':''}<section class="st-ai-assignment" data-ai-fields ${engine==='human'?'hidden':''}>
     <div class="st-section-head"><strong>AI执行配置</strong><button class="st-link" type="button" data-ai-refresh>重新读取</button></div>
     <p class="st-note" data-ai-notice role="status">正在读取服务器及模型版本…</p>
     <div class="st-form-grid"><label>Mesh执行服务器<select name="ai_server" data-ai-server><option value="${esc(a.mesh_server_id||'')}">正在读取服务器…</option></select></label><label>模型版本<select name="ai_model" data-ai-model><option value="${esc(a.model||'')}">${esc(a.model||'请先选择服务器')}</option></select></label></div>
     <label>项目<select name="ai_project" data-ai-project><option value="${esc(a.project_id||'')}">${a.project_id?'正在读取项目…':'新建项目'}</option></select></label><label data-ai-new-project>新项目名称<input name="ai_project_name" maxlength="80" value="${esc(a.project_name||'')}" placeholder="中文自动转拼音，英文保留"></label>
     <details><summary>运行范围</summary><label>最长执行秒数<input name="ai_seconds" type="number" min="1" max="3600" value="${Number(a.max_seconds)||600}"></label><label>成果保存节点<select name="ai_archive"><option value="${esc(a.archive_worker_id||'')}">自动选择B归档节点</option></select></label><label><input type="checkbox" name="ai_archive_after" ${a.archive_after?'checked':''}>完成后另存全过程归档</label></details>
     <p class="st-note">过程文件保存在 TF001/项目目录/work/，最终文档保存在 deliverables/；超过2个交付文档下载ZIP。发布后由你核对并授权执行。</p>
    </section>`;
  }
  function body(form){
   const v=Object.fromEntries(new FormData(form));if(!v.executor||v.executor==='human')return {executor:'human'};
   return {executor:v.executor,ai:{mesh_server_id:v.ai_server||'',model:v.ai_model||'',project_id:v.ai_project||'',project_name:v.ai_project_name||'',max_seconds:Number(v.ai_seconds)||600,archive_worker_id:v.ai_archive||'',archive_after:!!v.ai_archive_after}};
  }
  function notice(form,text,error=false){const n=form.querySelector('[data-ai-notice]');if(n){n.textContent=text;n.classList.toggle('st-error',error)}}
  function choose(form){
   const engine=form.elements.executor?.value||'human',block=form.querySelector('[data-ai-fields]');if(!block)return;
   block.hidden=engine==='human';const label=form.querySelector('[data-ai-responsibility]');if(label)label.textContent=engine==='human'?'负责人':'验收负责人';
   if(engine!=='human'&&!form.elements.assignee_id.value)form.elements.assignee_id.value=accountID;
   const state=requests.get(form);if(!state?.data)return;
   const servers=state.data.mesh_servers||[],workers=state.data.workers||[],select=form.elements.ai_server;
   if(!select.value&&servers.length===1)select.value=servers[0].id;
   const worker=workers.find(w=>w.mesh_server_id===select.value&&!w.revoked&&w.role==='execution');
   const selected=form.elements.ai_model.value,models=(worker?.capabilities?.models||[]).filter(m=>m.engine===engine&&m.available);
   form.elements.ai_model.innerHTML='<option value="">请选择实际可用模型</option>'+options(models.map(m=>({id:m.id,name:(m.name||m.id)+(m.name&&m.name!==m.id?' · '+m.id:'')+(m.source==='configured'?' · 本机配置':m.source==='cache'?' · 本机模型列表':'')})),selected);
   if(!form.elements.ai_model.value&&models.length===1)form.elements.ai_model.value=models[0].id;
   const live=worker?.last_seen&&Date.now()-new Date(worker.last_seen).getTime()<60000;
   notice(form,worker&&models.length&&!worker.capabilities?.interactive?'此服务器的交互终端尚未准备，请在Mesh中重新准备AI；任务草稿保留。':!worker?'此服务器尚未准备AI，请在Mesh客户端的“本机发布”中启用；草稿可继续保存。':!models.length?(worker.capabilities?.message||'此工具尚未报告可用模型，请在Mesh中重新检查。'):!live?'服务器当前未连接。保留上次确认的模型列表；可登记任务，授权后等待服务器恢复。':worker.capabilities?.message||'服务器已连接，请选择具体模型版本。',!worker||!models.length);
   form.querySelector('[data-ai-new-project]').hidden=!!form.elements.ai_project.value;
  }
  async function load(form){
   if(!form.elements.executor)return;
   const previous=requests.get(form);previous?.controller?.abort();const controller=new AbortController(),id=form.elements.workspace_id.value;
   controllers.add(controller);const state={controller,data:null};requests.set(form,state);
   try{
    const data=await request('/workflow?workspace='+encodeURIComponent(id),{signal:controller.signal,timeoutMs:15000});
    if(!alive||!form.isConnected||requests.get(form)!==state||form.elements.workspace_id.value!==id)return;
    const selectedServer=form.elements.ai_server.value,selectedProject=form.elements.ai_project.value,selectedArchive=form.elements.ai_archive.value;
    state.data=data;
    form.elements.ai_server.innerHTML='<option value="">请选择服务器</option>'+options(data.mesh_servers||[],selectedServer);
    form.elements.ai_project.innerHTML='<option value="">新建项目</option>'+options(data.projects||[],selectedProject);
    const archives=(data.workers||[]).filter(w=>!w.revoked&&['archive','legacy'].includes(w.role||'legacy'));
    form.elements.ai_archive.innerHTML='<option value="">自动选择B归档节点</option>'+options(archives,selectedArchive);
    choose(form);
   }catch(error){if(alive&&requests.get(form)===state&&!controller.signal.aborted)notice(form,(error.message||'AI配置尚未读取')+'；真人任务仍可发布，AI草稿保留，可重新读取。',true)}finally{controllers.delete(controller)}
  }
  function summary(run,canManage){
   if(!run)return '';
   const receipt=run.result||{};
   return `<section class="st-ai-run"><div class="st-section-head"><h3>${run.engine==='claude'?'Claude':'Codex'}执行</h3><span class="st-state">${esc(labels[run.status]||run.status)}</span></div><dl><dt>模型版本</dt><dd>${esc(run.model||'服务器默认配置')}</dd><dt>执行服务器</dt><dd>${esc(run.server)}</dd><dt>项目目录</dt><dd>${esc('TF001/'+run.directory)}</dd></dl>${receipt.execution_model?`<p class="st-note">实际执行配置：${esc(receipt.execution_model)}</p>`:''}${receipt.output?`<details><summary>执行结果</summary><pre>${esc(receipt.output)}</pre></details>`:''}<div class="st-actions">${canManage&&run.interactive&&['queued','running','submitted','failed','unknown'].includes(run.status)?`<button type="button" class="st-button" data-ai-terminal="${esc(run.id)}">打开执行终端</button>`:''}${canManage&&run.status==='pending'?`<button type="button" class="st-button st-primary" data-ai-approve="${esc(run.id)}">核对并授权执行</button>`:''}${canManage&&['pending','queued','running'].includes(run.status)?`<button type="button" class="st-button" data-ai-cancel="${esc(run.id)}">取消AI运行</button>`:''}${['submitted','failed','unknown'].includes(run.status)?`<button type="button" class="st-button" data-ai-deliveries="${esc(run.id)}">交付文档</button>`:''}</div><div data-ai-delivery-list></div></section>`;
  }
  async function command(action,run){
   const fingerprint=action+':'+run.id+':'+run.revision;if(sending.has(fingerprint))return;sending.add(fingerprint);try{
   if(!pending.has(fingerprint))pending.set(fingerprint,crypto.randomUUID());
   await request('/workflow/'+action+'/'+encodeURIComponent(run.id),{method:'POST',headers:{'Idempotency-Key':pending.get(fingerprint)},body:JSON.stringify({revision:run.revision})});
   pending.delete(fingerprint);await refreshTask();}finally{sending.delete(fingerprint)}
  }
  async function click(event,detail){
   const b=event.target.closest('button');if(!b)return false;
   if(b.hasAttribute('data-ai-refresh')){await load(b.closest('form'));return true}
   const run=detail?.ai;if(!run)return false;
   if(b.dataset.aiTerminal){if(!window.SereinTaskTerminal)throw Error('终端组件未能加载，请重新打开任务页');let view;view=window.SereinTaskTerminal.open({run,request,container:b.closest('.serein-task-root'),onClose:()=>terminals.delete(view)});terminals.add(view);return true}
   if(b.dataset.aiApprove){if(confirm('授权本次AI任务？\n工具：'+run.engine+'\n模型：'+(run.model||'服务器默认配置')+'\n服务器：'+run.server+'\n目录：TF001/'+run.directory+'\n最长：'+run.max_seconds+'秒\n本次模型调用可能产生所选模型账户的费用。'))await command('approve',run);return true}
   if(b.dataset.aiCancel){if(confirm('取消本次AI运行？已产生的文档保留，已发生的模型费用不会撤回。'))await command('cancel',run);return true}
   if(b.dataset.aiDeliveries){
    const target=b.closest('.st-ai-run').querySelector('[data-ai-delivery-list]');
    const data=await request('/jobs/'+run.id+'/deliverables',{timeoutMs:20000});if(!alive||!target.isConnected)return true;
    const files=data.files||[];target.replaceChildren();
    if(data.partial){const note=document.createElement('p');note.className='st-note';note.textContent='运行未完整成功，以下为已经保存的部分文档。';target.append(note)}
    const downloads=files.length>2?[{name:'交付文档.zip',label:'下载ZIP（'+files.length+'个文档）',query:''}]:files.map(f=>({name:f.name,label:f.name,query:'?file='+encodeURIComponent(f.name)}));
    for(const f of downloads){const button=document.createElement('button');button.type='button';button.className='st-link';button.textContent=f.label;let sending=false;button.onclick=async()=>{if(sending)return;sending=true;try{const response=await request('/jobs/'+run.id+'/delivery'+f.query,{raw:true,timeoutMs:90000});await saveFile(await response.blob(),f.name)}catch(e){message(e.message||String(e),true)}finally{sending=false}};target.append(button)}
    if(!files.length)target.textContent='暂无已确认的交付文档，可核对执行结果后重试。';return true;
   }
   return false;
  }
  return {fields,body,load,choose,summary,click,destroy(){alive=false;for(const t of terminals)t.destroy();terminals.clear();for(const c of controllers)c.abort();controllers.clear();pending.clear()}};
 }};
})();
