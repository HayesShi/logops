// 数据来自同一份 CSV 生成的可访问表格，依赖均已嵌入页面。
const $ = s => document.querySelector(s);
const all = s => [...document.querySelectorAll(s)];
const number = cell => Number(cell.textContent.replaceAll(',', ''));
const fmt = n => n.toLocaleString('en-US');
const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
const hourly = all('.hour-details tbody tr').map(r => number(r.cells[1]));
const faults=hoursByError();
function hoursByError(){return all('.hour').map(b=>Number(b.dataset.errors))}
let series=hourly,peak=Math.max(...series),target=series.indexOf(peak);
const hours=all('.hour'),clients=hours.map(b=>Number(b.dataset.client));
const chart=$('.chart'),canvas=document.createElement('canvas'),ctx=canvas.getContext('2d');
const legend=document.createElement('aside'),plotArea=document.createElement('div');
const trend=$('.trend'),topLine=trend.querySelector('.card-head');
const selectedTime=topLine.querySelector('output');
const labels=hours.map(b=>b.getAttribute('aria-label'));
const hh=i=>String(i).padStart(2,'0')+':00';
const scaleColor=()=>series===hourly?'#587993':series===faults?'#d75036':'#ce8624';
plotArea.className='plotArea';
chart.before(plotArea);plotArea.append(topLine,chart);
chart.classList.add('drawn');
canvas.setAttribute('aria-hidden','true');
chart.prepend(canvas);
legend.className='windowKey';
legend.innerHTML='<div class="timeNav"><button aria-label="上一小时">‹</button><button aria-label="下一小时">›</button></div>'+
  '<div class="slice"><strong></strong><span>次请求</span></div><div class="distribution"></div><div class="parts"></div>';
legend.querySelector('.timeNav').prepend(selectedTime);
plotArea.after(legend);
const marks=['其他响应','4xx','5xx'].map((text,j)=>{
  const item=document.createElement('div'),bar=document.createElement('i');
  item.innerHTML='<span>'+text+'</span><b></b><small></small>';
  legend.querySelector('.distribution').append(bar);
  legend.querySelector('.parts').append(item);
  return {item,bar};
});
const totalForSlice=$('.slice strong');
function windowStats(i){
  const [total,client,server]=bucket(i,minute);
  const end=(minute??0)+(minute===null?60:granularity);
  selectedTime.textContent=periodLabel(i,minute??0)+' – '+periodLabel(i+Math.floor(end/60),end%60);
  totalForSlice.textContent=fmt(total);
  const counts=[total-client-server,client,server];
  marks.forEach(({item,bar},j)=>{
    const pct=total?counts[j]*100/total:0;
    bar.style.width=pct+'%';
    item.querySelector('b').textContent=fmt(counts[j]);
    item.querySelector('small').textContent=total?pct.toFixed(2)+'%':'—';
  });
}
const pos=i=>(i+.5)*step;
let W=0,H=0,step=0,widthScale=1,frameId=0;
const pad=()=>W<500?42:52;
function resize(){
  W=chart.clientWidth; H=chart.clientHeight;if(!W||!H)return;
  widthScale=Math.min(2,window.devicePixelRatio||1);
  canvas.width=Math.round(W*widthScale);canvas.height=Math.round(H*widthScale);
  ctx.setTransform(widthScale,0,0,widthScale,0,0);
  step=(W-pad()-10)/24;
  chart.style.paddingInline=pad()+'px 10px';
  refresh();
}
function refresh(){
  if(!frameId)frameId=requestAnimationFrame(()=>{frameId=0;drawTrace()});
}
// Each column is an observed count. Bin widths narrow to five minutes on wide screens.
const bins=$('main').dataset.bins.split(';').map(s=>s.split(',').map(Number));
let granularity=innerWidth>760?5:60,minute=null;
const gran=document.createElement('select');
gran.setAttribute('aria-label','统计粒度');
for(const n of [5,15,60])gran.add(new Option(n===60?'1 小时':n+' 分钟',String(n)));
gran.value=String(granularity);
gran.onchange=()=>{granularity=+gran.value;hold(false);focusPeak()};
topLine.append(gran);
const periodLabel=(h,m)=>String(h).padStart(2,'0')+':'+String(m).padStart(2,'0');
function bucket(h,m){
  if(m===null)return [hourly[h],clients[h],faults[h]];
  const start=h*12+m/5,values=[0,0,0];
  for(let n=start;n<start+granularity/5;n++)bins[n].forEach((v,i)=>values[i]+=v);
  return values;
}
function focused(){return series===hourly?0:series===clients?1:2}
function focusPeak(){
  let best=-1,bestHour=0,bestMinute=null;
  for(let t=0;t<1440;t+=granularity){
    const h=Math.floor(t/60),m=t%60,v=bucket(h,m)[focused()];
    if(v>best){best=v;bestHour=h;bestMinute=m}
  }
  selectHour(bestHour,granularity===60?null:bestMinute);
}
function drawTrace(){
  if(!W||!H)return;
  const floor=H-27,top=21,range=floor-top,end=step*24,per=60/granularity;
  const data=Array.from({length:24*per},(_,i)=>bucket(Math.floor(i/per),i%per*granularity));
  const max=Math.max(1,...data.map(r=>r[focused()]));
  const unit=10**Math.floor(Math.log10(max/4));
  const tick=Math.max(1,Math.ceil(max/(4*unit))*unit),scale=range/(tick*4);
  ctx.clearRect(0,0,W,H);ctx.save();ctx.translate(pad(),0);
  ctx.font='12px Consolas,monospace';ctx.textAlign='right';
  for(let i=0;i<=4;i++){
    const v=Math.round(floor-i*range/4),n=tick*i;
    ctx.fillStyle='#69717a';ctx.fillText(n>=1000000?+(n/1000000).toFixed(1)+'M':n>=1000?+(n/1000).toFixed(1)+'k':fmt(n),-10,v+4);
    ctx.fillStyle='#e5e5e1';ctx.fillRect(0,v,end,1);
  }
  const bw=step/per,start=target*per+(minute===null?0:minute/granularity),count=minute===null?per:1;
  ctx.fillStyle='#e8edf4';ctx.fillRect(start*bw,top-6,count*bw,range+6);
  const gap=Math.min(3,bw*.22),colors=['#587993','#e3aa57','#d75036'];
  data.forEach(([total,c,e],i)=>{
    const active=i>=start&&i<start+count;
    const parts=focused()===0?[total-c-e,c,e]:focused()===1?[0,c,0]:[0,0,e];
    let bottom=floor;
    parts.forEach((n,j)=>{
      if(!n)return;
      const height=n*scale;
      ctx.fillStyle=active?['#193b59','#b16e00','#ad290e'][j]:colors[j];
      ctx.fillRect(i*bw+gap/2,bottom-height,bw-gap,height);bottom-=height;
    });
  });
  const x=(start+count/2)*bw;
  ctx.fillStyle='#162e42';ctx.fillRect(Math.round(x),top-7,1,range+8);
  ctx.beginPath();ctx.moveTo(x-4,top-9);ctx.lineTo(x+4,top-9);ctx.lineTo(x,top-4);ctx.fill();
  ctx.restore();
}
function pointerMinute(b,e){
  if(granularity===60||!e.clientX&&e.type==='click'&&!e.detail)return null;
  const rect=b.getBoundingClientRect();
  return Math.max(0,Math.min(60-granularity,Math.floor((e.clientX-rect.left)/rect.width*60/granularity)*granularity));
}

