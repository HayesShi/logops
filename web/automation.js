function requestedScope(text){
  if(/只读|只查|只看|不做改动|别改东西|别执行|不要执行|只.{0,3}计划|先不执行/.test(text))return [];
  const reasons=[];
  const backup=/备个份|备份一下|(?:做|创建|新建|生成|进行|帮我|给我|先|再|自动|全库|^)(?:一次|一个|一份|全库)?备份(?!记录|列表|清单|在不在|是否)|(?:留|存|保存|拷贝|复制)(?:下|好|上)?一份|新存一份/.test(text);
  if(backup&&!/(别|勿|禁止|不必|不准|不要|不用|无需|不想|不需要).{0,6}(备份|存|留|建|拷)/.test(text)){
    reasons.push('backup');
    if(/没有.{0,8}(才|再|就)|仅在没有|找不到.{0,6}(再|就)/.test(text))reasons.push('missing');
  }
  if(/恢复演练|验证备份|临时库验证|试.{0,8}(恢复|还原|找回)|验证.{0,8}(恢复|还原|找回)|试着找回/.test(text)
     &&!/(别|不要|不用|禁止|无需).{0,6}(恢复|还原|验证|演练|找回)/.test(text))reasons.push('restore');
  if(/(?:刷新|重建|更新|重新生成|生成)(?:访问|日志|统计)?报[表告]/.test(text)
     &&!/(别|不要|无需|禁止|不用).{0,6}(刷新|重建|更新|生成)/.test(text))reasons.push('report');
  return reasons;
}

function readDelayNumber(raw){
  if(/^\d+$/.test(raw))return Number(raw);
  const digits='零一二三四五六七八九';
  const parts=raw.replace('两','二').split('十');
  if(parts.length===1)return digits.indexOf(parts[0]);
  if(parts.length!==2||parts.some(p=>p.length>1))return NaN;
  return (parts[0]?digits.indexOf(parts[0]):1)*10+(parts[1]?digits.indexOf(parts[1]):0);
}

function intervalProblem(mode,value,limit=0){
  if(mode!=='repeat'&&mode!=='delay')return '';
  const seconds=Number(value);
  const min=mode==='repeat'?(limit>=1&&limit<=10?5:10):1;
  if(!Number.isInteger(seconds)||seconds<min||seconds>86400){
    if(mode==='repeat')return '重复间隔最短 '+min+' 秒，请输入 '+min+' 到 86400 之间的整数。';
    return '倒计时请输入 1 到 86400 之间的整数秒数。';
  }
  return '';
}

function timingRequest(text,now=new Date()){
  // Recognize a cadence independently of the goal. Keep log time ranges intact.
  text=text.normalize('NFKC');
  const every=text.match(/(?:每\s*(?:间隔|隔|过)?|间隔|隔)\s*([0-9零一二两三四五六七八九十半]*)\s*(?:个)?(秒钟?|分钟|小时|刻钟)(?:\s*(?:做|跑|执行)?一(?:次|遍|轮))?/)
    ||text.match(/(?<!近|前|后|这|过|上|下|最近)([0-9零一二两三四五六七八九十半]+)\s*个?(秒钟?|分钟|小时|刻钟)\s*一(?:次|遍|轮)/);
  if(/每(?:个)?(?:分钟|小时|秒)(?:的)?(?:访问|请求|流量|报错|错误|数据|统计|平均|有多少)/.test(text)&&!/(?:定时|每隔|循环)/.test(text))return null;
  if(every){
    if(/别定时|不要定时|先别执行|取消定时|取消预约|不用每|不要每|别每|不需要每|不想每|别再|不要执行/.test(text))
      return {error:'未开启重复任务。已有的任务可点「停止重复」。'};
    const interval=(every[1]==='半'?0.5:readDelayNumber(every[1]||'一'))*({分钟:60,小时:3600,刻钟:900}[every[2]]||1);
    const rounds=text.match(/(?:只跑|共跑|一共(?:跑|执行)?|总共(?:跑|执行)?|连跑|连续(?:跑|执行)?|只执行|共执行|只做|共做|只)\s*([0-9零一二两三四五六七八九十百]+)\s*(?:次|轮|遍)(?:后|就)?(?:停止|结束|停下|停)?/);
    const limit=rounds?readDelayNumber(rounds[1]):0;
    if(rounds&&(!Number.isInteger(limit)||limit<1||limit>100))return {error:'请选择 1 到 100 轮。'};
    if(rounds)text=text.replace(rounds[0],'');
    if(intervalProblem('repeat',interval,limit))return {error:intervalProblem('repeat',interval,limit)};
    if(/(?:秒|分钟|小时)后|明天|后天|每天|每周|(?:点|:\d\d)\s*(?:开始|起)|只跑|一共|共跑|总共|连续|只执行|持续\d|执行完就停|\d+轮后停/.test(text))
      return {error:'重复任务从现在开始，例如「每十秒检查网页，只跑两轮」。'};
    const core=text.replace(every[0],' ').replace(/^(?:[^，。]*?(?:演示|展示|示范)[^，。]*?功能\s*)?(?:定时|自动|帮我|给我|请|做一遍|做一次|跑一次|来一次|[，,、。！\s])*/,'').trim();
    const health=/(?:体检|巡检|健康检查|检查服务|检查网站|检查网页|检查系统|系统.{0,6}正常|网站.{0,6}正常)/.test(core)
      &&!/(?:备份|恢复|更新|重建|清理|删除|归档|对比|只看|不用|不要|别查|不查|跳过)/.test(core);
    return {interval,limit,delay:0,goal:core.replace(/[，,、\s]+$/,''),health};
  }
  const relative=text.match(/([0-9零一二两三四五六七八九十]+)\s*(秒钟?|分钟|小时)\s*(?:以?后|之后|倒计时|再开始|再执行)/);
  const clock=text.match(/(?:今天|今晚|下午|上午|晚上|中午|早上|到|在|定时|定在|^)\s*([0-9零一二两三四五六七八九十]{1,3})(?:[:：](\d{2})|点(?:([0-9零一二两三四五六七八九十]{1,3})分?|半)?)(?=钟|左右|整|开始|执行|启动|自动|帮|检查|跑|再|[，。,\s]|$)/);
  const timed=/定时|预约|倒计时|延迟|过一会|稍后|到点|每隔|每天|每周|每分钟|每小时|明天.{0,6}(?:点|:|：)/.test(text);
  const clockAction=clock&&(/开始|启动|执行|到时|提醒|自动|定在/.test(text)||/^(帮我|检查|再|跑)/.test(text.slice(clock.index+clock[0].length).trim()));
  if(!relative&&!timed&&!clockAction)return null;
  if(/每隔|每[天周日月]|每(?:\d+)?(?:分钟|小时|秒)|反复执行|循环执行/.test(text))
    return {error:'请输入重复间隔，例如「每十分钟检查网页」。'};
  if(/明天|后天|下周|取消预约|取消定时|不要定时|别定时|先别执行/.test(text))
    return {error:'请核对本次启动时间，或选择立即执行。'};
  const countdown=text.match(/(?:倒计时|延迟|等|过)\s*([0-9零一二两三四五六七八九十]+)\s*(秒钟?|分钟|小时)/);
  const duration=relative||countdown;
  let delay=10,at=null,matched='';
  if(duration){
    delay=readDelayNumber(duration[1])*({分钟:60,小时:3600}[duration[2]]||1);
    matched=duration[0];
    if(!Number.isInteger(delay)||delay<1||delay>86400)return {error:'请输入 1 秒到 24 小时内的时间。'};
  }else if(clock){
    matched=clock[0];
    let hour=readDelayNumber(clock[1]);
    const minute=readDelayNumber(clock[2]||clock[3]||(matched.includes('半')?'30':'0'));
    if(/下午|晚上|今晚|中午/.test(matched)&&hour<12)hour+=12;
    if(!Number.isInteger(hour)||!Number.isInteger(minute)||hour<0||minute<0||hour>23||minute>59)return {error:'请检查小时和分钟。'};
    at=new Date(now);
    at.setHours(hour,minute,0,0);
    if(at<=now)return {error:'今天这个时间已经过了，请换一个时间。'};
  }else if(/(?:\d+|[一二三四五六七八九十]+)(?:点|秒|分|小时|:|：)/.test(text)){
    return {error:'请写清启动时间，例如「十秒后」或「今天 15:30」。'};
  }
  const core=text.replace(matched,'').replace(/(?:定时|倒计时|预约|到点|延迟|稍后|过一会儿?)/g,'').replace(/^[，,、。！\s]+/,'').trim();
  const demo=/(?:老师|演示|展示|示范|工作流|试试|看看效果)/.test(text)&&
    !core.replace(/(?:自动|启动|开始|执行|运行|老师|演示|展示|示范|工作流|流程|试试|看看|效果|一下|功能|可以|这个|一个|我们|同学|我要|我想|能不能|帮我|给我|任务|怎么|如何|安排|设置|开启|做个|弄个|做|我|给|能|的|让|个|看|跑|下|[，。！？、,\s])/g,'');
  return {delay,at,goal:demo?text:core,demo};
}

