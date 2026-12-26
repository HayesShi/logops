const icon=name=>glyphs[name];
const main=$('main'), pages=[...main.children];
const dock=document.createElement('nav');
dock.className='dock';dock.setAttribute('aria-label','工作区');
$('.heading').insertBefore(dock,$('.downloads'));
$('.product').innerHTML=icon('Layers')+'Logops';
$('.downloads a').innerHTML=icon('FileText')+'<span>Markdown</span>';
$('.downloads .primary').innerHTML=icon('ArrowDownToLine')+'CSV';

const views={home:pages,analysis:[],host:[],errors:[],reports:[]};
const plots=[];
let view='home';
function page(name,content){
  const area=document.createElement('div');area.className='workspace';area.hidden=true;
  area.innerHTML=content;main.append(area);views[name].push(area);return area;
}
const charts=page('analysis','<section class="card big"><div class="linehead"><h2>请求与错误</h2><div class="key"><b>全部请求</b><b>5xx</b></div></div><div id="compare"></div></section><section class="card big"><h2>逐小时错误率</h2><div id="heat"></div></section><section class="card big" id="archive" hidden><h2>近七天快照</h2><table><thead><tr><th>日期</th><th>请求</th><th>5xx</th><th>错误率</th></tr></thead><tbody></tbody></table></section>');
const ops=page('host','<div class="vitals"></div><section class="card big"><div class="linehead"><h2>主机负载</h2><div class="key"><b>CPU</b><b>内存</b><b>磁盘</b></div></div><div id="live"></div></section><div class="duo"><section class="card big"><h2>容器服务</h2><div id="services"></div><div id="tasks"></div></section><section class="card big console"><div class="linehead"><h2>Web 访问日志</h2><span>UTC</span></div><div id="logs"></div></section></div>');
function show(name){
  if(name==='bot'){openPanel(true);return}
  view=name;
  if(document.querySelector('.sectionName'))syncPage(name);
  for(const [key,list] of Object.entries(views))for(const el of list)el.hidden=key!==name;
  all('.dock button').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.id===name)));
  if(!reduce && document.querySelector('.sectionName')){
    anime.remove(views[name]);
    anime({targets:views[name],translateY:[5,0],opacity:[0.4,1],duration:220,easing:'easeOutQuad'});
  }
  window.scrollTo(0,0);
  if(name==='analysis'&&!$('#compare .uplot'))makeGraph('#compare',[Array.from({length:24},(_,i)=>i),hourly,faults],['请求','5xx'],false);
  if(name==='host')updateHost();
  if(name==='home') requestAnimationFrame(()=>{resize();refresh()});
}
for(const [id,label,picto] of [['home','总览','Activity'],['analysis','趋势','ChartSpline'],['errors','错误','CircleAlert'],...(local?[['host','运维','Server']]:[]),...(classroom?[['workflow','编排','Layers']]:[]),['reports','报告','FileText'],['bot','助手','Sparkles']]){
  const b=document.createElement('button');b.dataset.id=id;b.innerHTML=icon(picto)+'<span>'+label+'</span>';
  b.onclick=id==='workflow'?()=>window.openStation('自动化运维'):()=>show(id);
  dock.append(b);
}
function mini(data,color){
  const max=Math.max(1,...data);
  const path=data.map((n,i)=>(i?'L':'M')+i*5+' '+(36-32*n/max)).join(' ');
  return '<svg class="mini" viewBox="0 0 115 40" aria-hidden="true"><path fill="'+color+'" opacity=".12" d="'+path+' L115 40 L0 40Z"/><path d="'+path+'" fill="none" stroke="'+color+'" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/></svg>';
}
const statsEls=all('.metric');
const ips=number(statsEls[1].querySelector('strong'));
for(let i=0;i<24;i++){
  const rate=hourly[i]?faults[i]/hourly[i]:0;
  const cell=document.createElement('button');cell.style.setProperty('--rate',rate.toFixed(4));
  cell.innerHTML='<span>'+String(i).padStart(2,'0')+':00</span><strong>'+(hourly[i]?(100*rate).toFixed(1)+'%':'—')+'</strong>';
  cell.title=fmt(faults[i])+' / '+fmt(hourly[i]);
  cell.onclick=()=>{show('home');all('.switch button')[1].click();hold(true);selectHour(i)};
  $('#heat').append(cell);
}
function makeGraph(selector,data,names,live){
  const el=$(selector),palette=['#486d90','#d75036','#998150'];
  const options={width:Math.max(230,el.clientWidth),height:265,legend:{show:false},cursor:{drag:{x:false,y:false}},
    scales:{x:live?{time:false,range:(u,min,max)=>[Math.min(min,max-60),max+1]}:{time:false},y:{range:live?[0,100]:(u,min,max)=>[0,Math.max(1,max*1.12)]}},
    series:[{},...names.map((label,i)=>({label,stroke:palette[i],width:2.5,fill:palette[i]+'12',points:{show:true,size:5}}))],
    axes:[{stroke:'#706d69',grid:{show:false},incrs:[1,2,3,4,6,12,15,30,60,120,300],space:60,values:(u,xs)=>xs.map(n=>live?new Date(n*1000).toLocaleTimeString('zh-CN',{hour12:false}):String(n).padStart(2,'0')+':00')},{size:54,stroke:'#706d69',grid:{stroke:'#ebe8e2',width:1},values:(u,ys)=>ys.map(n=>fmt(n)+(live?'%':''))}],
    hooks:{setCursor:[u=>{
      if(u.cursor.idx==null)return;
      const i=u.cursor.idx;
      const title=live?new Date(u.data[0][i]*1000).toLocaleTimeString():u.data[0][i]+':00';
      tip.hidden=false;tip.style.left=Math.min(Math.max(0,u.cursor.left+26),Math.max(0,el.clientWidth-155))+'px';
      tip.textContent=title+'\n'+names.map((label,j)=>label+'  '+(u.data[j+1][i]??'—')+(live?'%':'')).join('\n');
    }]}};
  const tip=document.createElement('div');tip.className='plotTip';tip.hidden=true;
  const graph=new uPlot(options,data,el);el.append(tip);
  el.onpointerleave=()=>{tip.hidden=true};
  new ResizeObserver(()=>{if(el.clientWidth>0)graph.setSize({width:el.clientWidth,height:265})}).observe(el);
  return graph;
}
function showSteps(reply,list=[]){
  if(!reply.isConnected)return;
  let block=reply.previousElementSibling;
  if(!block?.classList.contains('steps')){
    block=document.createElement('div');block.className='steps';reply.before(block);
  }
  block.replaceChildren();
  for(const step of list){
    const line=document.createElement('div');line.className=step.status;
    line.innerHTML=icon(step.status==='ok'?'CircleCheck':step.status==='error'?'CircleAlert':step.status==='skipped'?'X':step.status==='waiting'?'Timer':'RefreshCw');
    const desc=document.createElement('div');
    const title=document.createElement('strong');
    title.textContent=step.title+({waiting:' · 等待',skipped:' · 跳过'}[step.status]||'');
    desc.append(title);
    if(step.detail){
      const info=document.createElement('small');
      info.textContent=step.detail.startsWith(step.title)?step.detail.slice(step.title.length).trim():step.detail;
      desc.append(info);
    }
    line.append(desc);block.append(line);
  }
}
let sessionEnded='';
async function dashboardRequest(endpoint, options){
  if(sessionEnded)throw Error(sessionEnded);
  const response=await fetch(endpoint,options);
  const type=response.headers.get('content-type')||'';
  if(classroom&&(response.status===401||response.redirected||type.includes('text/html')&&response.ok)){
    sessionEnded='演示连接已结束。请回到终端重新运行 ./demo.sh，再刷新页面配对。';
    throw Error(sessionEnded);
  }
  if(!type.includes('application/json'))throw Error('暂时连不上演示服务，请检查终端里演示台是否还在运行。');
  return response;
}
async function get(endpoint){
  const r=await dashboardRequest(endpoint,{cache:'no-store'});if(!r.ok)throw Error();
  return r.json();
}
async function progress(reply){
  try{const steps=await get('progress');if(field.disabled && reply.classList.contains("pending"))showSteps(reply,steps)}catch{}
}
let working=false,connected=document.documentElement.dataset.ai==='on',graph;
const trace=[[],[],[],[]],signals=['cpu','memory','disk'];
const hostButton=$('[data-id=host]');
function renderHost(s){
  connected=s.ai;status();
  const bad=Object.values(s.services).some(v=>v!=='healthy')||s.disk>80||s.memory>90;
  hostButton.classList.toggle('warn',bad);
  hostButton.title=bad?'发现异常，查看运维':'服务正常';
  $('.orb').classList.toggle('warn',bad);
  const state=$('.hostState');if(state){state.textContent=bad?'服务异常':'服务正常';state.classList.toggle('bad',bad)}
  $('.vitals').innerHTML=signals.map((k,i)=>'<article class="card">'+icon(['Cpu','MemoryStick','HardDrive'][i])+' '+['CPU','内存','磁盘'][i]+'<strong>'+(s[k]==null?'—':s[k]+'%')+'</strong><progress max="100" value="'+(s[k]||0)+'"></progress></article>').join('');
  if(trace[0].at(-1)!==s.time){
    [s.time,s.cpu,s.memory,s.disk].forEach((v,i)=>{trace[i].push(v);if(trace[i].length>90)trace[i].shift()});
  }
  if(view==='host'){
    if(!graph)graph=makeGraph('#live',trace,['CPU','内存','磁盘'],true);
    graph.setData(trace);
  }
  $('#services').replaceChildren();
  for(const service of ['web','db']){
    const row=document.createElement('div'),flag=document.createElement('b');
    row.innerHTML=icon(service==='web'?'Server':'Database')+(service==='web'?'Nginx':'PostgreSQL');
    flag.className=s.services[service]==='healthy'?'ok':'error';
    flag.textContent=s.services[service];row.append(flag);$('#services').append(row);
  }
  $('#logs').replaceChildren();
  for(const entry of [...s.logs].reverse()){
    const p=document.createElement('p');p.textContent=entry.join('   ');$('#logs').append(p);
  }
  if(!s.logs.length)$('#logs').textContent='暂无 Web 请求';
  const active=ops.dataset.active;
  if(active && view==='host')$(targets[active][2])?.classList.add('selectedService');
  locate();
}
async function updateHost(){
  if(!local||working||document.hidden)return;
  working=true;
  try{renderHost(await get('metrics'))}
  catch{
    const state=$('.hostState');
    if(state){state.textContent='连接中断';state.classList.add('bad')}
    hostButton.classList.add('warn');
    $('#services').textContent='运维台连接已中断';
    $('#logs').replaceChildren();
    $('.vitals').replaceChildren();
    status(false);
  }
  finally{working=false}
}
function status(reachable=true){
  const label=connected?'DeepSeek 已连接':classroom?'DeepSeek 未连接':'本机模式';
  $('.head small').textContent=reachable?label:'已断开';
  keyEntry.classList.toggle('online',reachable&&connected);
  if(classroom)keyLabel.textContent=reachable?label:'服务连接中断';
}
const settings=document.createElement('dialog');
settings.className='keySettings';
settings.setAttribute('aria-labelledby','keyTitle');
settings.innerHTML='<div><strong id="keyTitle">DeepSeek 连接</strong><button type="button" aria-label="关闭设置">'+icon('X')+'</button></div>';
const publishedReport=!local&&/^https?:$/.test(location.protocol)&&location.pathname==='/report/';
if(local&&!classroom){
  settings.insertAdjacentHTML('beforeend','<form><label for="privateKey">API Key</label><input type="password" id="privateKey" placeholder="sk-…" autocomplete="off" spellcheck="false" required maxlength="183"><p role="status"></p><div><button type="button" class="unlink">断开连接</button><button type="submit">验证并连接</button></div></form>');
}else if(classroom){
  settings.insertAdjacentHTML('beforeend','<p role="status"></p><p>已配对且处于本机模式时，在演示终端输入 <code>ai</code> 并回车，看到隐藏输入提示后再粘贴密钥。连接后可继续使用当前网页。</p>');
}else if(publishedReport){
  settings.querySelector('strong').textContent='进入演示';
  settings.insertAdjacentHTML('beforeend','<p>当前是静态报表。在 Linux 项目目录运行 <code>./demo.sh</code>，按提示选择是否连接 DeepSeek。启动后，打开本站首页完成配对。</p><button type="button" class="enterDemo">打开演示首页</button><p role="status"></p>');
  const enter=settings.querySelector('.enterDemo');
  const feedback=settings.querySelector('[role="status"]');
  enter.onclick=async()=>{
    enter.disabled=true;
    feedback.textContent='正在检查演示服务…';
    const controller=new AbortController();
    const timer=setTimeout(()=>controller.abort(),5000);
    try{
      const response=await fetch('/',{method:'HEAD',mode:'same-origin',cache:'no-store',signal:controller.signal});
      const target=new URL(response.url);
      if(!settings.open)return;
      if(response.ok&&target.origin===location.origin&&target.pathname==='/demo/'){
        location.assign('/');
        return;
      }
      feedback.textContent='演示服务尚未就绪。请确认终端已显示配对提示，再试一次。';
    }catch{
      feedback.textContent='无法连接演示服务，请检查终端和网络后重试。';
    }finally{
      clearTimeout(timer);
      enter.disabled=false;
    }
  };
}else{
  settings.insertAdjacentHTML('beforeend','<p>当前是静态报表。请在 Linux 项目目录运行 <code>./demo.sh</code>，按终端提示打开演示地址。仅在服务器本机使用时，可运行 <code>python3 assistant.py</code>。</p>');
}
document.body.append(settings);
const keyEntry=document.createElement('button');
const keyLabel=document.createElement('span');
keyLabel.textContent=classroom?'连接中':publishedReport?'进入演示':local?'API 设置':'连接说明';
keyEntry.className='apiEntry';keyEntry.innerHTML=icon(classroom?'Sparkles':'KeyRound');
keyEntry.append(keyLabel);
$('.downloads').before(keyEntry);
const smallKey=document.createElement('button');
smallKey.className='connect';smallKey.innerHTML=icon('KeyRound');smallKey.title=classroom?'DeepSeek 连接说明':keyLabel.textContent;
smallKey.setAttribute('aria-label',smallKey.title);$('.head small').after(smallKey);
settings.querySelector('button').onclick=()=>settings.close();
const keyForm=settings.querySelector('form');
function openKeys(){
  if(classroom){
    settings.querySelector('p').textContent=keyLabel.textContent+'。';
  }else if(keyForm){
    keyForm.reset();
    keyForm.querySelector('.unlink').hidden=!connected;
    keyForm.querySelector('[type=submit]').textContent=connected?'验证并更换':'验证并连接';
    keyForm.querySelector('p').textContent=(connected?'已连接，关闭窗口不会断开。':'')+'密钥仅保存在本机服务内存中。';
  }
  settings.showModal();
  keyForm?.querySelector('input').focus();
}
keyEntry.onclick=smallKey.onclick=openKeys;
settings.onclose=()=>keyForm?.reset();
if(keyForm){
  async function setKey(q){
    const msg=keyForm.querySelector('p');
    keyForm.reset();
    const controls=settings.querySelectorAll('button,input');
    controls.forEach(b=>b.disabled=true);
    settings.oncancel=e=>e.preventDefault();
    msg.textContent=q==='disconnect'?'正在断开…':'正在验证…';
    try{
      const data=await dashboardRequest('connect',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({q})}).then(r=>r.json());
      if(data.ok){
        connected=q!=='disconnect';status();
        keyForm.querySelector('.unlink').hidden=!connected;
        keyForm.querySelector('[type=submit]').textContent=connected?'验证并更换':'验证并连接';
      }
      msg.textContent=data.message||'请重试。';
    }catch{msg.textContent='无法连接本机助手，请检查终端。'}
    finally{controls.forEach(b=>b.disabled=false);settings.oncancel=null}
  }
  keyForm.querySelector('.unlink').onclick=()=>setKey('disconnect');
  keyForm.onsubmit=e=>{
    e.preventDefault();
    const key=keyForm.querySelector('input').value.trim();
    if(/^sk-[a-zA-Z0-9_-]{14,180}$/.test(key))setKey(key);
    else keyForm.querySelector('p').textContent='请检查 DeepSeek 密钥格式。';
  };
}
if(local){
  status();

  const automationEntry=document.createElement('button');
  automationEntry.textContent='自动化运维 ↗';
  automationEntry.title=classroom?'任务编排与执行记录':'Web 自动恢复、任务编排与执行记录';
  automationEntry.onclick=()=>window.openStation('自动化运维');
  $('#tasks').append(automationEntry);
  const databaseEntry=document.createElement('button');
  databaseEntry.textContent='数据库浏览 ↗';
  databaseEntry.onclick=()=>window.openStation('数据库');
  $('#tasks').append(databaseEntry);
  if(classroom){
    const testIndex=document.createElement('button');
    testIndex.textContent='索引实测 ↗';
    testIndex.onclick=()=>window.openStation('数据库','index');
    $('#tasks').append(testIndex);
    const experiment=document.createElement('button');
    experiment.textContent='Shell 与 Docker 实测 ↗';
    experiment.onclick=()=>window.openStation('现场实验');
    $('#tasks').append(experiment);
  }
  const quickTasks=classroom?['检查服务','重新生成报告','全库备份','备份并恢复演练']:['检查服务','恢复服务','重启网页','重新生成报告','备份并恢复演练','七天归档','镜像对比'];
  for(const text of quickTasks){
    const b=document.createElement('button');b.textContent=text;
    b.onclick=()=>{
      if(classroom)return window.openStation('自动化运维',text);
      if(!field.disabled){openPanel(true);ask(text,true)}
    };
    $('#tasks').append(b);
  }
  get('history').then(days=>{
    $('#archive').hidden=!days.length;
    for(const [day,n,f] of days){
      const tr=document.createElement('tr');
      for(const val of [day,fmt(n),fmt(f),n?(100*f/n).toFixed(2)+'%':'—']){
        const cell=document.createElement('td');cell.textContent=val;tr.append(cell);
      }
      $('#archive tbody').append(tr);
    }
  }).catch(()=>{});
  updateHost();setInterval(updateHost,5000);
}
$('.dialog form:not(.secret) button').innerHTML=icon('Send');
$('.dialog .head b').insertAdjacentHTML('afterbegin',icon('Sparkles'));
$('.dialog .head button:last-child').innerHTML=icon('X');
show('home');
