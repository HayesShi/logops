// 数据来自同一份 CSV 生成的可访问表格，依赖均已嵌入页面。
const $ = s => document.querySelector(s);
const all = s => [...document.querySelectorAll(s)];
const number = cell => Number(cell.textContent.replaceAll(',', ''));
const fmt = n => n.toLocaleString('en-US');
const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
const hourly = all('.hour-details tbody tr').map(r => number(r.cells[1]));
const faults=hoursByError();
function hoursByError(){return all('.hour').map(b=>Number(b.dataset.errors))}
let levels=reduce?hourly.slice():hourly.map(()=>0),series=hourly,peak=Math.max(...series);
const hours = all('.hour');
const clients=hours.map(b=>Number(b.dataset.client));
const chart = $('.chart');
const legend=document.createElement('div');
legend.className='windowKey';
legend.innerHTML='<span>其他 <b></b></span><span>4xx <b></b></span><span>5xx <b></b></span>';
chart.after(legend);
function windowStats(i){
  const n=hourly[i],counts=[n-faults[i]-clients[i],clients[i],faults[i]];
  legend.querySelectorAll('b').forEach((node,k)=>{
    node.textContent=fmt(counts[k])+(n?' · '+(100*counts[k]/n).toFixed(1)+'%':'');
    node.parentElement.hidden=series!==hourly && (series===faults?k!==2:k!==1);
  });
}

const canvas = document.createElement('canvas');
canvas.setAttribute('aria-hidden','true');
chart.prepend(canvas);
chart.classList.add('drawn');
const ctx = canvas.getContext('2d');
let W,H,ratio,base,step,span;
const pos=i=>(i+.5)*step;
function yAt(index) {
  const i = Math.max(0,Math.min(23,index));
  const j = Math.floor(i), t = i-j, f = t*t*(3-2*t);
  return base - span * (levels[j]*(1-f) + levels[Math.min(23,j+1)]*f) / (peak || 1);
}
function resize() {
  W=chart.clientWidth; H=chart.clientHeight;
  ratio=Math.min(2,devicePixelRatio);
  canvas.width=W*ratio; canvas.height=H*ratio;
  step=W/24; base=H-26; span=base-(W<600?68:92);
  ctx.setTransform(ratio,0,0,ratio,0,0);
}
new ResizeObserver(resize).observe(chart);
resize();
let target=hourly.indexOf(peak), x=reduce?target:0,  last=performance.now();
let paused=reduce;
const labels=hours.map(b=>b.getAttribute('aria-label'));
all('.switch button').forEach((b,i)=>b.onclick=()=>{
  const prev=peak||1;series=[hourly,faults,clients][i];peak=Math.max(...series);levels=levels.map(v=>v*(peak||1)/prev);
  const sum=series.reduce((a,v)=>a+v,0);
  all('.switch button').forEach(el=>el.setAttribute('aria-pressed',String(el===b)));
  hours.forEach((el,k)=>el.setAttribute('aria-label',i?labels[k].slice(0,5)+' · '+fmt(series[k])+' 次 · '+(sum?series[k]*100/sum:0).toFixed(2)+'%':labels[k]));
  selectHour(series.indexOf(peak));
});
function selectHour(i){
  target=i;
  windowStats(i);
  const drill=$('.hourDrill');if(drill)drill.textContent=series===clients?'状态码分布 ↗':'查看 '+String(i).padStart(2,'0')+':00 的 5xx ↗';
  hours.forEach((b,j)=>b.setAttribute('aria-pressed',String(j===i)));
  $('.trend output').textContent=hours[i].getAttribute('aria-label');
}
windowStats(target);
hours.forEach((b,i)=>{
  b.onclick=b.onfocus=()=>selectHour(i);
  b.onkeydown=e=>{
    if(['ArrowLeft','ArrowRight'].includes(e.key)){
      e.preventDefault();
      hours[(i+(e.key==='ArrowLeft'?23:1))%24].focus();
    }
  };
});
chart.onpointermove=e=>{
  if(e.pointerType==='touch') return;
  const pointer=(e.clientX-chart.getBoundingClientRect().left)/step-.5;
  if(Math.hypot(e.clientX-chart.getBoundingClientRect().left-botX,e.clientY-chart.getBoundingClientRect().top-botY)>30) selectHour(Math.max(0,Math.min(23,Math.round(pointer))));
};