function goalEvidence(step) {
  const e=step.evidence;
  if(!e)return step.detail||step.effect||'';
  if(step.action==='query'){
    const names={path:'页面',method:'方法',day:'日期',status:'状态码',hour:'小时'};
    return ['离线日志 · 匹配 '+e.matched+' 条，共 '+e.groups+' 组，跳过 '+e.invalid+' 条无效记录',
      ...e.rows.map(r=>Object.keys(names).filter(k=>k in r).map(k=>names[k]+' '+r[k]).join(' · ')+
        '\n请求 '+r.requests+' · 4xx '+r['4xx']+' · 5xx '+r['5xx']+' · 错误率 '+r.error_pct+'% · 5xx 占比 '+r['5xx_pct']+'% · '+r.bytes+' 字节')].join('\n\n');
  }
  if(step.action==='probe')return '本机 '+e.local+' · '+(e.http?'HTTP '+e.http+' · '+e.ms+' ms':e.error);
  if(step.action==='live')return '网页 '+e.services.web+' · 数据库 '+e.services.db+'\nCPU '+(e.cpu??'—')+'% · 内存 '+e.memory+'% · 磁盘 '+e.disk+'%';
  if(step.action==='backups')return e.recent.map(b=>b.id+' · '+b.result+(b.rows!=null?' · '+b.rows+' 行':'')).join('\n')||'未找到备份';
  if(step.action==='database')return '共 '+e.total_rows+' 行 · 最近入库 '+(e.latest_day||'暂无')+'\n'+(e.metrics||[]).map(r=>r.metric+' · '+r.rows+' 行').join('\n');
  if(step.action==='alerts')return e.recent.map(r=>r.k+' · '+r.desc+' · '+(r.end?'已结束':r.status)).join('\n')||'暂无告警记录';
  if(step.action==='traffic')return '近 '+e.seconds+' 秒内有 '+e.samples+' 次采样\n请求 '+e.requests+' · 4xx '+e['4xx']+' · 5xx '+e['5xx'];
  if(step.action==='history')return e.days_requests_5xx.map(r=>r[0]+' · 请求 '+r[1]+' · 5xx '+r[2]).join('\n')||'暂无归档';
  function show(v){
    if(v===null)return '—';
    if(typeof v==='boolean')return v?'是':'否';
    if(Array.isArray(v))return v.map(show).join(' / ');
    if(typeof v==='object')return Object.entries(v).map(([key,value])=>key+' '+show(value)).join(' · ');
    return String(v);
  }
  return Object.entries(e).map(([key,v])=>key+'    '+show(v)).join('\n');
}

// Disambiguate stored metrics from the input file. The model still evaluates
// the user's conditions and chooses when (or whether) to inspect each source.
const dbSourceNote='\n口径说明：库里指 PostgreSQL 指标表。若满足用户条件，要用 database 的 total_rows 回答行数，不能用日志请求数代替。';
function asksForStoredRows(text){
  const db='(?:数据库|库里|库中|库内|入库|指标表|postgres(?:ql)?)';
  const count='(?:几行|几条|多少|总数|行数|记录数|条数|数量)';
  return new RegExp(db+'[^。！？\\n]{0,20}'+count+'|'+count+'[^。！？\\n]{0,16}'+db,'i').test(text);
}
function goalWithSources(text){
  return asksForStoredRows(text)&&text.length+dbSourceNote.length<=360?text+dbSourceNote:text;
}
function originalGoal(text){
  if(text.includes(taskNote))text=text.split(taskNote)[0];
  return text.endsWith(dbSourceNote)?text.slice(0,-dbSourceNote.length):text;
}
// Older paired sessions keep their Python process until the pairing expires.
const taskNote='\n执行边界：';
function onlineGoal(text,allow,serverRules){
  if(serverRules)return text;
  const tools=['live','alerts','probe','traffic','history','database','backups','check','query',...allow.filter(a=>a!=='missing')];
  let rule='仅可选 '+tools.join('、')+'。请自主决定步骤，做过的动作不要重复。没有进一步必要操作时直接用 answer 总结真实结果。';
  if(asksForStoredRows(text)&&/只想|只查|只看|只要|仅查|其他都不用|别的都不用/.test(text)
     &&!/(如果|要是|否则|再|然后|顺便|同时|对比|分别|并且|网页|报表|备份|告警|主机)/.test(text)){
    rule='本次只允许 database 工具。请直接用 total_rows 回答记录总数，禁止 query 或读取其他来源。';
  }else if(/小时|几点|报错|高峰/.test(text)){
    rule='query 按小时分组会统计全天，top 只控制返回条数，范围是 1 到 20。问最高时只返回第一名。'+rule;
  }
  if(!allow.length&&/(?:演示|展示|示范|演练|全流程|全过程)/.test(text)){
    const aim='若未指定具体排查目标，围绕系统当前是否适合现场演示，自行决定查哪些证据。做到足以判断就结束。';
    const format='每次严格返回单个 JSON，工具用 {"tool":"工具名","args":{},"why":"用途"}，结束用 {"answer":"结论和依据"}，不能输出其他字段或正文。';
    if(text.length+taskNote.length+aim.length+format.length+rule.length<=360)rule=aim+format+rule;
  }
  const goal=goalWithSources(text);
  return goal.length+taskNote.length+rule.length<=360?goal+taskNote+rule:goal;
}
function goalAudit(job){
  if(!job.adaptive||job.status!=='ok')return {};
  const db=job.steps.find(s=>s.status==='ok'&&s.action==='database'&&Number.isInteger(s.evidence?.total_rows));
  if(db&&job.steps.length>1&&/(?:只做了|仅做了|只进行了|仅执行了|仅查询了)(?:这)?(?:一|1)/.test(job.answer||'')){
    return {conflict:true,note:'实际执行了 '+job.steps.length+' 步。数据库指标表共 '+db.evidence.total_rows.toLocaleString('zh-CN')+' 行。'};
  }
  if(db)return {note:'数据库回执 · PostgreSQL 指标表共 '+db.evidence.total_rows.toLocaleString('zh-CN')+' 行 · 最近入库 '+(db.evidence.latest_day||'暂无')};
  if(asksForStoredRows(originalGoal(job.goal))){
    return {missing:true,note:'本次没有数据库查询回执，入库行数未核实。日志请求数不能代替指标表行数。'};
  }
  return {};
}
function goalBrief(job) {
  const audit=goalAudit(job);
  return [originalGoal(job.goal),audit.note,audit.missing||audit.conflict?'请以各步骤回执为准。':job.answer,...job.steps.map((s,i)=>
    (i+1)+'. '+s.title+' ['+s.status+']\n'+s.why+'\n'+JSON.stringify(s.args)+'\n'+goalEvidence(s))].filter(Boolean).join('\n\n');
}

