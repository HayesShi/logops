// Automatic execution only consumes an existing, server-validated preview.
// Never send raw command output or let a model reply become a command.
function logopsAutoPause(plan, request) {
  request=request.replace(/能不能|可不可以|会不会|行不行|找不找得回/g,'能否');
  if(!plan.token || !plan.steps?.length || !plan.source?.startsWith('DeepSeek +'))
    return '模型没有给出可验证的计划，已暂停。请核对后手动执行。';
  const actions=plan.steps.map(s=>s.action);
  if(actions.some(a=>!['check','report','backup','restore'].includes(a))
     || new Set(actions).size!==actions.length)
    return '计划包含需要手动确认的操作，尚未执行。';
  if(/先别做|别执行|暂不|不要执行|不执行|等等|先不|不要动|只.{0,3}(预览|建议|计划|方案)|等我确认|如果|假如|每天|定时|每周|每隔|稍后再|先.{0,4}计划|取消|暂停/.test(request))
    return '涉及条件、时间或确认要求，已停在预览。';
  if(actions.includes('restore')&&(!actions.includes('backup') || actions.indexOf('backup')>actions.indexOf('restore')))
    return '使用已有备份前请先核对计划，尚未执行。';
  if(actions.includes('backup')&&(!/备份|备个|留.{0,6}(底|副本|份)|存.{0,6}(下|起|份|副本)|拷|复制|保[存管]|副本/.test(request)
      || /(?:不要|别|不必|无需|不用|不想|不再|不需要|取消|禁止|不).{0,5}(?:保存|存一|备份|留底|副本|留一)|只读|只看|只查/.test(request)))
    return '需要先确认是否新建备份，尚未执行。';
  if(actions.includes('restore')&&(!/还原|找.{0,5}回|恢复|演练|验证|试.{0,5}用/.test(request)
      || /(?:不要|别|不用|无需|禁止|不需要|不).{0,4}(?:还原|恢复|演练|验证|找回)/.test(request)))
    return '需要先确认是否在临时库验证，尚未执行。';
  if(actions.includes('report')&&/只读|(?:别|不|禁止|取消|无需).{0,5}(?:生成|改动|报表|报告|统计)|只查|只看/.test(request))
    return '重新生成报表会更新文件，已暂停。';
  if(actions.includes('report')&&!/报告|报表|访问|统计|看了|点了|流量|来过|热门|整理|明细|日志|多少人|浏览/.test(request))
    return '计划会生成报表，请先确认是否需要。';
  return '';
}

function logopsReviewQuestion(steps) {
  const results=steps.map(s=>{
    const proof=s.status==='ok' && s.action==='restore' && s.detail?.match(/rows=(\d+).*\bPASS\b/);
    return s.title+' '+s.status+(proof?' 临时库 '+proof[1]+' 行比对通过':'');
  });
  return '只读分析，不执行操作。刚才各步的实际回执为 '+results.join('，')+
    '。用两句大白话向用户解释本次结果和下一步建议，80字以内。ok成功，error失败，skipped没执行。仅在有报告时引用一个真实统计，区分历史错误和实时状态。不要猜测原因、承诺数据安全或使用Markdown。';
}

