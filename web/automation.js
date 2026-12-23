// Automation workbench: workflow graph, node inspector and execution history.
window.mountAutomation = (container, api, notify) => {
  const workspace = el('div', 'automationWorkspace');
  container.append(workspace);
  const add = (parent, tag, cls = '', text = '') => {
    const node = el(tag, cls, text);
    parent.append(node);
    return node;
  };
  const names = {
    waiting:'等待', running:'执行中', ok:'成功', error:'失败', skipped:'已跳过',
    blocked:'需人工处理', interrupted:'已中断', healthy:'Healthy', exited:'Exited',
    unhealthy:'Unhealthy', unknown:'未知', missing:'未部署', created:'Created',
    restarting:'Restarting', paused:'Paused', dead:'Dead'
  };
  const symbols = {
    check:'ShieldCheck', report:'FileText', backup:'Database', restore:'History',
    sync:'Database', rotate:'Layers', deploy:'Box', compare:'ChartColumn',
    restart:'RotateCw', repair:'Activity'
  };
  const recoveryStages = [
    {title:'核对故障', action:'probe', status:'waiting'},
    {title:'恢复 Web', action:'recover', status:'waiting'},
    {title:'等待健康', action:'health', status:'waiting'},
    {title:'业务巡检', action:'verify', status:'waiting'}
  ];
  const commandLabels = {
    check:'./check.sh', report:'./analyze.sh --log data/logs/access.log --top 10 --out out',
    backup:'./ops.sh backup', restore:'./ops.sh restore', sync:'./ops.sh sync',
    rotate:'./ops.sh rotate', deploy:'./deploy.sh', compare:'./ops.sh compare',
    restart:'docker compose restart web', repair:'docker compose up -d --no-build --pull never --wait web',
    probe:'docker compose ps -a --format json', health:'docker compose ps -a --format json',
    verify:'./check.sh'
  };
  const icons = {...symbols, probe:'Search', recover:'RotateCw', health:'Activity', verify:'ShieldCheck'};
  const stamp = value => value ? new Date(value * 1000).toLocaleString('zh-CN',{hour12:false}) : '—';
  const duration = (start, end) => start && end ? Math.max(0,end-start).toFixed(1)+'s' : '—';
  const stateClass = status => status === 'healthy' ? 'ok' : ['exited','unhealthy','dead'].includes(status) ? 'error' : status;
  function badge(parent, status, text = names[status] || status || '—') {
    const item=add(parent,'span','automationBadge '+stateClass(status));
    item.append(add(document.createDocumentFragment(),'i','stateDot'),document.createTextNode(text));
    return item;
  }

  let snapshot = null, preview = null, busy = false, running = false;
  let previousRun = null, disposed = false, requestPending = false, editor = null;
  let historyFilter='all', selectedRun=null, selectedStep={lane:'recovery',index:0};
  let lastGraphState = null;

  const header=add(workspace,'div','automationHeader');
  const title=add(header,'div','automationTitle');
  add(title,'h2','','自动化运维');
  const headerStatus=add(header,'div','automationHeaderStatus');
  const provider=add(headerStatus,'span','automationSource','连接中');
  const sampled=add(headerStatus,'span','automationSample','—');
  const editorButton=btn('编辑工作流',openEditor,'automationBack','Layers');
  editorButton.disabled=true;headerStatus.append(editorButton);

  const runtime=add(workspace,'div','automationRuntime');
  const services=add(runtime,'div','automationServices');
  function service(title,iconName) {
    const cell=add(services,'div','automationService');
    const glyph=add(cell,'div','automationServiceIcon');
    glyph.innerHTML=icon(iconName);
    const text=add(cell,'div');
    add(text,'b','',title);
    const status=add(text,'div','automationServiceStatus');
    return status;
  }
  const webStatus=service('Web / Nginx','Server');
  const dbStatus=service('PostgreSQL','Database');
  const watcher=add(runtime,'div','automationWatcher');
  const watcherCopy=add(watcher,'div');
  add(watcherCopy,'b','','恢复策略');
  const reason=add(watcherCopy,'div','automationWatchReason','—');
  const toggle=btn('开启自动恢复',async()=>{
    if(!snapshot||busy)return;
    busy=true; updateControls();
    try {
      await api('automation',{action:'recovery',enabled:!snapshot.recovery.enabled});
      await refresh();
    }catch(error){notify(error)}
    finally{busy=false;updateControls()}
  },'recoveryToggle');
  toggle.disabled=true;
  watcher.append(toggle);
  const rule=add(runtime,'details','automationRule');
  const ruleHead=add(rule,'summary','','规则');
  ruleHead.title='查看自动恢复条件';
  ruleHead.insertAdjacentHTML('afterbegin',icon('ShieldCheck'));
  add(rule,'p','','Web 连续 2 次停止或不健康、数据库健康且资源正常时尝试恢复。每次故障最多执行一次，随后复验。冷却 60 秒，重启运维台后需要重新开启。');

  const board=add(workspace,'div','automationGrid');
  const canvas=add(board,'section','automationGraph');
  const graphHeader=add(canvas,'div','automationGraphHeader');
  const graphTitle=add(graphHeader,'h3','','执行流程');
  const graphControls=add(graphHeader,'div','automationGraphControls');
  const backLive=btn('返回实时',()=>{
    selectedRun=null; selectedStep={lane:'recovery',index:0};
    renderGraphs(true); renderHistory();
  },'automationBack');
  backLive.hidden=true;
  graphControls.append(backLive);
  add(graphControls,'span','automationLegend','节点可点击');

  const recoveryLane=add(canvas,'section','automationLane');
  const recoveryHead=add(recoveryLane,'div','automationLaneHead');
  const recoveryName=add(recoveryHead,'div','automationLaneName');
  add(recoveryName,'b','','故障自愈');
  const recoveryMeta=add(recoveryName,'span','automationLaneMeta','');
  const recoveryOutcome=add(recoveryHead,'div','automationLaneOutcome');
  const recoveryTimeline=add(recoveryLane,'div','automationTimeline automationFlow');

  const workflowLane=add(canvas,'section','automationLane');
  const workflowHead=add(workflowLane,'div','automationLaneHead');
  const workflowName=add(workflowHead,'div','automationLaneName');
  add(workflowName,'b','','任务编排');
  const workflowMeta=add(workflowName,'span','automationLaneMeta','');
  const workflowOutcome=add(workflowHead,'div','automationLaneOutcome');
  const taskTimeline=add(workflowLane,'div','automationTimeline automationFlow');

  const form=add(workflowLane,'form','automationForm');
  const presets=add(form,'div','automationPresets');
  for(const [name,command] of [
    ['备份验证','检查服务，备份并恢复演练'],
    ['发布归档','生成报告，同步入库，七天归档'],
    ['服务恢复','恢复服务，检查服务']
  ]) {
    presets.append(btn(name,()=>{
      question.value=command;
      question.dispatchEvent(new Event('input'));
      question.focus();
    }));
  }
  const composer=add(form,'div','automationComposer');
  const question=add(composer,'textarea');
  question.placeholder='输入运维任务，例如检查服务，备份并恢复演练';
  question.maxLength=360; question.rows=2; question.required=true;
  question.setAttribute('aria-label','运维任务');
  const actionRow=add(composer,'div','automationActions');
  const previewButton=add(actionRow,'button','automationOutline','生成计划');
  previewButton.type='submit';
  const launchButton=btn('执行计划',executePlan,'automationPrimary','Play');
  actionRow.append(launchButton);
  const taskNotice=add(workflowLane,'div','automationTaskNotice');
  taskNotice.setAttribute('role','status');

  const inspector=add(board,'aside','automationInspector');
  const inspectHeader=add(inspector,'div','automationInspectorHeader');
  add(inspectHeader,'h3','','节点详情');
  const nodeStatus=add(inspectHeader,'div');
  const nodeName=add(inspector,'h4','automationNodeTitle','选择流程节点');
  const fields=add(inspector,'dl','automationFields');
  const codeTitle=add(inspector,'div','automationSectionTitle','执行动作');
  const command=add(inspector,'pre','automationCommand','—');
  const resultTitle=add(inspector,'div','automationSectionTitle','执行回执');
  const receipt=add(inspector,'div','automationReceipt','等待执行');
  const backupLink=add(inspector,'div','automationArtifact');
  const artifactIcon=add(backupLink,'span');
  artifactIcon.innerHTML=icon('Database');
  const artifact=add(backupLink,'code');
  backupLink.hidden=true;

  const history=add(workspace,'section','automationHistory');
  const historyHeader=add(history,'div','automationHistoryHeader');
  add(historyHeader,'h3','','执行历史');
  const filters=add(historyHeader,'div','automationFilters');
  for(const [value,label] of [['all','全部'],['recovery','自愈'],['workflow','编排']]) {
    const b=btn(label,()=>{historyFilter=value;renderHistory()});
    b.dataset.filter=value; filters.append(b);
  }
  const tableWrap=add(history,'div','automationHistoryScroll');
  const table=add(tableWrap,'table','automationHistoryTable');
  const thead=add(table,'thead'), tr=add(thead,'tr');
  for(const label of ['任务','开始时间','耗时','步骤','结果',''])add(tr,'th','',label);
  const historyRows=add(table,'tbody');
  const editorHost=add(workspace,'div','automationEditorHost');editorHost.hidden=true;

  function closeEditor(){
    editor?.dispose();editor=null;editorHost.hidden=true;
    runtime.hidden=board.hidden=history.hidden=false;
    header.hidden=false;updateControls();
  }
  function openEditor(){
    if(!snapshot||snapshot.role!=='管理员'||editor)return;
    const data=graphData();
    const graph=preview?.graph||data.workflow?.graph||null;
    runtime.hidden=board.hidden=history.hidden=header.hidden=true;
    editorHost.hidden=false;
    editor=window.mountWorkflowEditor(editorHost,api,{
      graph,catalog:snapshot.catalog, workers:snapshot.workers,flows:snapshot.flows,
      onBack:closeEditor,
      onApply:plan=>{
        if(disposed)return;
        preview=plan;selectedRun=null;selectedStep={lane:'workflow',index:0};
        taskNotice.textContent='流程已校验，可执行';
        closeEditor();renderGraphs(true);
      }
    });
  }

  question.oninput=()=>{
    preview=null; selectedRun=null;
    renderGraphs(true); updateControls();
  };
  form.onsubmit=async event=>{
    event.preventDefault();
    if(busy||running||!question.value.trim())return;
    preview=null;selectedRun=null;busy=true;
    taskNotice.textContent='正在规划…';
    renderGraphs(true);updateControls();
    try{
      const result=await api('automation',{action:'preview',q:question.value.trim()});
      if(disposed)return;
      preview=result;
      selectedStep={lane:'workflow',index:0};
      taskNotice.textContent='核对节点顺序后执行';
    }catch(error){taskNotice.textContent=error.message}
    finally{busy=false;renderGraphs(true);updateControls()}
  };

  async function executePlan() {
    if(!preview||busy||running)return;
    const plan=preview;preview=null;running=true;
    previousRun=snapshot?.workflows[0]?.id;
    taskNotice.textContent='正在提交计划…';
    renderFlow(taskTimeline,plan.steps,'workflow');
    updateControls();
    try{
      const result=await api('automation',{action:'execute',token:plan.token});
      taskNotice.textContent=result.message||'请核对执行记录';
      if(result.workflow)renderFlow(taskTimeline,result.workflow.steps,'workflow');
      await refresh();
    }catch(error){taskNotice.textContent=error.message}
    finally{running=false;updateControls();await refresh()}
  }

  function toRecovery(item) {
    const steps=item?.steps||recoveryStages;
    return steps.map((step,i)=>({...step,action:recoveryStages[i]?.action}));
  }

  function graphData() {
    const liveRecovery=snapshot?.recovery.current||snapshot?.recoveries[0];
    const liveWorkflow=snapshot?.workflows[0];
    const record=selectedRun && historyRecords().find(item=>item.id===selectedRun);
    if(record) return {
      recovery:record.kind==='recovery'?record:liveRecovery,
      workflow:record.kind==='workflow'?record:liveWorkflow, historical:record
    };
    return {recovery:liveRecovery,workflow:liveWorkflow, historical:null};
  }

  function workflowSteps(data) {
    if(preview&&!data.historical)return preview.steps;
    if(running&&data.workflow?.id===previousRun&&!data.historical)return lastGraphState?.workflow||[];
    return data.workflow?.steps||[];
  }

  function renderFlow(target,steps,lane) {
    target.replaceChildren();
    if(!steps.length) {
      const empty=add(target,'div','automationEmpty');
      empty.innerHTML=icon('Layers');
      add(empty,'span','','选择快捷任务或输入操作，生成执行流程');
      return;
    }
    for(const [i,step] of steps.entries()) {
      const item=btn('',()=>{
        selectedStep={lane,index:i};
        renderGraphs(true);
      },'automationNode '+step.status);
      item.setAttribute('aria-label',step.title+' '+(names[step.status]||step.status));
      item.setAttribute('aria-pressed',String(selectedStep.lane===lane&&selectedStep.index===i));
      const top=add(item,'span','automationNodeTop');
      const glyph=add(top,'span','automationNodeIcon');
      glyph.innerHTML=icon(icons[step.action]||'Terminal');
      const number=add(top,'span','automationNodeIndex',String(i+1).padStart(2,'0'));
      number.title='执行顺序';
      add(item,'strong','',step.title);
      const bottom=add(item,'span','automationNodeBottom');
      bottom.append(badge(document.createDocumentFragment(),step.status,names[step.status]||step.status));
      if(typeof step.elapsed==='number')add(bottom,'time','',step.elapsed+'s');
      target.append(item);
      if(i<steps.length-1) {
        const edge=add(target,'span','automationEdge '+(step.status==='ok'?'ok':''));
        edge.setAttribute('aria-hidden','true');
      }
    }
  }

  function renderGraphs(force=false) {
    const data=graphData(), recovery=toRecovery(data.recovery), workflow=workflowSteps(data);
    const current=JSON.stringify([recovery,workflow,data.recovery?.status,data.workflow?.status,selectedStep,selectedRun,preview?.source]);
    if(!force&&current===lastGraphState?.key)return;
    lastGraphState={key:current,workflow};
    backLive.hidden=!data.historical;
    graphTitle.textContent=data.historical?'历史执行 · '+data.historical.id.slice(0,8):'执行流程';
    recoveryMeta.textContent=data.recovery?'#'+data.recovery.id.slice(0,8):
      (snapshot?.recovery.enabled?'等待异常事件':'尚未启动');
    recoveryOutcome.replaceChildren();
    if(data.recovery) {
      badge(recoveryOutcome,data.recovery.status);
      add(recoveryOutcome,'time','',duration(data.recovery.started,data.recovery.ended));
    }else add(recoveryOutcome,'span','automationSource','连续 2 次采样');
    workflowMeta.textContent=preview&&!data.historical?preview.source:
      data.workflow?.source||'本机规划';
    workflowOutcome.replaceChildren();
    if(preview&&!data.historical)badge(workflowOutcome,'waiting','待执行');
    else if(data.workflow){badge(workflowOutcome,data.workflow.status);add(workflowOutcome,'time','',duration(data.workflow.started,data.workflow.ended))}
    renderFlow(recoveryTimeline,recovery,'recovery');
    renderFlow(taskTimeline,workflow,'workflow');
    renderInspector(data,recovery,workflow);
  }

  function renderInspector(data,recovery,workflow) {
    let steps=selectedStep.lane==='recovery'?recovery:workflow;
    let step=steps[selectedStep.index];
    if(!step){
      selectedStep={lane:'recovery',index:0};
      steps=recovery;step=steps[0];
    }
    nodeStatus.replaceChildren();
    fields.replaceChildren();
    backupLink.hidden=true;
    if(!step){
      nodeName.textContent='选择流程节点';
      command.textContent='—';
      receipt.textContent='等待执行';
      return;
    }
    nodeName.textContent=step.title;
    badge(nodeStatus,step.status);
    const record=selectedStep.lane==='recovery'?data.recovery:data.workflow;
    for(const [label,value] of [
      ['作用域','当前 Logops 项目'],
      ['开始时间',stamp(step.started)],
      ['结束时间',stamp(step.ended)],
      ['耗时',typeof step.elapsed==='number'?step.elapsed+'s':'—']
    ]) {
      add(fields,'dt','',label);add(fields,'dd','',value);
    }
    let text=commandLabels[step.action]||'—';
    if(step.action==='recover'){
      text=record?.observed==='unhealthy'?'docker compose restart --timeout 10 web':'docker compose start web';
    }
    if(step.action==='restore'){
      const prior=steps.slice(0,selectedStep.index).find(x=>x.action==='backup'&&x.backup_id);
      if(prior)text+=' '+prior.backup_id;
    }
    command.textContent=text;
    codeTitle.textContent=step.status==='waiting'||step.status==='skipped'?'预定动作':'执行动作';
    receipt.textContent=step.detail|| (step.status==='waiting'?'等待前置条件':step.status==='running'?'正在等待执行结果':'—');
    receipt.dataset.status=step.status;
    resultTitle.textContent=step.status==='waiting'?'执行回执（待执行）':'执行回执';
    if(step.backup_id){
      artifact.textContent=step.backup_id;
      artifact.title='归档标识';
      backupLink.hidden=false;
    }
  }

  function historyRecords() {
    if(!snapshot)return [];
    return [
      ...snapshot.recoveries.map(item=>({...item,kind:'recovery'})),
      ...snapshot.workflows.map(item=>({...item,kind:'workflow'}))
    ].sort((a,b)=>b.started-a.started);
  }

  function renderHistory() {
    for(const b of filters.children)b.setAttribute('aria-pressed',String(b.dataset.filter===historyFilter));
    const records=historyRecords().filter(item=>historyFilter==='all'||item.kind===historyFilter);
    const key=JSON.stringify([records.map(item=>[item.id,item.status,item.ended,item.steps.map(s=>s.status)]),selectedRun]);
    if(historyRows.dataset.key===key)return;
    historyRows.dataset.key=key;historyRows.replaceChildren();
    if(!records.length){
      const row=add(historyRows,'tr');
      const cell=add(row,'td','automationHistoryEmpty','暂无执行历史');
      cell.colSpan=6;
    }
    for(const item of records.slice(0,15)){
      const row=add(historyRows,'tr',selectedRun===item.id?'selected':'');
      const job=add(row,'td','automationJob');
      const symbol=add(job,'span','automationJobIcon');
      symbol.innerHTML=icon(item.kind==='recovery'?'Activity':'Layers');
      const title=add(job,'span');
      add(title,'b','',item.kind==='recovery'?'Web 自动恢复':'任务编排');
      add(title,'small','','#'+item.id.slice(0,8));
      add(row,'td','',stamp(item.started));
      add(row,'td','automationMono',duration(item.started,item.ended));
      add(row,'td','automationMono',item.steps.filter(step=>step.status==='ok').length+'/'+item.steps.length);
      badge(add(row,'td'),item.status);
      const open=btn('查看',()=>{
        selectedRun=item.id;preview=null;
        selectedStep={lane:item.kind,index:Math.max(0,item.steps.findIndex(step=>step.status==='error'))};
        renderGraphs(true);renderHistory();
        canvas.scrollIntoView({behavior:'smooth',block:'nearest'});
      },'automationInspectLink','ArrowUpRight');
      add(row,'td','automationRowAction').append(open);
    }
  }

  function updateControls() {
    if(!snapshot)return;
    const admin=snapshot.role==='管理员';
    editorButton.hidden=!admin;editorButton.disabled=busy||running;
    const otherJob=snapshot.workflows[0]?.status==='running'||snapshot.recovery.current?.status==='running';
    toggle.hidden=!admin;toggle.disabled=busy;
    toggle.textContent=snapshot.recovery.enabled?'关闭自动恢复':'开启自动恢复';
    toggle.classList.toggle('enabled',snapshot.recovery.enabled);
    previewButton.disabled=!admin||busy||running||otherJob;
    launchButton.disabled=!admin||!preview||busy||running||otherJob;
    question.disabled=!admin||busy||running;
    presets.querySelectorAll('button').forEach(b=>b.disabled=question.disabled);
  }

  async function refresh() {
    if(disposed||requestPending)return;
    requestPending=true;
    try{
      const value=await api('automation');
      if(disposed)return;
      snapshot=value;
      provider.textContent=value.ai?'DeepSeek 已连接':'本机规划';
      sampled.textContent=value.runtime?.sampled?'采样 '+new Date(value.runtime.sampled*1000).toLocaleTimeString('zh-CN',{hour12:false}):'等待采样';
      for(const [node,status] of [[webStatus,value.runtime?.web],[dbStatus,value.runtime?.db]]){
        node.replaceChildren();badge(node,status||'unknown');
      }
      const recovery=value.recovery;
      reason.textContent=(recovery.enabled?'监控已开启':'监控已关闭')+' · '+recovery.reason;
      if(recovery.enabled&&recovery.cooldown)reason.textContent+=' · 冷却 '+recovery.cooldown+'s';
      renderGraphs();renderHistory();updateControls();
    }catch(error){if(!disposed)notify(error)}
    finally{requestPending=false}
  }
  refresh();
  const timer=setInterval(refresh,1500);
  return {dispose:()=>{disposed=true;clearInterval(timer);editor?.dispose()}};
};