// Automation workbench: workflow graph, node inspector and execution history.
window.mountAutomation = (container, api, notify, initialRequest = '') => {
  const workspace = el('div', 'automationWorkspace simpleGoals');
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
    restart:'RotateCw', repair:'Activity', live:'Activity',containers:'Box',load:'Activity',capacity:'Layers',pressure:'Activity',sockets:'Activity',
    probe:'Search',latency:'History',traffic:'ChartColumn',trend:'ChartColumn',slo:'ShieldCheck',acceptance:'ShieldCheck',
    database:'Database',connections:'Database',locks:'Search',dbstats:'ChartColumn',vacuum:'Database',
    query:'Search',history:'History',freshness:'History',reconcile:'Layers',alerts:'Activity',backups:'Database'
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
  // The hero is decorative. All interactive controls are real HTML elements.
  const skyline=add(header,'div','opsSkyline');
  skyline.setAttribute('aria-hidden','true');
  const lines=Array.from({length:32},(_,i)=>{
    const t=i/31;
    return '<path d="M0 '+(122-t*44)+' C160 '+(158-t*198)+' 233 '+(21+t*212)+' 415 '+(86-t*17)+' S658 '+(36+t*164)+' 783 '+(102-t*76)+' S925 '+(81-t*102)+' 1030 '+(20+t*54)+'"/>';
  }).join('');
  skyline.innerHTML='<svg viewBox="0 0 1030 190" preserveAspectRatio="none" width="100%" height="100%"><defs><linearGradient id="opsSky"><stop stop-color="#8d78f6" stop-opacity="0"/><stop offset=".36" stop-color="#a78eff" stop-opacity=".27"/><stop offset=".6" stop-color="#7362fa" stop-opacity=".55"/><stop offset=".86" stop-color="#61adff" stop-opacity=".37"/><stop offset="1" stop-color="#9492fd" stop-opacity="0"/></linearGradient></defs><g fill="none" stroke="url(#opsSky)" stroke-width=".95">'+lines+'</g></svg>';
  for(const [symbol,x,y] of [['Activity',39,43],['Layers',57,38],['Database',74,45]]){
    const orbit=add(skyline,'span');
    orbit.style.left=x+'%';orbit.style.top=y+'%';orbit.innerHTML=icon(symbol);
  }
  const title=add(header,'div','automationTitle');
  add(title,'h2','','自动化运维');
  const headerStatus=add(title,'div','automationHeaderStatus');
  const provider=add(headerStatus,'span','automationSource','连接中');
  const connectAI=btn(classroom?'如何连接':'连接 DeepSeek',()=>openKeys(),'automationBack');
  connectAI.hidden=true;
  headerStatus.append(connectAI);
  const sampled=add(headerStatus,'span','automationSample','—');
  const editorButton=btn('Worker 库',openEditor,'opsManualToggle opsLibrary','Box');
  const librarySize=add(editorButton,'span','opsLibrarySize');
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
    ['定时演示','我要给老师演示这个能自动定时开始的工作流'],
    ['追查报错','大家说老是点不开。帮我找找哪个页面服务器报错次数最多，再看看这个页面几点错得最多，顺手试试现在报表能不能打开。'],
    ['对比时段','上午九点到十一点和下午两点到四点，哪边访问多？哪边出错的比例高？帮我看看差在哪。'],
    ['按需备份','看看之前存的东西还在不在。有就用最近那份试试能不能找回来，没有才新存一份再试。别影响我现在用的。'],
    ['演示前准备','明天要演示了，帮我看看网站有没有问题，整理一下大家都看了些什么，再帮我把数据存一份，试试能不能找回来。'],
    ['备份验证','我怕哪天数据丢了，帮我存一份，再试试看能不能找回来，别影响现在用的。'],
    ['排查异常','网页打不开了，帮我看看哪里有问题，先别重启。']
  ];
  if(!classroom)examples.push(
    ['发布归档','生成报告，同步入库，七天归档'],
    ['服务恢复','恢复服务，检查服务']
  );
  for(const [name,command] of examples) {
    const preset=btn(name,()=>{
      clearFollow();question.value=command;
      question.dispatchEvent(new Event('input'));
      question.focus();
      if(snapshot.ai){
        scopes.backup.checked=['演示前准备','备份验证','按需备份'].includes(name);
        scopes.restore.checked=scopes.backup.checked;
        scopes.missing.checked=name==='按需备份';
        updateControls();
      }
    });
    preset.dataset.online=String(['追查报错','对比时段','按需备份'].includes(name));
    presets.append(preset);
  }
  const composer=add(form,'div','automationComposer');
  const question=add(composer,'textarea');
  const placeholder='说说你想做什么，比如「帮我看看网站为什么打不开」';
  question.placeholder=placeholder;
  question.maxLength=360; question.rows=2;question.disabled=true;
  question.value=initialRequest;
  question.setAttribute('aria-label','运维任务');
  const actionRow=add(composer,'div','automationActions');
  const manualToggle=btn('手动编排',()=>{manualPanel.open=!manualPanel.open},'opsManualToggle','Layers');
  actionRow.append(editorButton,manualToggle);
  const keyTip=add(actionRow,'span','opsKeyTip',/Mac/.test(navigator.platform)?'⌘ Enter':'Ctrl Enter');
  keyTip.setAttribute('aria-hidden','true');
  const previewButton=add(actionRow,'button','automationPrimary','生成计划');
  previewButton.type='submit';previewButton.disabled=true;
  const autoButton=add(actionRow,'button','automationPrimary','AI 自动执行');
  autoButton.type='submit';autoButton.disabled=true;autoButton.hidden=true;
  autoButton.innerHTML='<span>开始</span>'+icon('ArrowUpRight');
  const autoCaption=autoButton.firstElementChild;
  question.onkeydown=event=>{
    if(event.isComposing||event.key!=='Enter'||!(event.ctrlKey||event.metaKey))return;
    event.preventDefault();
    const submit=revising?previewButton:autoButton;
    if(!submit.disabled&&!submit.hidden)form.requestSubmit(submit);
  };
  const timingBar=add(form,'div','timingBar');
  const timingMode=add(timingBar,'select');
  timingMode.setAttribute('aria-label','启动方式');
  for(const [value,label] of [['now','立即执行'],['delay','倒计时'],['at','指定时间'],['repeat','重复执行']]){
    const option=add(timingMode,'option','',label);
    option.value=value;
  }
  const delayBox=add(timingBar,'input');
  delayBox.type='number';delayBox.min=1;delayBox.max=86400;delayBox.value=10;
  delayBox.setAttribute('aria-label','等待秒数');
  const delayLabel=add(timingBar,'span','','秒后启动');
  const roundLimit=add(timingBar,'select');
  roundLimit.setAttribute('aria-label','重复轮数');
  roundLimit.add(new Option('手动停止','0'));
  for(let n=1;n<=100;n++)roundLimit.add(new Option('共 '+n+' 轮',String(n)));
  const clockBox=add(timingBar,'input');
  clockBox.type='time';clockBox.setAttribute('aria-label','今天启动时间');
  const timingHelp=add(timingBar,'span','timingHelp');
  timingHelp.id='opsTimingHelp';
  timingHelp.setAttribute('role','status');
  delayBox.setAttribute('aria-describedby',timingHelp.id);
  const fixInterval=btn('改为 10 秒',()=>{
    delayBox.value=delayBox.min;timingChanged();delayBox.focus();
  },'automationOutline');
  timingBar.append(fixInterval);
  let reservationError='';
  const timedTask=add(form,'div','timedTask');
  const appointment=add(workflowLane,'div','timedTask');
  const remaining=add(appointment,'strong');
  const appointmentText=add(appointment,'span');
  const cancelTimer=btn('取消定时',cancelAppointment,'automationOutline');
  appointment.append(cancelTimer);
  appointment.hidden=timedTask.hidden=true;
  let schedule=null, browserTimer=null, serverOffset=0, timingIssue='', timedGoal='', suggested=false;
  let changingSchedule=false, repeatHealth=false;
  const waiting=()=>schedule?.status==='pending'||schedule?.status==='starting';
  function timeFields(){
    const repeat=timingMode.value==='repeat';
    delayBox.hidden=delayLabel.hidden=!repeat&&timingMode.value!=='delay';
    delayLabel.textContent=repeat?'秒一次，立即开始':'秒后启动';
    roundLimit.hidden=!repeat||!snapshot?.bounded_repeat;
    const minInterval=Number(roundLimit.value)>0&&Number(roundLimit.value)<=10?5:10;
    delayBox.min=repeat?minInterval:1;
    fixInterval.textContent='改为 '+minInterval+' 秒';
    delayBox.setAttribute('aria-label',repeat?'间隔秒数':'等待秒数');
    clockBox.hidden=timingMode.value!=='at';
    const problem=intervalProblem(timingMode.value,delayBox.value,Number(roundLimit.value));
    delayBox.setAttribute('aria-invalid',String(Boolean(problem)));
    timingHelp.classList.toggle('invalid',Boolean(problem));
    timingHelp.textContent=problem||(repeat?'最短 '+minInterval+' 秒，上一轮未完成时跳过本轮。':
      timingMode.value==='at'?'今天 · 浏览器当地时间':
      timingMode.value==='delay'?'从确认后开始计时':'');
    fixInterval.hidden=!repeat||!problem;
    timedTask.hidden=!suggested||timingMode.value==='now'||Boolean(timingIssue);
    timedTask.textContent=timedTask.hidden?'':'演示任务 · '+timedGoal;
  }
  function readTiming(){
    reservationError='';
    const parsed=timingRequest(question.value.trim());
    timingIssue=parsed?.error||'';
    timedGoal=parsed?.goal??question.value.trim();
    suggested=Boolean(parsed?.demo);
    repeatHealth=Boolean(parsed?.health);
    timingMode.value=parsed?.interval?'repeat':parsed?.at?'at':parsed&&!timingIssue?'delay':'now';
    roundLimit.value=String(parsed?.limit||0);
    if(parsed?.interval)delayBox.value=parsed.interval;
    if(parsed?.at)clockBox.value=parsed.at.toTimeString().slice(0,5);
    if(parsed?.delay)delayBox.value=parsed.delay;
    timeFields();
  }
  function timingChanged(event){
    if(event?.target===timingMode&&timingMode.value==='repeat'&&snapshot?.bounded_repeat)roundLimit.value='2';
    timingIssue='';reservationError='';taskNotice.textContent='';
    timeFields();updateControls();
  }
  for(const field of [timingMode,delayBox,clockBox,roundLimit])field.oninput=timingChanged;
  function getDelay(){
    if(timingIssue)throw Error(timingIssue);
    if(timingMode.value==='repeat'&&Number(roundLimit.value)&&!snapshot?.bounded_repeat)
      throw Error('当前服务不支持限定轮数，请更新后再试。');
    if(timingMode.value==='now')return 0;
    let seconds=Number(delayBox.value);
    const problem=intervalProblem(timingMode.value,delayBox.value,Number(roundLimit.value));
    if(problem)throw Error(problem);
    if(timingMode.value==='at'){
      const date=new Date();
      const [h,m]=clockBox.value.split(':').map(Number);
      date.setHours(h,m,0,0);
      seconds=Math.ceil((date.getTime()-Date.now())/1000);
    }
    if(!Number.isInteger(seconds)||seconds<1||seconds>86400)throw Error('请选择未来 24 小时内的启动时间。');
    return seconds;
  }
  function drawAppointment(){
    appointment.hidden=!waiting()||(typeof sessionEnded!=='undefined'&&Boolean(sessionEnded));
    if(appointment.hidden)return;
    const left=Math.max(0,Math.ceil(schedule.due-Date.now()/1000-serverOffset));
    const when=new Date((schedule.due-serverOffset)*1000).toLocaleTimeString('zh-CN',{hour12:false});
    const n=schedule.interval;
    cancelTimer.textContent=n?'停止重复':'取消定时';
    if(n){
      const period=n%3600===0?n/3600+' 小时':n%60===0?n/60+' 分钟':n+' 秒';
      remaining.textContent='每 '+period+' 一次'+(schedule.limit?' · 共 '+schedule.limit+' 轮':'');
      const progress=schedule.status==='starting'?'正在执行第 '+(schedule.attempts||schedule.runs+1)+' 轮':
        (schedule.runs?'已启动 '+schedule.runs+' 轮 · ':'')+'下次 '+when;
      appointmentText.textContent=originalGoal(schedule.title)+' · '+progress+(schedule.error?' · '+schedule.error:'');
      cancelTimer.disabled=changingSchedule;
      return;
    }
    remaining.textContent=left?'还有 '+left+' 秒':'正在启动…';
    appointmentText.textContent=when+' · '+originalGoal(schedule.title)+(snapshot.scheduler?'':' · 本次请保持编排页打开');
    cancelTimer.disabled=changingSchedule||schedule.status!=='pending';
  }
  function syncSchedule(value){
    if(!value.scheduler||changingSchedule)return;
    const wasWaiting=waiting();
    const next=value.schedule;
    if(next?.id!==schedule?.id&&next?.status==='pending')serverOffset=value.server_time-Date.now()/1000;
    schedule=next;
    if(wasWaiting&&!waiting())taskNotice.textContent=next?.error||next?.reason||(next?'已到点，任务已启动。':'预约已取消。');
    if(next?.status==='error'&&!question.value)taskNotice.textContent=next.error;
    drawAppointment();
  }
  async function cancelAppointment(){
    if(!waiting()||changingSchedule)return;
    changingSchedule=true;drawAppointment();
    try{
      if(snapshot.scheduler)await api('automation',{action:'cancel-schedule',id:schedule.id});
      else clearTimeout(browserTimer);
      taskNotice.textContent=schedule.interval?'已停止重复，保留本轮和历史记录。':'已取消定时。';schedule=null;
    }catch(error){taskNotice.textContent=error.message}
    finally{changingSchedule=false;drawAppointment();updateControls()}
  }
  // Keep already paired classrooms usable until their next server restart.
  function localAppointment(payload,delay,title){
    if(payload.token&&Date.now()+delay*1000>=preview.expiresAt)throw Error('计划将在启动前过期，请缩短倒计时。');
    serverOffset=0;
    schedule={title,due:Date.now()/1000+delay,status:'pending'};
    browserTimer=setTimeout(async()=>{
      if(disposed||!waiting())return;
      schedule.status='starting';drawAppointment();
      try{
        const result=await api('automation',payload);
        taskNotice.textContent=result.message||'已到点，任务已启动。';
      }catch(error){taskNotice.textContent=error.message}
      finally{schedule=null;drawAppointment();updateControls();await refresh()}
    },delay*1000);
  }
  async function reserve(payload,delay,title){
    reservationError='';changingSchedule=true;busy=true;updateControls();
    try{
      const repeat=timingMode.value==='repeat';
      if(repeat&&!snapshot.repeat_supported)throw Error('演示台版本过旧，请更新代码并重新启动演示台。');
      if(snapshot.scheduler){
        const result=await api('automation',{...payload,action:'schedule',delay:repeat?0:delay,interval:repeat?delay:0,limit:repeat?Number(roundLimit.value):0});
        schedule=result.schedule;serverOffset=result.server_time-Date.now()/1000;
      }else localAppointment(payload,delay,title);
      hiddenRun=snapshot.workflows[0]?.id;
      selectedRun=null;selectedStep={lane:'workflow',index:0};
      preview=null;draft.hidden=true;requests=[];needsReview=false;revising=false;
      question.value='';resetScope();clearFollow();readTiming();
      taskNotice.textContent='';renderGraphs(true);
    }catch(error){
      if(preview&&payload.token){
        reservationError=error.message;
        if(/失效|过期/.test(reservationError))preview.expiresAt=0;
      }else taskNotice.textContent=error.message;
    }
    finally{changingSchedule=false;busy=false;drawAppointment();updateControls()}
  }
  readTiming();
  const followRow=add(form,'div','goalOptions');
  let follow=null;
  const contextText=add(followRow,'span');
  function clearFollow(){
    follow=null;followRow.hidden=true;previewButton.hidden=false;
    question.placeholder=placeholder;
  }
  followRow.append(btn('取消关联',clearFollow,'automationBack'));
  clearFollow();
  const autoHint=add(form,'div','automationAutoHint');
  autoHint.hidden=true;
  autoHint.textContent='AI 会根据每一步的结果继续判断，最多执行 8 步。默认可查数据、检测网页和巡检。';
  const permissions=add(form,'div','goalOptions');
  add(permissions,'span','','本次额外允许');
  const scopes={};
  for(const [key,name] of Object.entries({report:'重建报表',backup:'新建备份',missing:'仅在没有备份时新建',restore:'临时库验证'})){
    const label=add(permissions,'label');
    const input=scopes[key]=add(label,'input');
    input.type='checkbox';
    label.append(document.createTextNode(name));
  }
  scopes.backup.onchange=()=>{scopes.missing.checked=false;updateControls()};
  function taskScopes(text){
    if(!manualPanel.open)return requestedScope(text);
    return Object.keys(scopes).filter(k=>scopes[k].checked);
  }
  function resetScope(){for(const input of Object.values(scopes))input.checked=false}
  const summaryBox=add(workflowLane,'div','automationReview');
  summaryBox.hidden=true;
  const summaryHead=add(summaryBox,'strong');
  const sourceProof=add(summaryBox,'p','goalProof');
  const summaryText=add(summaryBox,'p');
  const goalActions=add(summaryBox,'div','goalOptions');
  const download=btn('下载简报',()=>{
    const job=graphData().workflow;
    if(!job?.adaptive||!job.ended)return;
    const link=document.createElement('a');
    link.href=URL.createObjectURL(new Blob(['\ufeff'+goalBrief(job)],{type:'text/plain;charset=utf-8'}));
    link.download='Logops-'+job.id.slice(0,8)+'.txt';
    link.click();setTimeout(()=>URL.revokeObjectURL(link.href),1000);
  },'automationBack');
  const stop=btn('停止后续步骤',async()=>{
    const id=graphData().workflow?.id;
    if(!id)return;
    stop.disabled=true;
    try{await api('automation',{action:'stop-goal',id});stop.textContent='等待当前步骤结束…'}
    catch(error){notify(error);stop.disabled=false}
  },'automationBack');
  const again=btn('接着问',()=>{
    const job=graphData().workflow;
    follow=job.id;followRow.hidden=false;
    contextText.textContent='接着上次的问题 · '+originalGoal(job.goal).slice(0,38);
    selectedRun=null;revising=false;question.value='';resetScope();readTiming();
    question.placeholder='例如「刚才那个页面呢？单独看看下午的情况」';
    renderGraphs(true);updateControls();question.focus();
  },'automationBack');
  goalActions.append(again,download,stop);
  function showGoal(job){
    goalActions.hidden=!job?.adaptive;
    if(job?.source==='定时启动 · 全身体检'){
      const step=job.steps[0];
      summaryBox.hidden=false;
      summaryHead.textContent=job.status==='running'?'正在检查网页、数据库和主机':'本轮体检';
      summaryText.textContent=step.detail||(job.status==='error'?'巡检未通过，点开节点检查详情。':'');
      sourceProof.hidden=again.hidden=download.hidden=stop.hidden=true;
      return;
    }
    summaryBox.hidden=!job?.adaptive;
    if(summaryBox.hidden)return;
    const active=job.status==='running';
    goalActions.hidden=false;
    if(!active&&job.status==='blocked'&&!job.steps.length)manualPanel.open=false;
    const audit=goalAudit(job);
    summaryHead.textContent=originalGoal(job.goal);
    sourceProof.hidden=job.offline||!audit.note;
    sourceProof.textContent=audit.note||'';
    sourceProof.classList.toggle('missing',Boolean(audit.missing));
    summaryText.textContent=audit.conflict?'模型描述的步骤数与实际记录不符，请以下方节点为准。':audit.missing?'可点「接着问」要求查询数据库实际行数，其他结果见下方节点。':
      job.answer||(active?(job.offline?'正在检查，结果会显示在这里…':'DeepSeek 正在根据实际结果决定下一步…'):'上次运行中断，请核对已完成的步骤。');
    again.hidden=active||!snapshot.ai||!canPlan();
    download.hidden=active;stop.hidden=!active||job.role!==snapshot.role;
    if(stop.dataset.id!==job.id){
      stop.dataset.id=job.id;stop.disabled=false;stop.textContent='停止后续步骤';
    }
  }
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
  planNotice.setAttribute('role','status');
  const renew=btn('重新校验',async()=>{
    if(!preview?.graph||busy||running||waiting())return;
    busy=true;reservationError='';updateControls();
    try{
      const fresh=await api('automation',{action:'graph-preview',graph:preview.graph});
      showPlan(fresh);taskNotice.textContent='校验通过，请核对后确认。';
      renderGraphs(true);
    }catch(error){reservationError=error.message}
    finally{busy=false;updateControls()}
  },'automationOutline');
  const reuse=btn('重填原话',()=>{
    question.value=requests[0];readTiming();
    switchMode(false);
  },'automationOutline');
  const launchButton=btn('执行计划',executePlan,'automationPrimary','Play');
  planActions.append(reuse,renew,launchButton);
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
  const manualPanel=add(form,'details','manualPanel');
  manualPanel.id='opsManual';
  manualToggle.setAttribute('aria-controls',manualPanel.id);
  manualToggle.setAttribute('aria-expanded','false');
  add(manualPanel,'summary','','手动编排').hidden=true;
  manualPanel.ontoggle=()=>{
    manualToggle.setAttribute('aria-expanded',String(manualPanel.open));
    updateControls();
  };
  manualPanel.append(tools,timingBar,permissions);
  const manualActions=add(manualPanel,'div','automationActions');
  manualActions.append(previewButton);
  const shortcuts=add(form,'div','opsSuggestions');
  for(const [label,symbol,example] of [
    ['全面检查','ShieldCheck','展示一套完整的自动化运维全过程'],
    ['追查报错','Search','从日志里找出哪个页面服务器报错最多，再查这个页面几点报错最多。'],
    ['定时巡检','Timer','每十分钟做一遍全身体检']
  ]){
    shortcuts.append(btn(label,()=>{
      clearFollow();
      question.value=example;
      question.dispatchEvent(new Event('input'));
      question.focus();
    },'opsExample',symbol));
  }
  const recentBox=add(workspace,'section','opsRecent');
  const recentTitle=add(recentBox,'div','opsRecentTitle');
  add(recentTitle,'h3','','最近任务');
  const recentList=add(recentBox,'div','opsRecentList');
  const archivePanel=add(workspace,'details','manualPanel historyDrawer');
  add(archivePanel,'summary','','执行历史').hidden=true;
  const seeAll=btn('全部记录',()=>{archivePanel.open=!archivePanel.open},'opsAll','ChevronRight');
  recentTitle.append(seeAll);
  recentBox.append(archivePanel);
  archivePanel.ontoggle=()=>{
    recentList.hidden=archivePanel.open;
    recentTitle.firstChild.textContent=archivePanel.open?'执行历史':'最近任务';
    seeAll.textContent=archivePanel.open?'收起':'全部记录';
    seeAll.insertAdjacentHTML('afterbegin',icon('ChevronRight'));
    seeAll.setAttribute('aria-expanded',String(archivePanel.open));
  };
  archivePanel.append(history);
  const more=add(board,'details','manualPanel nodeDrawer');
  add(more,'summary','','节点详情');
  more.append(inspector);
  more.ontoggle=()=>{if(snapshot&&!disposed)renderGraphs(true)};
  workflowLane.insertBefore(form,workflowHead);
  const resultBlock=add(workflowLane,'div','opsResult');
  resultBlock.append(workflowHead,summaryBox,taskTimeline);
  const resultActions=add(resultBlock,'div','opsResultActions');
  resultActions.append(goalActions);
  workflowLane.append(planActions);
  const editorHost=add(workspace,'div','automationEditorHost');editorHost.hidden=true;

  function closeEditor(){
    editor?.dispose();editor=null;editorHost.hidden=true;
    runtime.hidden=board.hidden=history.hidden=false;
    header.hidden=false;updateControls();
  }
  function openEditor(){
    clearFollow();
    if(!canPlan()||editor||editorButton.disabled)return;
    const data=graphData();
    const graph=preview?.graph||data.workflow?.graph||null;
    recentBox.hidden=runtime.hidden=board.hidden=history.hidden=header.hidden=true;
    editorHost.hidden=false;
    editorHost.scrollIntoView({block:'nearest'});
    editor=window.mountWorkflowEditor(editorHost,api,{
      graph,catalog:snapshot.catalog,branching:snapshot.branching, workers:snapshot.workers,flows:snapshot.flows,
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
    // The text planner accepts a list, so preserve parameters and conditional edges in the editor.
    if(adjust&&preview?.source==='可视化编排'){openEditor();return;}
    revising=adjust;
    question.placeholder=adjust?'补充要求，例如「去掉最后一步」或「加一次巡检」':placeholder;
    taskNotice.textContent='';
    updateControls();
    question.focus();
  }

  function showPlan(plan, prompts=requests){
    summaryBox.hidden=true;
    reservationError='';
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
      add(row,'span','',(step.condition?'仅当 '+step.condition+' 时执行。':'')+step.effect);
    }
    draft.hidden=false;
    question.value='';
    question.placeholder=placeholder;
    revising=false;manualPanel.open=true;
  }

  question.oninput=()=>{
    readTiming();
    resetScope();
    for(const key of requestedScope(question.value))scopes[key].checked=true;
    taskNotice.textContent='';
    updateControls();
  };
  form.onsubmit=async event=>{
    event.preventDefault();
    updateControls();
    if(previewButton.disabled)return;
    let delay;
    try{delay=getDelay()}catch(error){taskNotice.textContent=error.message;return}
    const request=delay||suggested?timedGoal:question.value.trim();
    if(!request){
      if(timingMode.value==='repeat'){taskNotice.textContent='多久一次已经记下了。要检查什么？';return;}
      taskNotice.textContent='请补充到点要做的事，或点击「定时演示」。';return;
    }
    const parent=revising?preview.token:undefined;
    const automatic=(snapshot.ai||snapshot.auto_review||repeatHealth&&timingMode.value==='repeat')&&!revising&&event.submitter!==previewButton;
    if(follow&&!automatic)return;
    if(automatic && (autoButton.hidden||autoButton.disabled||parent))return;
    if(automatic&&!snapshot.ai&&delay&&repeatHealth){
      await reserve({health:true},delay,request);
      return;
    }
    if(automatic&&delay&&!snapshot.ai&&!suggested&&!taskScopes(request).length){
      await reserve({q:request,allow:[]},delay,request);
      return;
    }
    if(delay&&snapshot.ai&&!parent){
      if(!automatic){
        taskNotice.textContent='到点后由 DeepSeek 根据实际结果决定步骤。核对时间和任务后，点「确认定时」。';
        timedTask.hidden=false;
        timedTask.textContent='待确认 · '+request;
        hiddenRun=snapshot.workflows[0]?.id;
        renderGraphs(true);return;
      }
      const allow=suggested?[]:taskScopes(request);
      await reserve({action:'goal',q:onlineGoal(request,allow,snapshot.agent_rules),allow,follow},delay,request);
      return;
    }
    if(automatic&&!delay){
      busy=true;
      const allow=taskScopes(request);
      taskNotice.textContent='正在提交目标…';
      updateControls();
      try{
        const result=await api('automation',{action:snapshot.ai?'goal':'auto',q:snapshot.ai?onlineGoal(request,allow,snapshot.agent_rules):request,allow,follow});
        if(!result.preview){
          if(!result.id)throw Error(result.error||'任务未启动');
          hiddenRun=snapshot.workflows[0]?.id===result.id?null:snapshot.workflows[0]?.id;
          selectedRun=null;selectedStep={lane:'workflow',index:0};
          preview=null;draft.hidden=true;requests=[];needsReview=false;
          question.value='';taskNotice.textContent='';resetScope();clearFollow();readTiming();
          await refresh();
          return;
        }
      }catch(error){taskNotice.textContent=error.message;return}
      finally{busy=false;updateControls()}
    }
    summaryBox.hidden=true;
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
      const result=await Promise.race([api('automation',{action:'preview',q:delay&&suggested?'检查服务':request,previous:parent}),timeout]);
      if(disposed)return;
      if(result.clarify){
        taskNotice.textContent=result.source+' · '+result.clarify;
        return;
      }
      showPlan(result,parent?[...requests,request]:[request]);
      taskNotice.textContent='';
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
  };

  async function executePlan() {
    updateControls();
    if(launchButton.disabled)return;
    const plan=preview;
    let delay;
    try{delay=getDelay()}catch(error){
      reservationError=error.message;manualPanel.open=true;updateControls();return;
    }
    if(delay){
      await reserve({action:'execute',token:plan.token},delay,plan.steps.map(s=>s.title).join(' → '));
      return;
    }
    const original=requests;
    preview=null;running=true;
    draft.hidden=true;
    requests=[];
    question.placeholder=placeholder;
    previousRun=snapshot?.workflows[0]?.id;
    taskNotice.textContent='正在提交计划…';
    renderFlow(taskTimeline,plan.steps,'workflow');
    updateControls();
    try{
      const result=await api('automation',{action:'execute',token:plan.token});
      taskNotice.textContent=result.message||'请核对执行记录';
      const restored=result.steps?.find(step=>step.action==='restore'&&step.status==='ok');
      if (restored){
        const rows=restored.detail.match(/rows=(\d+)/);
        taskNotice.textContent+=' · 临时库还原校验通过'+(rows?'，共 '+Number(rows[1]).toLocaleString()+' 行':'');
      }
      if(result.workflow)renderFlow(taskTimeline,result.workflow.steps,'workflow');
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
      add(empty,'span','',graphData().workflow?.adaptive?(graphData().workflow.status==='running'?'正在判断先查什么…':'没有执行操作'):'输入目标后，执行步骤将显示在这里');
      return;
    }
    for(const [i,step] of steps.entries()) {
      const item=btn('',()=>{
        const same=selectedStep.lane===lane&&selectedStep.index===i;
        more.open=!(same&&more.open);
        selectedStep={lane,index:i};
        renderGraphs(true);
        if(more.open)more.scrollIntoView({behavior:'smooth',block:'nearest'});
      },'automationNode '+step.status);
      item.setAttribute('aria-label',step.title+' '+(names[step.status]||step.status));
      item.setAttribute('aria-pressed',String(more.open&&selectedStep.lane===lane&&selectedStep.index===i));
      const top=add(item,'span','automationNodeTop');
      const glyph=add(top,'span','automationNodeIcon');
      glyph.innerHTML=icon(icons[step.action]||'Terminal');
      const number=add(top,'span','automationNodeIndex',String(i+1).padStart(2,'0'));
      number.title='执行顺序';
      add(item,'strong','',step.title);
      if(step.condition)add(item,'small','stepRule',step.condition);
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
    showGoal((preview&&!data.historical)||data.historical?.kind==='recovery'?null:data.workflow);
    const current=JSON.stringify([recovery,workflow,data.workflow?.id,data.recovery?.status,data.workflow?.status,selectedStep,selectedRun,preview?.source,needsReview]);
    if(!force&&current===lastGraphState?.key)return;
    lastGraphState={key:current,workflow};
    backLive.hidden=!data.historical;
    graphTitle.textContent=data.historical?'执行记录 · '+stamp(data.historical.started):'执行流程';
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
    if(workflow.length)add(workflowOutcome,'span','opsStepCount',workflow.length+' 步');
    if(preview&&!data.historical)badge(workflowOutcome,'waiting',needsReview?'上次计划':'待确认');
    else if(data.workflow){
      if(goalAudit(data.workflow).missing)badge(workflowOutcome,'blocked','行数未核实');
      else badge(workflowOutcome,data.workflow.status);
      add(workflowOutcome,'time','',duration(data.workflow.started,data.workflow.ended));
    }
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
      ...(step.condition?[['执行条件',step.condition]]:[]),
      ['开始时间',stamp(step.started)],
      ['结束时间',stamp(step.ended)],
      ['耗时',typeof step.elapsed==='number'?step.elapsed+'s':'—']
    ]) {
      add(fields,'dt','',label);add(fields,'dd','',value);
    }
    const meta=snapshot?.catalog?.find(item=>item.action===step.action);
    let text=commandLabels[step.action]||'—';
    if(selectedStep.lane==='workflow'&&meta?.description&&(meta.readonly||step.action==='acceptance')){
      text=step.effect||meta.description;
      if(!step.effect&&meta.option&&step.args?.[meta.option.key]!==undefined)text=meta.title;
    }
    if(meta?.option){
      const {label,key,choices}=meta.option;
      const selected=choices.find(([v])=>v===step.args?.[key])||(!step.why&&choices[0]);
      if(selected){add(fields,'dt','',label);add(fields,'dd','',selected[1])}
    }
    if(step.action==='recover'){
      text=record?.observed==='unhealthy'?'docker compose restart --timeout 10 web':'docker compose start web';
    }
    if(step.action==='restore'){
      const prior=steps.slice(0,selectedStep.index).find(x=>x.action==='backup'&&x.backup_id);
      if(prior)text+=' '+prior.backup_id;
    }
    command.textContent=step.why?step.why+(Object.keys(step.args||{}).length?'\n'+JSON.stringify(step.args):''):text;
    codeTitle.textContent=step.why?'步骤目的和条件':step.status==='waiting'||step.status==='skipped'?'预定动作':'执行动作';
    receipt.textContent=goalEvidence(step)|| (step.status==='waiting'?'等待前置条件':step.status==='running'?'正在等待执行结果':'—');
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

  function viewRecord(item){
    if(busy||running)return;
    selectedRun=item.id;
    selectedStep={lane:item.kind,index:Math.max(0,item.steps.findIndex(step=>step.status==='error'))};
    more.open=false;
    renderGraphs(true);renderHistory();updateControls();
    canvas.scrollIntoView({behavior:'smooth',block:'start'});
  }

  function renderRecent(items){
    recentList.replaceChildren();
    for(const item of items.slice(0,3)){
      const row=btn('',()=>viewRecord(item),'opsRecentRow');
      const first=item.steps[0]?.action;
      const label=item.kind==='recovery'?'Web 自动恢复':item.adaptive?originalGoal(item.goal):
        item.steps.map(s=>s.title).join(' → ')||'手动编排';
      const glyph=item.kind==='recovery'?'RotateCw':item.source?.includes('定时')?'Timer':
        item.steps.length>3?'Layers':icons[first]||'Activity';
      add(row,'span','opsRecentSymbol').innerHTML=icon(glyph);
      const text=add(row,'span','opsRecentText');
      add(text,'b','',label).title=label;
      const started=new Date(item.started*1000);
      const date=started.toLocaleDateString('zh-CN',{month:'numeric',day:'numeric'});
      const clock=started.toLocaleTimeString('zh-CN',{hour:'2-digit',minute:'2-digit',hour12:false});
      add(text,'small','',date+' '+clock+'   ·   '+item.steps.length+' 步'+(item.ended?'   ·   '+duration(item.started,item.ended):''));
      if(goalAudit(item).missing)badge(row,'blocked','行数未核实');
      else badge(row,item.status);
      row.insertAdjacentHTML('beforeend',icon('ChevronRight'));
      recentList.append(row);
    }
  }

  function renderHistory() {
    for(const b of filters.children)b.setAttribute('aria-pressed',String(b.dataset.filter===historyFilter));
    const records=historyRecords().filter(item=>historyFilter==='all'||item.kind===historyFilter);
    const key=JSON.stringify([records.map(item=>[item.id,item.status,item.ended,item.steps.map(s=>s.status)]),selectedRun]);
    if(historyRows.dataset.key===key)return;
    historyRows.dataset.key=key;historyRows.replaceChildren();
    renderRecent(historyRecords());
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
      add(title,'b','',item.kind==='recovery'?'Web 自动恢复':item.adaptive?originalGoal(item.goal).slice(0,30):'任务编排');
      add(title,'small','','#'+item.id.slice(0,8));
      add(row,'td','',stamp(item.started));
      add(row,'td','automationMono',duration(item.started,item.ended));
      add(row,'td','automationMono',item.steps.filter(step=>step.status==='ok').length+'/'+item.steps.length);
      if(goalAudit(item).missing)badge(add(row,'td'),'blocked','行数未核实');
      else badge(add(row,'td'),item.status);
      const open=btn('查看',()=>viewRecord(item),'automationInspectLink','ArrowUpRight');
      add(row,'td','automationRowAction').append(open);
    }
  }

  function updateControls() {
    if(!snapshot)return;  // Wait for server capabilities.
    const disconnected=typeof sessionEnded!=='undefined'&&Boolean(sessionEnded);
    if(disconnected){
      taskNotice.textContent='';
      appointment.hidden=true;
      question.disabled=autoButton.disabled=previewButton.disabled=launchButton.disabled=true;
      return;
    }
    const admin=snapshot.role==='管理员';
    const hasText=Boolean(question.value.trim());
    const expired=preview && preview.expiresAt<=Date.now();
    const working=busy||running||waiting();
    const timed=timingMode.value!=='now';
    timingMode.disabled=delayBox.disabled=clockBox.disabled=roundLimit.disabled=working;
    timingBar.hidden=waiting();
    autoHint.hidden=true;
    workspace.classList.add('simpleGoals');
    if(revising)manualPanel.open=true;
    composer.hidden=waiting();
    manualPanel.hidden=waiting();
    graphHeader.hidden=!selectedRun;
    const flow=graphData().workflow;
    const hasSteps=Boolean(preview?.steps?.length||flow?.steps?.length);
    more.hidden=!hasSteps;
    taskTimeline.hidden=!hasSteps;
    workflowHead.hidden=!preview&&!flow;
    if(!preview&&!selectedRun&&question.value.trim()){
      summaryBox.hidden=true;workflowHead.hidden=true;taskTimeline.hidden=true;more.hidden=true;
    }
    resultBlock.hidden=workflowHead.hidden&&summaryBox.hidden&&taskTimeline.hidden;
    if(suggested&&timed&&manualPanel.open)timedTask.hidden=false;
    if(suggested&&timed)timedTask.textContent=snapshot.ai?'演示任务 · '+timedGoal:'离线演示 · 到点后执行项目巡检。';
    autoCaption.textContent=busy?'处理中…':'开始';
    const hasResult=Boolean(!resultBlock.hidden||preview||waiting()||selectedRun);
    workspace.classList.toggle('hasResult',hasResult);
    shortcuts.hidden=hasResult||manualPanel.open||!canPlan()||Boolean(follow);
    recentBox.hidden=Boolean(editor)||!recentList.childElementCount||waiting()||Boolean(selectedRun)||Boolean(preview);
    for(const b of shortcuts.children)b.disabled=working;
    for(const b of recentList.children)b.disabled=busy||running;
    manualToggle.disabled=working||revising;
    keyTip.hidden=revising||working;
    if(!manualPanel.open)timedTask.hidden=true;
    launchButton.textContent=timed?'确认定时':'执行计划';
    if(!timed)launchButton.insertAdjacentHTML('afterbegin',icon('Play'));
    const otherJob=snapshot.workflows[0]?.status==='running'||snapshot.recovery.current?.status==='running';
    const readonly=!canPlan()||Boolean(selectedRun);
    form.hidden=readonly;
    planActions.hidden=readonly||!preview;
    librarySize.textContent=snapshot.catalog?.length||'';
    editorButton.hidden=readonly||hasText;
    editorButton.disabled=working||hasText;
    modes.hidden=!preview;
    newMode.disabled=working;
    const visual=preview?.source==='可视化编排';
    editMode.textContent=visual?'编辑工作流':'调整当前计划';
    editMode.disabled=working||Boolean(expired)||(visual&&hasText);
    newMode.setAttribute('aria-pressed',String(!revising));
    editMode.setAttribute('aria-pressed',String(revising));
    presets.hidden=revising;
    previewButton.textContent=revising?'更新计划':timed&&snapshot.ai?'查看安排':'生成计划';
    autoButton.hidden=revising||readonly;
    permissions.hidden=!snapshot.ai||autoButton.hidden||suggested&&timed;
    scopes.missing.parentElement.hidden=!scopes.backup.checked;
    for(const input of Object.values(scopes))input.disabled=working;
    for(const b of presets.children)b.hidden=!snapshot.ai&&b.dataset.online==='true';
    previewButton.hidden=Boolean(follow)&&!autoButton.hidden;
    previewButton.className=autoButton.hidden?'automationPrimary':'automationOutline';
    toggle.hidden=!admin;
    toggle.disabled=!admin||working;
    toggle.textContent=snapshot.recovery.enabled?'关闭自动恢复':'开启自动恢复';
    toggle.classList.toggle('enabled',snapshot.recovery.enabled);
    question.disabled=readonly||working;
    const problem=intervalProblem(timingMode.value,delayBox.value,Number(roundLimit.value));
    manualActions.hidden=Boolean(preview)&&!hasText&&!revising;
    previewButton.disabled=question.disabled||otherJob||!hasText||Boolean(revising&&expired)||Boolean(problem);
    autoButton.disabled=autoButton.hidden||previewButton.disabled;
    launchButton.disabled=question.disabled||!preview||otherJob||hasText||revising||needsReview||Boolean(expired||problem);
    renew.hidden=!expired||!preview?.graph||needsReview||hasText||revising;
    renew.disabled=working||otherJob;
    launchButton.hidden=!renew.hidden;
    reuse.hidden=!requests.length;
    reuse.disabled=working;
    let notice='';
    if(needsReview)notice='请先核对执行历史，再重新生成计划。';
    else if(revising)notice='请先更新计划。';
    else if(hasText)notice='请先生成新计划。';
    else if(changingSchedule)notice='正在提交定时任务…';
    else if(reservationError)notice=reservationError;
    else if(expired)notice='确认时间已过，流程还在。请重新校验。';
    else if(problem)notice=manualPanel.open?problem:'请展开「手动编排」修改时间。'+problem;
    else if(preview&&timingMode.value==='repeat'){
      const backups=preview.steps.some(step=>step.action==='backup');
      notice='确认后立即开始，每 '+delayBox.value+' 秒执行一次。'+(Number(roundLimit.value)?'共 '+roundLimit.value+' 轮，到时自动停止。':'')+(backups?'每轮都会新建一份全库备份。':'')+'可随时停止重复。';
    }
    if(planNotice.textContent!==notice)planNotice.textContent=notice;
    planNotice.classList.toggle('invalid',Boolean(problem||reservationError||expired));
    for(const b of presets.children)b.disabled=question.disabled;
    for(const b of historyRows.querySelectorAll('button'))b.disabled=busy||running;
  }

  async function refresh() {
    if(disposed||requestPending)return;
    requestPending=true;
    try{
      const value=await api('automation');
      if(disposed)return;
      const firstLoad=!snapshot;
      snapshot=value;
      if(firstLoad)timeFields();
      syncSchedule(value);
      if(firstLoad&&!value.schedule?.run&&value.workflows[0]?.status!=='running')hiddenRun=value.workflows[0]?.id;
      provider.classList.toggle('online',value.ai);
      provider.textContent=value.ai?'DeepSeek 已连接':'本机模式';
      connectAI.hidden=value.ai||!canPlan();
      sampled.textContent=value.runtime?.sampled?'采样 '+new Date(value.runtime.sampled*1000).toLocaleTimeString('zh-CN',{hour12:false}):'等待采样';
      for(const [node,status] of [[webStatus,value.runtime?.web],[dbStatus,value.runtime?.db]]){
        node.replaceChildren();badge(node,status||'unknown');
      }
      const recovery=value.recovery;
      reason.textContent=(recovery.enabled?'监控已开启':'监控已关闭')+' · '+recovery.reason;
      if(recovery.enabled&&recovery.cooldown)reason.textContent+=' · 冷却 '+recovery.cooldown+'s';
      renderGraphs();renderHistory();updateControls();
      if(firstLoad && canPlan() && !question.disabled && (initialRequest||!matchMedia('(pointer:coarse)').matches))question.focus({preventScroll:true});
    }catch(error){
      if(!disposed){
        notify(error);
        if(typeof sessionEnded!=='undefined'&&sessionEnded)updateControls();
      }
    }
    finally{requestPending=false}
  }
  refresh();
  const timer=setInterval(refresh,1500);
  const ticker=setInterval(drawAppointment,250);
  return {dispose:()=>{disposed=true;clearInterval(timer);clearInterval(ticker);clearTimeout(browserTimer);editor?.dispose()}};
};
