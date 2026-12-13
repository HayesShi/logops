const icon=name=>glyphs[name];
const main=$('main'), pages=[...main.children];
const dock=document.createElement('nav');
dock.className='dock';dock.setAttribute('aria-label','工作区');
$('.heading').insertBefore(dock,$('.downloads'));
$('.product').innerHTML=icon('Layers')+'Logops';
$('.downloads a').innerHTML=icon('FileText')+'<span>Markdown</span>';
$('.downloads .primary').innerHTML=icon('ArrowDownToLine')+'CSV';
$('.trend h2').insertAdjacentHTML('afterbegin',icon('Building2'));
const views={home:pages,analysis:[],host:[],errors:[]};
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
  if(!reduce)anime({targets:views[name],translateY:[12,0],opacity:[0,1],duration:410,delay:anime.stagger(36),easing:'easeOutCubic'});
  window.scrollTo(0,0);
  if(name==='analysis'&&!$('#compare .uplot'))makeGraph('#compare',[Array.from({length:24},(_,i)=>i),hourly,faults],['请求','5xx'],false);
  if(name==='host')updateHost();
  if(name==='home') requestAnimationFrame(()=>{resize();refresh()});
}
for(const [id,label,picto] of [['home','总览','Building2'],['analysis','趋势','ChartSpline'],['errors','错误','CircleAlert'],...(local?[['host','运维','Server']]:[]),['bot','助手','Sparkles']]){
  const b=document.createElement('button');b.dataset.id=id;b.innerHTML=icon(picto)+'<span>'+label+'</span>';
  b.onclick=()=>show(id);dock.append(b);
}
function magnify(parent,children){
  const items=[...children];
  if(reduce||!matchMedia('(hover:hover)').matches)return;
  function set(x){
    for(const el of items){
      const rect=el.getBoundingClientRect(),delta=(rect.left+rect.width/2-x)/rect.width;
      const factor=Number.isFinite(x)?Math.exp(-delta*delta*1.5):0;
      el.style.setProperty('--zoom',factor.toFixed(3));
    }
  }
  parent.addEventListener('pointermove',e=>set(e.clientX));
  parent.addEventListener('pointerleave',()=>set(Infinity));
}
magnify(dock,dock.children);
magnify($('.metrics'),all('.metric'));
function mini(data,color){
  const max=Math.max(1,...data);
  const path=data.map((n,i)=>(i?'L':'M')+i*5+' '+(36-32*n/max)).join(' ');
  return '<svg class="mini" viewBox="0 0 115 40" aria-hidden="true"><path fill="'+color+'" opacity=".12" d="'+path+' L115 40 L0 40Z"/><path d="'+path+'" fill="none" stroke="'+color+'" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/></svg>';
}
const statsEls=all('.metric');
for(const [i,id] of ['Activity','Users','TriangleAlert'].entries()){
  statsEls[i].querySelector('dt').insertAdjacentHTML('afterbegin',icon(id));
}
statsEls[0].insertAdjacentHTML('beforeend',mini(hourly,'#1b9478'));
statsEls[2].insertAdjacentHTML('beforeend',mini(faults,'#e16644'));
statsEls[1].insertAdjacentHTML('beforeend','<div class="peers" aria-hidden="true"></div>');
const ips=number(statsEls[1].querySelector('strong'));
for(let i=0;i<Math.min(ips,48);i++)$('.peers').append(document.createElement('i'));
if(!reduce)anime({targets:'.peers i',opacity:[0,1],scale:[.1,1],delay:anime.stagger(13),easing:'easeOutBack',duration:550});
for(let i=0;i<24;i++){
  const rate=hourly[i]?faults[i]/hourly[i]:0;
  const cell=document.createElement('button');cell.style.setProperty('--rate',rate.toFixed(4));
  cell.innerHTML='<span>'+String(i).padStart(2,'0')+':00</span><strong>'+(hourly[i]?(100*rate).toFixed(1)+'%':'—')+'</strong>';
  cell.title=fmt(faults[i])+' / '+fmt(hourly[i]);
  cell.onclick=()=>{show('home');all('.switch button')[1].click();selectHour(i)};
  $('#heat').append(cell);
}
function makeGraph(selector,data,names,live){
  const el=$(selector),palette=['#198971','#df684a','#7169d4'];
  const options={width:Math.max(230,el.clientWidth),height:265,legend:{show:false},cursor:{drag:{x:false,y:false}},
    scales:{x:{time:false},y:{range:live?[0,100]:(u,min,max)=>[0,Math.max(1,max*1.12)]}},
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
    line.innerHTML=icon(step.status==='ok'?'CircleCheck':step.status==='error'?'CircleAlert':'RefreshCw');
    const desc=document.createElement('div');
    const title=document.createElement('strong');
    title.textContent=step.title;
    desc.append(title);
    if(step.detail){
      const info=document.createElement('small');
      info.textContent=step.detail.startsWith(step.title)?step.detail.slice(step.title.length).trim():step.detail;
      desc.append(info);
    }
    line.append(desc);block.append(line);
  }
}
async function get(endpoint){
  const r=await fetch(endpoint,{cache:'no-store'});if(!r.ok)throw Error();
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
  catch{const state=$('.hostState');if(state){state.textContent='连接中断';state.classList.add('bad')}hostButton.classList.add('warn');$('#services').textContent='本机助手连接已中断';$('#logs').replaceChildren();$('.vitals').replaceChildren();$('.head small').textContent='已断开'}
  finally{working=false}
}
function status(){
  $('.head small').textContent=connected?'DeepSeek 已连接':'本机模式';
  if($('.connect'))$('.connect').title=connected?'断开 DeepSeek':'连接 DeepSeek';
}
if(local){
  const connect=document.createElement('button');connect.innerHTML=icon('KeyRound');connect.className='connect';
  $('.head small').after(connect);
  const form=document.createElement('form');form.className='secret';form.hidden=true;
  form.innerHTML='<input type="password" autocomplete="off" aria-label="DeepSeek API Key" placeholder="DeepSeek API Key"><button>连接</button>';
  $('.dialog .head').after(form);
  async function setKey(q){
    form.querySelector('input').value='';form.hidden=true;connect.disabled=true;
    const result=say('正在验证…');
    try{
      const data=await fetch('connect',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({q})}).then(r=>r.json());
      result.textContent=data.message;
      if(data.ok){connected=q!=='disconnect';status()}
    }catch{result.textContent='未连接，请检查助手终端。'}
    finally{connect.disabled=false}
  }
  connect.onclick=()=>{if(connected)return setKey('disconnect');form.hidden=!form.hidden;if(!form.hidden)form.querySelector('input').focus()};
  form.onsubmit=e=>{e.preventDefault();const key=form.querySelector('input').value.trim();if(key)setKey(key)};
  status();
  for(const text of ['检查服务','恢复服务','重启网页','生成报告','备份并恢复演练','七天归档','镜像对比']){
    const b=document.createElement('button');b.textContent=text;
    b.onclick=()=>{if(!field.disabled){openPanel(true);ask(text,true)}};$('#tasks').append(b);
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
$('.dialog .head b').insertAdjacentHTML('afterbegin',icon('Bot'));
$('.dialog .head button:last-child').innerHTML=icon('X');
show('home');