const toggle=document.createElement('button');
toggle.className='pause';
function motion(){
  toggle.textContent=paused?'▶':'Ⅱ';
  toggle.title=paused?'播放动画':'暂停动画';
  toggle.setAttribute('aria-label',toggle.title);
}
toggle.onclick=()=>{paused=!paused;motion()};
motion();
$('.trend .card-head').append(toggle);
const tau=2*Math.PI;
function dot(a,b,r,color) {
  ctx.beginPath();ctx.arc(a,b,r,0,tau);ctx.fillStyle=color;ctx.fill();
}
function line(a,b,c,d,color,width=1){
  ctx.beginPath();ctx.moveTo(a,b);ctx.lineTo(c,d);ctx.strokeStyle=color;
  ctx.lineWidth=width;ctx.stroke();
}
// Split whole windows by cumulative counts. A small tower cannot show fractional windows.
function windowMix(i,slots){
  if(series===faults)return [slots,0,0];
  if(series===clients)return [0,slots,0];
  const n=hourly[i]||1;
  const red=Math.round(slots*faults[i]/n);
  const warm=Math.round(slots*(faults[i]+clients[i])/n);
  return [red,warm-red,slots-warm];
}
function skyline(t){
  // 远景与数据楼群分层，数据楼的屋顶严格对应小时数值。
  const bg=ctx.createLinearGradient(0,0,0,base);
  bg.addColorStop(0,'#101934');bg.addColorStop(.58,'#34365b');bg.addColorStop(1,'#9f5e69');
  ctx.fillStyle=bg;ctx.fillRect(0,0,W,base);
  const moonX=W*.82;
  const moon=ctx.createRadialGradient(moonX,40,10,moonX,40,75);
  moon.addColorStop(0,'#ffdeac44');moon.addColorStop(1,'#ffcc9900');
  dot(moonX,40,75,moon);dot(moonX,40,14,'#ffdfb1');
  for(let i=0;i<125;i++){
    const a=((Math.abs(Math.sin(i*43.1))*20071+t*(i%4+1)*.5)%W), b=Math.abs(Math.sin(i*66.385))*base;
    ctx.globalAlpha=.5+.33*Math.sin(i*1.23+t);
    dot(a,b,i%7===0?1.2:.7,'#fff3e4');
  }
  ctx.globalAlpha=1;
  const flight=(t%8)/1.8;
  if(flight<1){
    const xx=W*(.83-flight*.54),yy=12+flight*68;
    const tail=ctx.createLinearGradient(xx,yy,xx+85,yy-20);
    tail.addColorStop(0,'#ccfaff');tail.addColorStop(1,'#9edaff00');
    line(xx,yy,xx+85,yy-20,tail,1.5);dot(xx,yy,1.9,'#fff');
  }
  for(let j=0;j<2;j++){
    ctx.fillStyle=j?'#292642':'#48405e';
    for(let i=0;i<W/18;i++){
      const h=11+(Math.sin(i*71.93+j*20)+1)*(j?.075:.145)*base;
      ctx.fillRect(i*18,base-h,17,h);
      if(i%4===0)ctx.fillRect(i*18+9,base-h-11,1,12);
    }
  }
  for(let i=0;i<24;i++){
    const a=pos(i),b=yAt(i),w=step*.865,left=a-w/2,h=base-b;
    const on=i===target;
    const tone=series===faults?'#ff606c':series===clients?'#ffd14c':'#8ad7ff';
    ctx.fillStyle=on?'#34445e':'#172640';ctx.fillRect(left,b,w,h);
    ctx.fillStyle=on?'#223351':'#10192e';ctx.fillRect(left+w*.74,b,w*.26,h);
    const cols=Math.max(1,Math.floor(w*.72/5.6));
    const floors=Math.max(0,Math.floor(h/6.5));
    const [red,yellow]=windowMix(i,floors*cols);
    for(let row=0;row<floors;row++){
      for(let col=0;col<cols;col++){
        const k=row*cols+col;
        ctx.fillStyle=k<red?'#ff5966':k<red+yellow?'#ffcf48':'#7bcfff';
        ctx.globalAlpha=on?1:.87+.11*Math.sin(t*1.1+col+row);
        ctx.fillRect(left+1.5+col*w*.7/cols,b+2.5+row*6.5,Math.max(1,w*.7/cols-1.9),3.5);
      }
      ctx.globalAlpha=1;
      if(w>18)line(left+w*.79,b+4+row*6.5,left+w*.92,b+4+row*6.5,'#566484',1.6);
    }
    ctx.shadowColor=on?'#fdf2bc':tone;ctx.shadowBlur=on?14:4;
    line(left,b,left+w,b,on?'#fff9d2':tone,2);ctx.shadowBlur=0;
  }
  line(0,base,W,base,'#ffa469',1);
  for(let n=0;n<11;n++){
    const u=(t*42+n*129.48)%W;
    const a=n%2?u:W-u;
    line(a,base+3,a+5,base+3,n%2?'#90ebff':'#ff9174',1.5);
  }
}
let botX=0,botY=0;
function courier(t){
  const small=W<540, scale=small?.68:1;
  const a=pos(x),roof=yAt(x),center=Math.max(38*scale,Math.min(W-38*scale,a));
  const b=roof-47*scale+Math.sin(t*3)*3;
  botX=center;botY=b;
  const beam=ctx.createLinearGradient(0,b,0,roof);
  beam.addColorStop(0,'#ffdd8880');beam.addColorStop(1,'#ffdd8814');
  ctx.fillStyle=beam;ctx.beginPath();ctx.moveTo(center,b);ctx.lineTo(a-step*.42,roof);ctx.lineTo(a+step*.42,roof);ctx.fill();
  ctx.save();ctx.translate(center,b);ctx.scale(scale,scale);ctx.rotate(Math.tanh(target-x)*.21);
  const light=ctx.createRadialGradient(0,0,4,0,0,41);
  light.addColorStop(0,'#63eaff99');light.addColorStop(1,'#63eaff00');dot(0,0,41,light);
  function rect(left,top,w,h,r,c){
    ctx.fillStyle=c;ctx.beginPath();ctx.roundRect(left,top,w,h,r);ctx.fill();
  }
  ctx.lineCap='round';
  line(0,-11,3,-23,'#d7efff',2);dot(3,-24,3.3,'#ff9856');
  for(const side of [-1,1]){
    const dx=side*24,dy=Math.sin(t*5+side)*1.3;
    line(side*13,2,dx,dy,'#879ec4',4);
    rect(dx-5,dy-7,10,16,5,'#ff8442');
    rect(dx-2,dy+9,4,4+Math.abs(Math.sin(t*10))*6,2,'#83ebff');
  }
  rect(-12,7,24,13,6,'#ccd9e9');rect(-6,13,12,3,1.5,'#f4682d');
  const body=ctx.createLinearGradient(0,-17,0,15);
  body.addColorStop(0,'#fffdf4');body.addColorStop(1,'#9eb2d3');
  rect(-20,-17,40,30,13,body);rect(-16,-12,32,21,10,'#0b192c');
  const gaze=Math.tanh(target-x)*3,blink=(t%4.7>4.54?1:8);
  for(const side of [-1,1]) rect(side*6-2+gaze,-2-blink/2,4.5,blink,2,'#70f4ff');
  ctx.restore();
  const txt=fmt(series[target]),side=center>W*.68?-1:1;
  ctx.font='bold 13px monospace';
  const wide=ctx.measureText(txt).width+16;
  const left=Math.max(0,Math.min(W-wide,center+side*35*scale-(side<0?wide:0)));
  ctx.fillStyle='#ffe1b3';ctx.beginPath();ctx.roundRect(left,b-13,wide,23,7);ctx.fill();
  ctx.fillStyle='#362819';ctx.fillText(txt,left+8,b+3);
}
chart.addEventListener('click',e=>{
  const box=chart.getBoundingClientRect();
  if(Math.hypot(e.clientX-box.left-botX,e.clientY-box.top-botY)<30) document.querySelector('.orb')?.click();
},true);
function frame(now) {
  if(chart.hidden || !chart.clientWidth){if(!paused)requestAnimationFrame(frame);return}
  const dt=Math.min(.05,(now-last)/1000);last=now;
  const t=paused?1:now/1000;
  const diff=target-x;
  const inc=paused?diff:Math.sign(diff)*Math.min(Math.abs(diff),dt*13,Math.abs(diff)*dt*8);
  x+=inc;
  ctx.clearRect(0,0,W,H);
  levels=levels.map((v,i)=>paused?series[i]:v+(series[i]-v)*Math.min(1,dt*7));
  skyline(t);courier(t);
  if(!paused) requestAnimationFrame(frame);
}
function refresh(){if(paused){frame(performance.now())}}
toggle.addEventListener('click',()=>requestAnimationFrame(frame));
new MutationObserver(refresh).observe($('.trend output'),{childList:true});
new ResizeObserver(refresh).observe(chart);
requestAnimationFrame(frame);
// 状态码圆环和路径排行使用实际请求数，明细表始终保留。
const colors=['#358074','#7bb9a7','#f5b45e','#ed7549','#bf493e','#78384a'];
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
    const color=colors[i%colors.length];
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
    ring.style.background='conic-gradient('+arcs.map((s,i)=>row&&items[i]!==row?s.replace(/^#[a-f0-9]+/,'#ede9e1'):s).join(',')+')';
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
if(!reduce) for(const stat of all('.metric strong')){
  const v=number(stat),start=performance.now();
  function count(now){
    const f=Math.min(1,Math.max(0,(now-start)/850));
    stat.textContent=fmt(Math.round(v*(1-(1-f)**3)));
    if(f<1) requestAnimationFrame(count);
  }
  requestAnimationFrame(count);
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
panel.innerHTML='<button class="orb" aria-label="打开巡检助手" aria-expanded="false"><i></i></button><div class="dialog" role="dialog" aria-label="巡检助手" hidden><div class="head"><b>巡检助手</b><small></small><button aria-label="关闭">×</button></div><div class="messages" role="log"></div><div class="tips"></div><form class="prompt"><input maxlength="360" aria-label="输入问题" placeholder="想查什么？" autocomplete="off"><button aria-label="发送">↑</button></form></div>';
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