let locked=false;
function hold(value){
  locked=value;
  chart.classList.toggle('locked',value);
  chart.title=value?'点击取消锁定，或按 Esc':'点击锁定时段';
  selectedTime.title=value?'已锁定':'';
}
hold(false);
document.addEventListener('keydown',e=>{if(e.key==='Escape'&&locked)hold(false)});
function selectHour(i,m=null){
  minute=m;
  target=i;windowStats(i);
  const drill=$('.hourDrill');if(drill)drill.textContent='查看 '+fmt(bucket(i,m)[series===clients?1:2])+(series===clients?' 条 4xx':' 条 5xx')+' 记录 →';
  hours.forEach((b,j)=>b.setAttribute('aria-pressed',String(j===i)));
  refresh();
}
all('.timeNav button').forEach((b,i)=>{
  b.setAttribute('aria-label',i?'下一时段':'上一时段');
  b.onclick=()=>{
    const delta=minute===null?60:granularity;
    const t=(target*60+(minute??0)+(i?delta:-delta)+1440)%1440;
    hold(true);selectHour(Math.floor(t/60),delta===60?null:t%60);
  };
});
all('.switch button').forEach((b,i)=>b.onclick=()=>{
  hold(false);
  series=[hourly,faults,clients][i];peak=Math.max(...series);
  trend.style.setProperty('--trace',scaleColor());
  all('.switch button').forEach(el=>el.setAttribute('aria-pressed',String(el===b)));
  hours.forEach((el,k)=>el.setAttribute('aria-label',i?hh(k)+' · '+b.textContent+' · '+fmt(series[k])+' 次':labels[k]));
  focusPeak();
});
hours.forEach((b,i)=>{
  b.onfocus=()=>selectHour(i);
  b.onpointerdown=e=>{b.wasLocked=locked&&i===target&&minute===pointerMinute(b,e)};
  b.onclick=e=>{hold(e.detail?!b.wasLocked:!locked);selectHour(i,pointerMinute(b,e))};
  b.onpointermove=b.onpointerenter=e=>{if(!locked&&e.pointerType==='mouse'){const m=pointerMinute(b,e);if(target!==i||m!==minute)selectHour(i,m)}};
  b.onkeydown=e=>{
    if(['ArrowLeft','ArrowRight'].includes(e.key)){
      e.preventDefault();hours[(i+(e.key==='ArrowLeft'?23:1))%24].focus();
    }
  };
});
new ResizeObserver(resize).observe(chart);
resize();focusPeak();

