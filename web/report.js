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
const scaleColor=()=>series===hourly?'#53e6d0':series===faults?'#ff907e':'#f7c66c';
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
  selectedTime.textContent=hh(i)+' – '+hh(i+1);
  totalForSlice.textContent=fmt(hourly[i]);
  const counts=[hourly[i]-clients[i]-faults[i],clients[i],faults[i]];
  marks.forEach(({item,bar},j)=>{
    const pct=hourly[i]?counts[j]*100/hourly[i]:0;
    bar.style.width=pct+'%';
    item.querySelector('b').textContent=fmt(counts[j]);
    item.querySelector('small').textContent=hourly[i]?pct.toFixed(2)+'%':'—';
  });
}
const pos=i=>(i+.5)*step;
let W=0,H=0,step=0,widthScale=1,frameId=0;
const pad=()=>W<500?33:48;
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
// Piecewise Hermite interpolation with slope limiting keeps each segment within its observations.
function smoothTrace(points){
  const p=new Path2D(),diff=points.slice(1).map((n,i)=>n-points[i]);
  const slopes=points.map((n,i)=>{
    if(i===0)return diff[0];if(i===23)return diff[22];
    const a=diff[i-1],b=diff[i];
    return a*b>0?2*a*b/(a+b):0;
  });
  p.moveTo(pos(0),points[0]);
  for(let i=1;i<24;i++)p.bezierCurveTo(pos(i-1)+step/3,points[i-1]+slopes[i-1]/3,pos(i)-step/3,points[i]-slopes[i]/3,pos(i),points[i]);
  return p;
}
function drawTrace(){
  if(!W||!H)return;
  const floor=H-29,top=34,range=floor-top;
  const unit=10**Math.floor(Math.log10(Math.max(1,peak/4)));
  const tick=Math.ceil(Math.max(1,peak/4)/unit)*unit;
  const ceiling=tick*4,ink=scaleColor();
  const ys=series.map(n=>floor-n*range/ceiling);
  const x=pos(target),y=ys[target],end=step*24;
  ctx.clearRect(0,0,W,H);ctx.save();ctx.translate(pad(),0);
  const line=(a,b,c,d,color,w=1)=>{
    ctx.beginPath();ctx.moveTo(a,b);ctx.lineTo(c,d);ctx.strokeStyle=color;ctx.lineWidth=w;ctx.stroke();
  };
  const circle=(u,v,r,c)=>{
    ctx.beginPath();ctx.arc(u,v,r,0,2*Math.PI);ctx.fillStyle=c;ctx.fill();
  };
  ctx.font='12px Consolas,monospace';ctx.textAlign='right';
  for(let i=0;i<=4;i++){
    const v=Math.round(floor-i*range/4)+.5,n=tick*i;
    ctx.fillStyle='#9aadb2';ctx.fillText(n>=1000&&n%100===0?n/1000+'k':fmt(n),-10,v+4);
    ctx.setLineDash(i?[3,4]:[]);line(0,v,end,v,'#ffffff26');
  }
  ctx.setLineDash([]);
  for(let i=0;i<24;i+=3)line(pos(i),top,pos(i),floor,'#ffffff0d');
  const path=smoothTrace(ys),fill=new Path2D(path);
  fill.lineTo(pos(23),floor);fill.lineTo(pos(0),floor);fill.closePath();
  const gradient=ctx.createLinearGradient(0,top,0,floor);
  gradient.addColorStop(0,ink+'53');gradient.addColorStop(.64,ink+'1d');gradient.addColorStop(1,ink+'03');
  ctx.fillStyle=gradient;ctx.fill(fill);
  // Tonal contour lines share the exact profile, without creating a second data series.
  ctx.save();ctx.clip(fill);
  for(let i=1;i<=30;i++){
    const t=i/31;
    ctx.setTransform(widthScale,0,0,widthScale*(1-t),pad()*widthScale,floor*t*widthScale);
    ctx.lineWidth=.85;ctx.strokeStyle=ink+(Math.round(71*(1-t)+6)).toString(16).padStart(2,'0');ctx.stroke(path);
  }
  ctx.restore();
  ctx.save();ctx.shadowColor=ink+'77';ctx.shadowBlur=11;ctx.strokeStyle=ink;ctx.lineWidth=2.3;ctx.stroke(path);ctx.restore();
  const glow=ctx.createLinearGradient(0,y,0,floor+1);
  glow.addColorStop(0,ink+'44');glow.addColorStop(1,ink+'00');
  ctx.fillStyle=glow;ctx.fillRect(x-step/2,y,step,floor-y);
  ctx.setLineDash([3,4]);line(x,y,x,floor,ink+'b0');ctx.setLineDash([]);
  circle(x,y,11,ink+'30');circle(x,y,5.5,ink);circle(x,y,3,'#102426');
  const value=(locked?'• ':'')+fmt(series[target]);
  ctx.font='600 12px Consolas,monospace';ctx.textAlign='center';
  const tw=ctx.measureText(value).width+19;
  const left=Math.max(0,Math.min(end-tw,x-tw/2)),cy=Math.max(0,y-34);
  ctx.fillStyle=ink;ctx.beginPath();ctx.roundRect(left,cy,tw,23,5);ctx.fill();
  ctx.fillStyle='#102224';ctx.fillText(value,left+tw/2,cy+16);
  ctx.restore();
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
function selectHour(i){
  target=i;windowStats(i);
  const drill=$('.hourDrill');if(drill)drill.textContent=series===clients?'查看状态码分布 ↗':'查看 '+hh(i)+' 的 5xx ↗';
  hours.forEach((b,j)=>b.setAttribute('aria-pressed',String(j===i)));
  refresh();
}
all('.timeNav button').forEach((b,i)=>b.onclick=()=>selectHour((target+(i?1:23))%24));
all('.switch button').forEach((b,i)=>b.onclick=()=>{
  hold(false);
  series=[hourly,faults,clients][i];peak=Math.max(...series);
  trend.style.setProperty('--trace',scaleColor());
  all('.switch button').forEach(el=>el.setAttribute('aria-pressed',String(el===b)));
  hours.forEach((el,k)=>el.setAttribute('aria-label',i?hh(k)+' · '+b.textContent+' · '+fmt(series[k])+' 次':labels[k]));
  selectHour(series.indexOf(peak));
});
hours.forEach((b,i)=>{
  b.onfocus=()=>selectHour(i);
  b.onpointerdown=()=>{b.wasLocked=locked&&i===target};
  b.onclick=e=>{hold(e.detail?!b.wasLocked:!locked);selectHour(i)};
  b.onpointerenter=e=>{if(!locked&&e.pointerType==='mouse')selectHour(i)};
  b.onkeydown=e=>{
    if(['ArrowLeft','ArrowRight'].includes(e.key)){
      e.preventDefault();hours[(i+(e.key==='ArrowLeft'?23:1))%24].focus();
    }
  };
});
new ResizeObserver(resize).observe(chart);
resize();selectHour(target);

// 状态码圆环和路径排行使用实际请求数，明细表始终保留。
const colors=['#df6655','#ab473e','#f29a87','#923b3c'];
const codesTable=$('#status-title').closest('section'), pathsTable=$('#url-title').closest('section');
const rowsOf=card=>[...card.querySelectorAll('tbody tr')].filter(r=>r.cells.length===3);
const items=rowsOf(codesTable), urls=rowsOf(pathsTable);
if(items.length){
  const ring=document.createElement('div');
  ring.className='ring';
  const layout=document.createElement('div');
  layout.className='breakdown';
  const table=codesTable.querySelector('.table-wrap');
  codesTable.append(layout);layout.append(ring,table);
  const total=hourly.reduce((a,b)=>a+b,0);
  let start=0;
  const arcs=items.map((r,i)=>{
    const qty=number(r.cells[1]),end=start+360*qty/total;
    const family=r.cells[0].textContent[0];
    const color=({'1':'#96b8cd','2':'#179a87','3':'#7795a4','4':'#e6a541'})[family]||colors[i%colors.length];
    r.style.setProperty('--c',color);
    const arc=color+' '+start+'deg '+end+'deg';
    start=end;
    return arc;
  });
  function focus(row){
    ring.replaceChildren();
    const text=document.createElement('strong'),label=document.createElement('span');
    text.textContent=row?row.cells[2].textContent:fmt(total);
    label.textContent=row?'HTTP '+row.cells[0].textContent:'请求总数';
    ring.append(text,label);
    ring.style.background='conic-gradient('+arcs.map((s,i)=>row&&items[i]!==row?s.replace(/^#[a-f0-9]+/,'#e6eeec'):s).join(',')+')';
  }
  focus(null);
  for(const r of items){
    r.tabIndex=0;r.onfocus=r.onpointerenter=()=>focus(r);
    r.onblur=r.onpointerleave=()=>focus(null);
  }
}
if(urls.length) for(const r of urls){
  const meter=document.createElement('i');
  meter.style.width=100*number(r.cells[1])/number(urls[0].cells[1])+'%';
  r.cells[0].append(meter);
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


// 静态版只操作页面。只有从本机助手启动的页面才有任务通道。
const panel=document.createElement('aside');
panel.className='helper';
panel.innerHTML='<button class="orb" aria-label="打开日志助手" aria-expanded="false"><i></i></button><div class="dialog" role="dialog" aria-label="日志助手" hidden><div class="head"><b>巡检助手</b><small></small><button aria-label="关闭">×</button></div><div class="messages" role="log"></div><div class="tips"></div><form class="prompt"><input maxlength="360" aria-label="输入问题" placeholder="想查什么？" autocomplete="off"><button aria-label="发送">↑</button></form></div>';
document.body.append(panel);
const dialog=$('.dialog'),orb=$('.orb'),field=$('.dialog input');
const local=location.protocol==='http:'&&location.hostname==='127.0.0.1'&&/^\/agent\/[a-zA-Z0-9_-]{32,}\/$/.test(location.pathname);
$('.head small').textContent=local?(document.documentElement.dataset.ai==='on'?'DeepSeek':'本机任务'):'离线看板';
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