// Automation workbench: workflow graph, node inspector and execution history.
window.mountAutomation = (container, api, notify, initialRequest = '') => {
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
  let historyFilter='all', selectedRun=null, selectedStep={lane:'workflow',index:0};
  let lastGraphState = null;
  let hiddenRun = null;
  let revising=false, needsReview=false;
  let requests=[];
  const canPlan=()=>snapshot?.role==='管理员'||snapshot?.role==='演示员';

  const header=add(workspace,'div','automationHeader');
  const title=add(header,'div','automationTitle');
  add(title,'h2','','自动化运维');
  const headerStatus=add(header,'div','automationHeaderStatus');
  const provider=add(headerStatus,'span','automationSource','连接中');
  const connectAI=btn(classroom?'如何连接':'连接 DeepSeek',()=>openKeys(),'automationBack');
  connectAI.hidden=true;
  headerStatus.append(connectAI);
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
    if(snapshot?.role!=='管理员'||busy||running)return;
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
    selectedRun=null; selectedStep={lane:'workflow',index:0};
    renderGraphs(true);renderHistory();updateControls();
  },'automationBack');
  backLive.hidden=true;
  graphControls.append(backLive);
  const workflowLane=add(canvas,'section','automationLane');

  const workflowHead=add(workflowLane,'div','automationLaneHead');
  const workflowName=add(workflowHead,'div','automationLaneName');
  add(workflowName,'b','','任务编排');
  const workflowMeta=add(workflowName,'span','automationLaneMeta','');
  const workflowOutcome=add(workflowHead,'div','automationLaneOutcome');
  const form=add(workflowLane,'form','automationForm');
  const tools=add(form,'div','automationPlanTools');
  const modes=add(tools,'div','automationFilters');
  modes.setAttribute('role','group');
  modes.setAttribute('aria-label','计划范围');
  modes.hidden=true;
  const newMode=btn('新任务',()=>switchMode(false));
  const editMode=btn('调整当前计划',()=>switchMode(true));
  modes.append(newMode,editMode);
  const presets=add(tools,'div','automationPresets');
  const examples=[
    ['演示前准备','明天要演示了，帮我看看网站有没有问题，整理一下大家都看了些什么，再帮我把数据存一份，试试能不能找回来。'],
    ['备份验证','我怕哪天数据丢了，帮我存一份，再试试看能不能找回来，别影响现在用的。'],
    ['排查异常','网页打不开了，帮我看看哪里有问题，先别重启。']
  ];
  if(!classroom)examples.push(
    ['发布归档','生成报告，同步入库，七天归档'],
    ['服务恢复','恢复服务，检查服务']
  );
  for(const [name,command] of examples) {
    presets.append(btn(name,()=>{
      question.value=command;
      question.dispatchEvent(new Event('input'));
      question.focus();
    }));
  }
  const composer=add(form,'div','automationComposer');
  const question=add(composer,'textarea');
  const placeholder='输入新需求，例如「帮我看看网站有没有问题，整理一下今天的访问情况」';
  question.placeholder=placeholder;
  question.maxLength=360; question.rows=2;question.disabled=true;
  question.value=initialRequest;
  question.setAttribute('aria-label','运维任务');
  const actionRow=add(composer,'div','automationActions');
  const previewButton=add(actionRow,'button','automationPrimary','生成计划');
  previewButton.type='submit';previewButton.disabled=true;
  const autoButton=add(actionRow,'button','automationPrimary','AI 自动执行');
  autoButton.type='submit';autoButton.disabled=true;autoButton.hidden=true;
  const autoHint=add(form,'div','automationAutoHint');
  autoHint.hidden=true;
  autoHint.textContent='自动执行仅限巡检、生成报告、备份和临时库验证。失败即停，结束后由 DeepSeek 解读结果。';
  const summaryBox=add(workflowLane,'div','automationReview');
  summaryBox.hidden=true;
  const summaryHead=add(summaryBox,'strong');
  const summaryText=add(summaryBox,'p');
  let reviewId=null;
  const taskNotice=add(form,'div','automationTaskNotice');
  taskNotice.setAttribute('role','status');
  const draft=add(form,'div','automationDraft');
  draft.hidden=true;
  const requestList=add(draft,'div','automationRequests');
  const intent=add(draft,'strong');
  const effects=add(draft,'ol');
  const taskTimeline=add(workflowLane,'div','automationTimeline automationFlow');
  const planActions=add(workflowLane,'div','automationActions automationConfirm');
  const planNotice=add(planActions,'span','automationPlanNotice');
  const reuse=btn('重填原话',()=>{
    question.value=requests[0];
    switchMode(false);
  },'automationOutline');
  const launchButton=btn('执行计划',executePlan,'automationPrimary','Play');
  planActions.append(reuse,launchButton);
  planActions.hidden=true;

  const recoveryLane=add(canvas,'section','automationLane');
  const recoveryHead=add(recoveryLane,'div','automationLaneHead');
  const recoveryName=add(recoveryHead,'div','automationLaneName');
  add(recoveryName,'b','','故障自愈');
  const recoveryMeta=add(recoveryName,'span','automationLaneMeta','');
  const recoveryOutcome=add(recoveryHead,'div','automationLaneOutcome');
  const recoveryTimeline=add(recoveryLane,'div','automationTimeline automationFlow');
  if(classroom){
    watcher.hidden=rule.hidden=recoveryLane.hidden=true;
    runtime.classList.add('automationClassroom');
  }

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
    if(classroom&&value==='recovery')continue;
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
    if(!canPlan()||editor||editorButton.disabled)return;
    const data=graphData();
    const graph=preview?.graph||data.workflow?.graph||null;
    runtime.hidden=board.hidden=history.hidden=header.hidden=true;
    editorHost.hidden=false;
    editor=window.mountWorkflowEditor(editorHost,api,{
      graph,catalog:snapshot.catalog, workers:snapshot.workers,flows:snapshot.flows,
      onBack:closeEditor,
      onApply:plan=>{
        if(disposed)return;
        showPlan(plan);
        taskNotice.textContent='流程已校验，可执行';
        closeEditor();renderGraphs(true);
      }
    });
  }

  function switchMode(adjust){
    revising=adjust;
    question.placeholder=adjust?'补充要求，例如「去掉最后一步」或「加一次巡检」':placeholder;
    taskNotice.textContent='';
    updateControls();
    question.focus();
  }

  function showPlan(plan, prompts=requests){
    summaryBox.hidden=true;reviewId=null;
    preview={...plan,expiresAt:Date.now()+300000};
    needsReview=false;
    requests=prompts;
    selectedRun=null;
    selectedStep={lane:'workflow',index:0};
    requestList.replaceChildren();
    for(const [i,request] of requests.entries()){
      const row=add(requestList,'div');
      add(row,'b','',i?'调整':'原话');
      add(row,'span','',request);
    }
    requestList.hidden=!requests.length;
    intent.textContent=plan.goal||'';
    intent.hidden=!plan.goal||plan.goal===plan.steps.map(step=>step.title).join(' → ');
    effects.replaceChildren();
    for(const step of plan.steps){
      const row=add(effects,'li');
      add(row,'b','',step.title);
      add(row,'span','',step.effect);
    }
    draft.hidden=false;
    question.value='';
    question.placeholder=placeholder;
    revising=false;
  }

  question.oninput=()=>{
    taskNotice.textContent='';
    updateControls();
  };
  form.onsubmit=async event=>{
    event.preventDefault();
    updateControls();
    if(previewButton.disabled)return;
    const request=question.value.trim();
    const parent=revising?preview.token:undefined;
    const automatic=event.submitter===autoButton;
    if(automatic && (autoButton.hidden||autoButton.disabled||parent))return;
    let start=false;
    summaryBox.hidden=true;reviewId=null;
    // A failed or ambiguous replacement must never re-enable the previous execution token.
    needsReview=true;
    busy=true;
    hiddenRun=snapshot.workflows[0]?.id;
    taskNotice.textContent=snapshot.ai?'DeepSeek 正在分析需求和限制…':'正在生成计划…';
    renderGraphs(true);updateControls();
    let deadline;
    try{
      const timeout=new Promise((_,reject)=>{
        deadline=setTimeout(()=>reject(Error('生成超时，请重试。')),45000);
      });
      const result=await Promise.race([api('automation',{action:'preview',q:request,previous:parent}),timeout]);
      if(disposed)return;
      if(result.clarify){
        taskNotice.textContent=result.source+' · '+result.clarify;
        return;
      }
      showPlan(result,parent?[...requests,request]:[request]);
      taskNotice.textContent=automatic?logopsAutoPause(result,request):'';
      start=automatic&&!taskNotice.textContent;
    }catch(error){
      taskNotice.textContent=error.message;
      if(parent && /过期|失效/.test(error.message))preview.expiresAt=0;
    }finally{
      clearTimeout(deadline);
      busy=false;
      if(!disposed){
        renderGraphs(true);updateControls();
        if(needsReview)question.focus();
      }
    }
    if(start&&!disposed){
      if(launchButton.disabled)taskNotice.textContent='有其他任务正在运行，已暂停。请核对后执行。';
      else await executePlan(true);
    }
  };

  async function explainRun(result){
    if(disposed||!result.workflow?.id)return;
    const id=reviewId=result.workflow.id;
    summaryHead.textContent='DeepSeek 正在解读本次结果…';
    summaryText.textContent=result.steps.map(s=>s.title+' · '+names[s.status]).join('　');
    summaryBox.hidden=false;
    try{
      const answer=await api('task',{q:logopsReviewQuestion(result.steps)});
      if(disposed||id!==reviewId)return;
      if(!answer.message||/已有任务|请求失败|连接或处理失败|连接失败|未返回|权限不足|^本机统计|^DeepSeek \d{3}/.test(answer.message))throw Error();
      summaryHead.textContent='DeepSeek 解读';
      summaryText.textContent=answer.message.replace(/\*\*/g,'');
    }catch{
      if(!disposed&&id===reviewId)summaryHead.textContent='暂时无法解读，以下是实际执行结果';
    }
  }

  async function executePlan(automatic=false) {
    updateControls();
    if(launchButton.disabled)return;
    const plan=preview;
    const original=requests;
    preview=null;running=true;
    draft.hidden=true;
    requests=[];
    question.placeholder=placeholder;
    previousRun=snapshot?.workflows[0]?.id;
    taskNotice.textContent=automatic===true?'已通过校验，正在按顺序执行…':'正在提交计划…';
    if(automatic===true){
      draft.hidden=false;
      effects.hidden=true;
    }
    renderFlow(taskTimeline,plan.steps,'workflow');
    updateControls();
    try{
      const result=await api('automation',{action:'execute',token:plan.token});
      taskNotice.textContent=result.message||'请核对执行记录';
      const restored=result.steps?.find(step=>step.action==='restore'&&step.status==='ok');
      if(restored){
        const rows=restored.detail.match(/rows=(\d+)/);
        taskNotice.textContent+=' · 临时库还原校验通过'+(rows?'，共 '+Number(rows[1]).toLocaleString()+' 行':'');
      }
      if(result.workflow)renderFlow(taskTimeline,result.workflow.steps,'workflow');
      if(automatic===true && snapshot.ai && result.workflow)await explainRun(result);
      await refresh();
    }catch(error){
      if(!disposed){
        showPlan(plan,original);
        needsReview=true;
        preview.expiresAt=0;
        taskNotice.textContent=error.message+'。请先核对执行历史。';
      }
    }
    finally{running=false;effects.hidden=false;if(!preview)draft.hidden=true;updateControls();await refresh()}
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
    const hidePrevious=liveWorkflow?.id===hiddenRun && liveWorkflow?.status!=='running' && !running;
    return {recovery:liveRecovery,workflow:hidePrevious?null:liveWorkflow, historical:null};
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
    if(reviewId&&data.workflow?.id&&reviewId!==data.workflow.id)summaryBox.hidden=true;
    const current=JSON.stringify([recovery,workflow,data.recovery?.status,data.workflow?.status,selectedStep,selectedRun,preview?.source,needsReview]);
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
      data.workflow?.source||'';
    workflowOutcome.replaceChildren();
    if(preview&&!data.historical)badge(workflowOutcome,'waiting',needsReview?'上次计划':'待确认');
    else if(data.workflow){badge(workflowOutcome,data.workflow.status);add(workflowOutcome,'time','',duration(data.workflow.started,data.workflow.ended))}
    renderFlow(recoveryTimeline,recovery,'recovery');
    renderFlow(taskTimeline,workflow,'workflow');
    renderInspector(data,recovery,workflow);
  }

  function renderInspector(data,recovery,workflow) {
    let steps=selectedStep.lane==='recovery'?recovery:workflow;
    let step=steps[selectedStep.index];
    if(!step&&steps.length){
      selectedStep.index=0;
      step=steps[0];
    }
    nodeStatus.replaceChildren();
    fields.replaceChildren();
    backupLink.hidden=true;
    for(const item of [command,codeTitle,resultTitle,receipt,fields])item.hidden=!step;
    if(!step){
      nodeName.textContent='选择节点查看执行动作和结果';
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
    receipt.textContent=step.detail||step.effect|| (step.status==='waiting'?'等待前置条件':step.status==='running'?'正在等待执行结果':'—');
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
        if(busy||running)return;
        selectedRun=item.id;
        selectedStep={lane:item.kind,index:Math.max(0,item.steps.findIndex(step=>step.status==='error'))};
        renderGraphs(true);renderHistory();updateControls();
        canvas.scrollIntoView({behavior:'smooth',block:'nearest'});
      },'automationInspectLink','ArrowUpRight');
      add(row,'td','automationRowAction').append(open);
    }
  }

  function updateControls() {
    if(!snapshot)return;
    const admin=snapshot.role==='管理员';
    const hasText=Boolean(question.value.trim());
    const expired=preview && preview.expiresAt<=Date.now();
    const working=busy||running;
    const otherJob=snapshot.workflows[0]?.status==='running'||snapshot.recovery.current?.status==='running';
    const readonly=!canPlan()||Boolean(selectedRun);
    form.hidden=readonly;
    summaryBox.hidden=readonly||!reviewId||Boolean(preview)||reviewId!==snapshot.workflows[0]?.id;
    planActions.hidden=readonly||!preview;
    editorButton.hidden=readonly;
    editorButton.disabled=working||hasText;
    modes.hidden=!preview;
    newMode.disabled=working;
    editMode.disabled=working||Boolean(expired);
    newMode.setAttribute('aria-pressed',String(!revising));
    editMode.setAttribute('aria-pressed',String(revising));
    presets.hidden=revising;
    previewButton.textContent=revising?'更新计划':'生成计划';
    autoHint.hidden=autoButton.hidden=!snapshot.ai||revising||readonly;
    previewButton.className=autoButton.hidden?'automationPrimary':'automationOutline';
    toggle.hidden=!admin;
    toggle.disabled=!admin||working;
    toggle.textContent=snapshot.recovery.enabled?'关闭自动恢复':'开启自动恢复';
    toggle.classList.toggle('enabled',snapshot.recovery.enabled);
    question.disabled=readonly||working;
    previewButton.disabled=question.disabled||otherJob||!hasText||Boolean(revising&&expired);
    autoButton.disabled=autoButton.hidden||previewButton.disabled;
    launchButton.disabled=question.disabled||!preview||otherJob||hasText||revising||needsReview||Boolean(expired);
    reuse.hidden=!requests.length;
    reuse.disabled=working;
    if(expired)planNotice.textContent='计划已过期，请重新生成或在编辑器中校验。';
    else if(needsReview)planNotice.textContent='上次计划仅供参考，请重新生成。';
    else if(revising)planNotice.textContent='请先更新计划。';
    else if(hasText)planNotice.textContent='请先生成新计划。';
    else planNotice.textContent='';
    for(const b of presets.children)b.disabled=question.disabled;
    for(const b of historyRows.querySelectorAll('button'))b.disabled=working;
  }

  async function refresh() {
    if(disposed||requestPending)return;
    requestPending=true;
    try{
      const value=await api('automation');
      if(disposed)return;
      const firstLoad=!snapshot;
      snapshot=value;
      if(firstLoad && initialRequest)hiddenRun=value.workflows[0]?.id;
      provider.textContent=value.ai?'DeepSeek 已连接':'规则规划 · AI 未连接';
      connectAI.hidden=value.ai||!canPlan();
      sampled.textContent=value.runtime?.sampled?'采样 '+new Date(value.runtime.sampled*1000).toLocaleTimeString('zh-CN',{hour12:false}):'等待采样';
      for(const [node,status] of [[webStatus,value.runtime?.web],[dbStatus,value.runtime?.db]]){
        node.replaceChildren();badge(node,status||'unknown');
      }
      const recovery=value.recovery;
      reason.textContent=(recovery.enabled?'监控已开启':'监控已关闭')+' · '+recovery.reason;
      if(recovery.enabled&&recovery.cooldown)reason.textContent+=' · 冷却 '+recovery.cooldown+'s';
      renderGraphs();renderHistory();updateControls();
      if(firstLoad && initialRequest && canPlan())question.focus();
    }catch(error){if(!disposed)notify(error)}
    finally{requestPending=false}
  }
  refresh();
  const timer=setInterval(refresh,1500);
  return {dispose:()=>{disposed=true;clearInterval(timer);editor?.dispose()}};
};