// Request and status tables remain accessible without chart rendering.
const codesTable=$('#status-title').closest('section'), pathsTable=$('#url-title').closest('section');
const rowsOf=card=>[...card.querySelectorAll('tbody tr')].filter(r=>r.cells.length===3);
const items=rowsOf(codesTable), urls=rowsOf(pathsTable);
for(const row of items){
  const code=row.cells[0].textContent;
  row.style.setProperty('--c',code.startsWith('5')?'#d75036':code.startsWith('4')?'#da9a39':'#587993');
}
const filter = document.querySelector('.errors h2');
const rows = [...document.querySelectorAll('.errors tbody tr')];
const codes = [...new Set(rows.map(row => row.cells[4]?.textContent).filter(Boolean))];
if (codes.length > 1) {
  const select = document.createElement('select');
  select.setAttribute('aria-label', '筛选预览中的状态码');
  select.add(new Option('全部', ''));
  for (const code of codes.sort()) select.add(new Option(code, code));
  select.onchange = () => {
    for (const row of rows) row.hidden = !!select.value && row.cells[4].textContent !== select.value;
  };
  filter.after(select);
}


// The classroom server marks a report only after the browser is paired.
const panel=document.createElement('aside');
panel.className='helper';
panel.innerHTML='<button class="orb" aria-label="打开日志助手" aria-expanded="false"><i></i></button><div class="dialog" role="dialog" aria-label="日志助手" hidden><div class="head"><b>巡检助手</b><small></small><button aria-label="关闭">×</button></div><div class="messages" role="log"></div><div class="tips"></div><form class="prompt"><input maxlength="360" aria-label="输入问题" placeholder="想查什么？" autocomplete="off"><button aria-label="发送">↑</button></form></div>';
document.body.append(panel);
const dialog=$('.dialog'),orb=$('.orb'),field=$('.dialog input');
const classroom=document.documentElement.dataset.classroom==='on' && /^https?:$/.test(location.protocol);
const local=classroom||(location.protocol==='http:'&&location.hostname==='127.0.0.1'&&/^\/agent\/[a-zA-Z0-9_-]{32,}\/$/.test(location.pathname));
$('.head small').textContent=local?'连接中':'离线看板';
function openPanel(show){
  document.body.classList.toggle('chatting',show);
  document.querySelector('[data-id="bot"]')?.setAttribute('aria-expanded',String(show));
  dialog.hidden=!show;orb.setAttribute('aria-expanded',String(show));
  if(show){
    if(!matchMedia('(pointer:coarse)').matches)field.focus({preventScroll:true});
    document.querySelector('.backChat')?.remove();
  }else{
    const secret=dialog.querySelector('.secret');
    if(secret){secret.hidden=true;secret.reset()}
    orb.focus({preventScroll:true});
  }
}
orb.onclick=()=>openPanel(dialog.hidden);
$('.dialog .head button').onclick=()=>openPanel(false);
document.addEventListener('keydown',e=>{if(e.key==='Escape'&&!dialog.hidden)openPanel(false)});
function stats(q){
  const mode=/错误|故障|5xx/i.test(q)?1:0;
  const data=mode?faults:hourly;
  const hr=q.match(/(\d{1,2})(?:点|时|:00)/);
  const index=hr?Number(hr[1]):data.indexOf(Math.max(...data));
  if(index>23)return '小时范围为 0 到 23。';
  if(/热门|路径|url/i.test(q))return urls.slice(0,3).map(r=>r.cells[0].textContent+'  '+r.cells[1].textContent+' 次').join('\n')||'暂无访问记录';
  if(/独立|ip/i.test(q))return '独立 IP 共 '+$('.metrics .metric:nth-child(2) strong').textContent+' 个。';
  if(!mode&&!hr&&!/流量|请求|高峰|峰值|访问|总量/.test(q))return '离线看板可以查高峰、5xx、独立 IP 和热门路径。要执行服务器任务，请从本机助手入口打开。';
  all('.switch button')[mode].click();selectHour(index);
  if(!data.some(Boolean))return "本次没有对应记录。";
  return (mode?'5xx':'请求')+'共 '+fmt(data.reduce((a,v)=>a+v,0))+' 次。'+(hr?'':'峰值在 ')+hours[index].getAttribute('aria-label');
}
