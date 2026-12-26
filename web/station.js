// Local incident workspace. All imported rows stay in this tab.
;(()=>{
const root=el('dialog','station');
document.body.append(root);
const entry=btn('事件中心',()=>openStation(''),'stationEntry');
$('.exportMenu').before(entry);
root.innerHTML=`<header><b><i>///</i> 事件中心</b><nav></nav><span class="who"></span><button class="closeStation" aria-label="返回看板">×</button></header><div class="stationBody"><section class="controls"><select aria-label="选择来源"></select><button class="upload">↑ 导入日志</button><input type="file" hidden accept=".log,.txt,.gz"><span class="origin"></span><button class="brief">导出复盘 ↓</button></section><div class="notice" role="status"></div><div class="work"></div></div>`;
const $s=q=>root.querySelector(q),work=$s('.work'),picker=$s('select'),note=$s('.notice');
const pad=x=>String(x).padStart(2,'0'),time=i=>pad(Math.floor(i/12))+':'+pad(i%12*5);
const clock=t=>new Date(t*1000).toISOString().slice(11,19);
const date=t=>new Date(t*1000).toLocaleString('zh-CN',{hour12:false});
const dayBefore=(d,n)=>new Date(Date.parse(d)-86400000*n).toISOString().slice(0,10);
const emptyBins=()=>Array.from({length:288},()=>[0,0,0]);
const demo=Array.from({length:96},(_,i)=>{
 const load=60+Math.round(6*Math.sin(i/2)+10*Math.sin(i*.39)**2+Math.max(0,1-Math.abs(i-46)/24)*135);
 const e=Math.round(load*(i<32||i>69?.008:i<44?(i-31)*.032:i<54?.39:(70-i)*.023));
 return [load,3,e];
});
let frame=[],logFrame=[];
let snapshot={role:'离线',alerts:[],limits:{'5xx':10},samples:[],logs:[]},days={},uploaded={},tab='',rows=[],left=0,right=0,focus=0,timer,drag=null,ready=false;
let automationPanel=null;
const tracks=['故障回放','历史对比'];
if(local)tracks.push('实时日志','告警','自动化运维','数据库');
if(classroom)tracks.push('现场实验');
if(local&&!classroom)tracks.push('规则','审计','成员');
const add=(p,tag,cls,text)=>{const a=el(tag,cls,text);p.append(a);return a};
const api=async (path,body)=>{
 const res=await dashboardRequest(path,body?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{cache:'no-store'});
 if(!res.ok)throw Error('无法读取数据，请检查服务与访问权限');
 const result=await res.json();if(result.error)throw Error(result.error);return result;
};
const fail=e=>note.textContent=e.message;
function options(preferred){
 const old=preferred||picker.value;picker.replaceChildren();
 for(const [prefix,map] of [['导入',uploaded],['原始日志',days]])for(const day of Object.keys(map).sort().reverse())picker.add(new Option(prefix+' · '+day,prefix+day));
 picker.add(new Option('报表 · 跨日合并','all'));picker.add(new Option('模拟演练 · 服务故障','demo'));
 if([...picker.options].some(o=>o.value===old))picker.value=old;
}
options();
const liveMode=()=>tab==='实时日志';
const simulated=()=>picker.value==='demo'&&!liveMode();
const label=i=>liveMode()?(frame[i]?clock(frame[i][0]):'—'):simulated()?('12:'+pad(Math.floor(i/6))+':'+pad(i%6*10)):time(i);
const origin=()=>liveMode()?'Web 容器 · 实时采样':picker.selectedOptions[0].text;
const dataset=()=>picker.value.startsWith('导入')?uploaded:days;
const total=(list)=>list.reduce((v,r)=>v.map((x,i)=>x+r[i]),[0,0,0]);
const threshold=()=>simulated()?10:snapshot.limits['5xx'];
function incidents(){
 const result=[];
 rows.forEach(([n,c,e],i)=>{
  if(i<left||i>right||!n)return;
  const avg=i>=6?sum(rows.slice(i-6,i).map(r=>r[0]))/6:0;
  const bad=e*100>=threshold()*n?'5xx 超限':avg&&n>=avg*2&&n>=10?'流量突增':'';
  if(!bad)return;
  let last=result.at(-1);
  if(!last||last.end!==i-1||last.type!==bad){last={start:i,end:i,type:bad,peak:i,value:-1};result.push(last)}
  const value=bad==='流量突增'?n:e/n;last.end=i;
  if(value>last.value){last.peak=i;last.value=value}
 });return result;
}
function stop(){clearInterval(timer);timer=null;if($s('.play'))$s('.play').textContent='▶ 播放'}
function initChart(){
 stop();
 frame=snapshot.samples;logFrame=snapshot.logs;
 rows=liveMode()?frame.map(r=>[r[1],r[6]||0,r[2]]):simulated()?demo:picker.value==='all'?bins:dataset()[picker.value.slice(-10)];
 left=0;right=rows.length-1;focus=liveMode()?right:simulated()?0:Math.max(0,rows.findIndex(r=>r[2]===Math.max(...rows.map(a=>a[2]))));
 work.innerHTML=`<div class="metricsRow"></div><div class="stage"><div class="stageContent"><div class="stageHead"><strong></strong><span></span><button class="resetRange">全时段</button></div><div class="legend"><span>请求量</span><span>5xx 率</span><span>阈值 ${threshold()}%</span></div><canvas aria-label="拖动框选时段，单击定位"></canvas><div class="transport"><button class="play">▶ 播放</button><output></output><input type="range" min="0" aria-label="回放位置"><select aria-label="播放速度"><option>1×</option><option>2×</option><option>4×</option></select></div></div><aside><h3>采样详情</h3><div class="point"></div></aside></div><div class="lower"><section><h3></h3><div class="listing"></div></section><section><h3>故障研判</h3><p></p><div class="diagnosis"></div></section></div>`;
 const canvas=$s('canvas'),slider=$s('.transport input');
 $s('.stageHead strong').textContent=origin();
 $s('.stageHead span').textContent=liveMode()?'UTC · 最近 720 次采样':simulated()?'模拟数据 · 每 10 秒':'每 5 分钟 · 日志当地时刻';
 const idx=e=>Math.min(rows.length-1,Math.max(0,Math.floor((e.clientX-canvas.getBoundingClientRect().left-45)/(canvas.clientWidth-59)*rows.length)));
 canvas.onpointerdown=e=>{if(!rows.length)return;stop();canvas.setPointerCapture(e.pointerId);drag=idx(e);focus=drag;if(focus<left||focus>right){left=0;right=rows.length-1}paint()};
 canvas.onpointermove=e=>{if(drag===null)return;focus=idx(e);left=Math.min(drag,focus);right=Math.max(drag,focus);paint()};
 canvas.onpointercancel=()=>{drag=null;refresh()};
 canvas.onpointerup=()=>{drag=null;refresh()};
 $s('.resetRange').onclick=()=>{if(liveMode())return initChart();left=0;right=rows.length-1;refresh()};
 slider.oninput=()=>{stop();focus=+slider.value;paint()};
 $s('.play').onclick=()=>{
  if(timer)return stop();
  if(focus>=right||focus<left)focus=left;
  $s('.play').textContent='Ⅱ 暂停';paint();
  timer=setInterval(()=>{focus=Math.min(focus+1,right);paint();if(focus>=right)stop()},350/parseInt($s('.transport select').value));
 };
 $s('.transport select').onchange=()=>{if(timer){stop();$s('.play').click()}};
 refresh();
}
function paint(){
 const canvas=$s('canvas'),ctx=canvas.getContext('2d'),w=canvas.clientWidth,h=260,ratio=Math.min(2,devicePixelRatio);
 canvas.width=w*ratio;canvas.height=h*ratio;ctx.scale(ratio,ratio);
 const dx=(w-59)/Math.max(1,rows.length),x=i=>45+dx*i;
 const rect=(a,b,c,d,color)=>{ctx.fillStyle=color;ctx.fillRect(a,b,c,d)};
 ctx.font='11px Consolas,monospace';
 const text=(t,x,y,color='#687781')=>{ctx.fillStyle=color;ctx.fillText(t,x,y)};
 const max=Math.max(1,...rows.map(r=>r[0]));
 for(const y of [18,78,138,172,228])rect(45,y,w-59,1,'#e3e7e9');
 text(fmt(max),1,22);text('0',12,141);text('100%',0,176);text('0%',12,228);
 rows.forEach(([n,c,e],i)=>{
  const bw=Math.max(.8,Math.min(22,dx*.75)),a=x(i+.5)-bw/2;
  rect(a,138-n*120/max,bw,n*120/max,'#446f87');
  if(n)rect(a,228-e*56/n,bw,e*56/n,'#db532f');
 });
 const y=228-56*threshold()/100;
 ctx.setLineDash([3,4]);ctx.beginPath();ctx.moveTo(45,y);ctx.lineTo(w-14,y);ctx.strokeStyle='#ca582f';ctx.stroke();ctx.setLineDash([]);
 rect(45,7,x(left)-45,225,'#f1f3f4ad');rect(x(right+1),7,x(rows.length)-x(right+1),225,'#f1f3f4ad');
 const count=Math.min(rows.length,w<520?3:simulated()?8:6);
 for(let i=0;i<count;i++){const k=Math.floor(i*rows.length/count);text(label(k),x(k)-7,249)}
 if(!rows.length){text('等待采样',60,65);$s('.play').disabled=true;return}
 if(simulated()){
  for(const k of [22,35,44,54,66]){
   const a=x(k+.5);rect(a,14,1,214,'#182e441a');
   ctx.beginPath();ctx.arc(a,9,3.5,0,2*Math.PI);ctx.fillStyle=k<=focus?'#dd522b':'#adb8bf';ctx.fill();
  }
  rect(x(focus+1),15,x(rows.length)-x(focus+1),215,'#ffffff77');
 }
 rect(Math.floor(x(focus+.5)),4,1,228,'#202b33');
 const [n,c,e]=rows[focus],point=$s('.point');point.replaceChildren();
 add(point,'strong','',label(focus));
 const over=n&&100*e/n>=threshold();
 const phase=simulated()?['平稳运行','流量上升','5xx 告警','排查上游服务','错误回落','服务恢复'][[22,35,44,54,66,96].findIndex(k=>focus<k)]:!n?'无请求':over?'5xx 超限':'低于 5xx 阈值';
 add(point,'span','phase'+(over?' hot':''),phase);
 const details=[['请求',fmt(n)],['5xx',fmt(e)],['5xx 率',rateText(e,n)]];
 if(liveMode())['CPU','内存','磁盘'].forEach((k,j)=>details.push([k,(frame[focus][j+3]??'—')+'%']));
 else details.push(['4xx',fmt(c)]);
 for(const [k,v] of details){const line=add(point,'div');add(line,'span','',k);add(line,'b','',v)}
 if(!liveMode()&&!simulated()&&!picker.value.startsWith('导入')){
  point.append(btn('定位该时段 5xx ↗',()=>{
    root.close();jump('errors:'+Math.floor(focus/12),false);selectInterval(focus%12*5,5);
    if(picker.value!=='all'){
      const d=picker.value.slice(-10).split('-');
      const key=d[2]+'/'+('Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec'.split(' ')[+d[1]-1])+'/'+d[0];
      if([...dayFilter.options].some(a=>a.value===key))dayFilter.value=key;
      else searchBox.value='[该日期没有错误请求]';
    }
    filterEvents()
  },'traceLink'));
 }
 const slider=$s('.transport input');slider.max=right;slider.min=left;slider.value=focus;$s('output').textContent=label(focus);
}
function refresh(){
 const [n,c,e]=total(rows.slice(left,right+1)),issues=incidents(),metrics=$s('.metricsRow');
 metrics.replaceChildren();
 const period=rows.length?label(left)+' – '+label(liveMode()?right:right+1):'—';
 for(const [k,v] of [['选中时段',period],['请求量',fmt(n)],['5xx 数量',fmt(e)],['5xx 率',rateText(e,n)],['异常区间',issues.length]]){
  const box=add(metrics,'div');add(box,'span','',k);add(box,'strong','',v);
 }
 const list=$s('.listing');list.replaceChildren();
 $s('.lower h3').textContent=liveMode()?'最近 Web 请求 · UTC':'异常时间线';
 if(liveMode()){
  if(rows.length){
   const start=frame[left-1]?.[0]??frame[left][0]-5,end=frame[right][0];
   for(const r of logFrame.slice().reverse()){
    const sec=r[0].split(':').reduce((v,x)=>v*60+Number(x),0);
    const at=end-((end-sec+86400)%86400);
    if(at>=start&&at<end)add(list,'code','',r.join('   '));
   }
  }
  if(!list.childElementCount)add(list,'p','','最近 50 条记录中没有匹配项');
 }else{
  for(const a of issues){
   const link=btn('',()=>{stop();focus=a.peak;paint()});
   add(link,'time','',label(a.start)+' – '+label(a.end+1));add(link,'span','',a.type);
   add(link,'b','',a.type==='流量突增'?fmt(a.value):rateText(a.value,1));list.append(link);
  }
  if(!issues.length)add(list,'p','','这个时段未触发规则');
 }
 const summary=!n?'当前时段没有请求。':('共 '+fmt(n)+' 次请求，'+fmt(e)+' 次 5xx。'+(issues.length?'首个异常出现在 '+label(issues[0].start)+'。':'没有连续超限记录。')+(e?'建议对照同一时段的上游服务日志。':''));
 $s('.lower section:last-child p').textContent=summary;
 if(simulated()){
  for(const [at,status] of [[22,'访问量开始上升'],[35,'错误率触发告警'],[44,'排查上游服务'],[54,'错误率开始回落'],[66,'恢复到阈值以下']]){
   if(at<left||at>right)continue;
   const b=btn('',()=>{stop();focus=at;paint()});add(b,'time','',label(at));add(b,'span','',status);list.append(b);
  }
 }
 const diag=$s('.diagnosis');diag.replaceChildren();
 if(!liveMode()&&!simulated()&&picker.value==='all'&&e){
   const hit=new Map();
   for(const row of events()){
    const slot=Number(row[0].slice(12,14))*12+Math.floor(Number(row[0].slice(15,17))/5);
    if(slot>=left&&slot<=right)hit.set(row[3],1+(hit.get(row[3])||0));
   }
   const top=[...hit].sort((a,b)=>b[1]-a[1])[0];
   if(top)add(diag,'div','leadPath',top[0]+' · '+fmt(top[1])+' 次 5xx');
 }

 if(local&&(snapshot.role==='管理员'||snapshot.role==='演示员')&&n){
  const ai=btn('AI 诊断 ↗',async()=>{
   if(!snapshot.ai){openKeys();return}
   ai.disabled=true;
   try{const r=await api('diagnose',{q:JSON.stringify([n,c,e,right-left+1])});add(diag,'p','',r.message)}
   catch(err){fail(err)}finally{ai.disabled=false}
  });
  ai.title='仅发送请求数、4xx、5xx 和时段数';if(!snapshot.ai)ai.textContent=classroom?'DeepSeek 连接说明':'连接 AI ↗';
  diag.append(ai);
 }
 $s('.brief').onclick=()=>{
  const body=['# '+origin()+' · 事件复盘',period,summary,...(simulated()?[list.innerText]:[]),...issues.map(a=>label(a.start)+' – '+label(a.end)+'（末次采样） '+a.type+'，峰值 '+label(a.peak)),diag.querySelector('p')?.textContent||'','判定规则：5xx 占比 ≥ '+threshold()+'%，或请求数 ≥ 10 且达到前六个时段均值的两倍。'].join('\n\n');
  const a=el('a');a.download='logops-incident.md';a.href=URL.createObjectURL(new Blob([body],{type:'text/plain'}));a.click();setTimeout(()=>URL.revokeObjectURL(a.href),3000);
 };
 paint();
}
function table(cols,items){
 const wrap=add(work,'div','sheet'),t=add(wrap,'table'),h=add(t,'thead'),tr=add(h,'tr');
 cols.forEach(c=>add(tr,'th','',c));const body=add(t,'tbody');
 for(const row of items){const r=add(body,'tr');for(const v of row){const cell=add(r,'td');if(v instanceof Node)cell.append(v);else cell.textContent=v}}
 if(!items.length)add(work,'p','','暂无记录');
}
function compare(){
 const map=dataset(),keys=Object.keys(map).sort().reverse(),d=keys.find(k=>picker.value.endsWith(k))||keys[0];
 if(!d){add(work,'p','','请选择带日期的日志或导入文件。');return}
 for(const len of [1,7]){
  const group=start=>Array.from({length:len},(_,i)=>map[dayBefore(d,start+i)]).filter(Boolean);
  const a=group(0),b=group(len),one=total(a.flat()),two=total(b.flat()),complete=a.length===len&&b.length===len;
  add(work,'h3','',len===1?d+' 与前一天':'截至 '+d+' 的近七日与前七日');
  table(['指标','当前 · '+a.length+'/'+len+' 天','上期 · '+b.length+'/'+len+' 天','变化'],['请求','4xx','5xx'].map((k,i)=>[k,fmt(one[i]),b.length?fmt(two[i]):'—',complete&&two[i]?((one[i]/two[i]-1)*100).toFixed(2)+'%':'—']));
  if(!complete)add(work,'p','','日期覆盖不完整，仅列已有记录。');
 }
 table(['日志日期','请求','4xx','5xx','5xx 率'],keys.map(k=>{const [n,c,e]=total(map[k]);return [btn(k,()=>{picker.value=(map===days?'原始日志':'导入')+k;go('故障回放')}),fmt(n),fmt(c),fmt(e),rateText(e,n)]}));
}
async function update(){
 snapshot=await api('station');
 $s('.who').textContent=snapshot.user===snapshot.role?snapshot.role:snapshot.user+' · '+snapshot.role;
 const count=snapshot.alerts.filter(a=>!a.end).length;
 entry.textContent='事件中心'+(count?' · '+count:'');
}
async function change(payload){
 try{const r=await api('station',payload);await update();go(tab);
 if(r.link){const input=add(work,'input','invite');input.readOnly=true;input.value=r.link;input.select();note.textContent='仅此一次显示访问地址，限本机使用，8 小时或重启后失效。'}
 else note.textContent='已保存';
 }catch(e){fail(e)}
}
function admin(){
 const {role,alerts,limits,audit,grants}=snapshot;
 if(tab==='告警'){
 table(['触发时间','监控项','触发值','状态','处理人',classroom?'恢复时间':'操作 / 恢复时间'],alerts.map(a=>[date(a.start),a.k,a.desc,a.status,a.owner||'—',a.end?date(a.end):classroom||role==='访客'||a.status==='处理中'?'等待指标恢复':btn(a.status==='待确认'?'确认':'开始处理',()=>change({action:a.status==='待确认'?'ack':'work',id:a.id}))]));
 }else if(tab==='规则'){
 const form=add(work,'form','rules');add(form,'h3','','实时告警阈值');
 for(const [k,v] of Object.entries(limits)){const l=add(form,'label','',k+(k==='请求'?' / 采样周期':' / %'));const input=add(l,'input');Object.assign(input,{name:k,value:v,type:'number',required:true,min:1,max:k==='请求'?100000:100,disabled:role!=='管理员'})}
 if(role==='管理员'){add(form,'button','','保存规则');form.onsubmit=e=>{e.preventDefault();change({action:'limits',limits:Object.fromEntries([...new FormData(form)].map(([k,v])=>[k,+v]))})}}
 add(work,'p','','达到阈值时触发，指标恢复后自动关闭。主机巡检仍按课程规定的固定阈值执行。');
 }else if(tab==='审计'){
 if(role==='访客')return add(work,'p','','仅管理员与运维员可查看操作记录。');
 table(['时间','操作者','操作','结果'],audit.map(([t,...r])=>[date(t),...r]));
 }else{
 if(role!=='管理员')return add(work,'p','','仅管理员可授权。');
 const f=add(work,'form','grant');f.innerHTML='<input name="name" required maxlength="20" placeholder="成员名称"><select name="role"><option>访客</option><option>运维员</option></select><button>生成临时访问地址</button>';
 f.onsubmit=e=>{e.preventDefault();change({action:'grant',...Object.fromEntries(new FormData(f))})};
 table(['成员','角色','到期时间','操作'],grants.map(g=>[g.name,g.role,date(g.expires),btn('撤销',()=>change({action:'revoke',id:g.id}))]));
 }
}
function go(next,initialRequest=''){
 stop();automationPanel?.dispose();automationPanel=null;drag=null;tab=next;note.textContent='';work.replaceChildren();
 root.classList.toggle('opsPage',next==='自动化运维');
 root.scrollTop=0;
 root.querySelectorAll('nav button').forEach(b=>b.setAttribute('aria-pressed',b.textContent===tab));
 root.querySelector('nav button[aria-pressed=true]')?.scrollIntoView({block:'nearest',inline:'nearest'});
 $s('.controls').hidden=!tracks.slice(0,3).includes(tab);
 picker.hidden=$s('.upload').hidden=liveMode();$s('.brief').hidden=tab==='历史对比';
 $s('.origin').textContent=liveMode()?'约 5 秒采样 · UTC':'';
 if(tab==='故障回放'||liveMode())initChart();
 else if(tab==='历史对比')compare();
 else if(tab==='自动化运维')automationPanel=window.mountAutomation(work,api,fail,initialRequest);
 else if(tab==='现场实验')automationPanel=window.mountExperiments(work,api);
 else if(tab==='数据库')automationPanel=window.mountDatabaseExplorer(work,api,fail,initialRequest);
 else admin();
}
async function selectStation(name,initialRequest=''){
 if(local&&!ready&&['故障回放','历史对比'].includes(name)){
  try{days=await api('days');options('all');ready=true}
  catch(error){fail(error)}
 }
 go(name,initialRequest);
}
for(const name of tracks)$s('nav').append(btn(name,()=>selectStation(name)));
picker.onchange=()=>go(tab);
const file=$s('input[type=file]');
$s('.upload').onclick=()=>file.click();
async function loadFile(f){
 if(!f)return;
 note.textContent='正在本机解析…';
 try{
 if(f.size>33554432)throw Error('文件超过 32 MB');
 const stream=/\.gz$/i.test(f.name)?f.stream().pipeThrough(new DecompressionStream('gzip')):f.stream();
 const reader=stream.pipeThrough(new TextDecoderStream()).getReader();
 const map={};let carry='',length=0,ok=0,bad=0;
 for(;;){
 const {value='',done}=await reader.read();length+=value.length;
 if(length>64000000){await reader.cancel();throw Error('解压后内容过大')}
 const lines=(carry+value).split('\n');carry=done?'':lines.pop();
 for(const line of lines){
 if(!line.trim())continue;
 const m=line.match(/^\S+ \S+ \S+ \[(\d\d)\/(\w{3})\/(\d{4}):([01]\d|2[0-3]):([0-5]\d):[0-5]\d [+-]\d{4}\] "[^"]*" (\d{3})(?:\s|$)/);
 if(!m){bad++;continue}
 const day=m[3]+'-'+pad(1+'Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec'.split(' ').indexOf(m[2]))+'-'+m[1];
 if(!Number.isFinite(Date.parse(day))||new Date(day).toISOString().slice(0,10)!==day){bad++;continue}
 if(!map[day]){if(Object.keys(map).length>=366)throw Error('单次最多导入 366 天');map[day]=emptyBins()}
 const row=map[day][m[4]*12+Math.floor(m[5]/5)];row[0]++;if(/^[45]/.test(m[6]))row[+m[6][0]-3]++;ok++;
 }
 if(done)break;
 }
 if(!ok)throw Error('未识别到 Nginx Combined 格式的请求');
 uploaded=map;options('导入'+Object.keys(map).sort().at(-1));go('故障回放');note.textContent='已导入 '+fmt(ok)+' 条 · 跳过 '+fmt(bad)+' 行 · 仅本页可用';
 }catch(e){fail(e)}finally{file.value=''}
}
file.onchange=()=>loadFile(file.files[0]);
document.addEventListener('dragover',e=>{if(e.dataTransfer.types.includes('Files'))e.preventDefault()});
document.addEventListener('drop',async e=>{if(!e.dataTransfer.files.length)return;e.preventDefault();const f=e.dataTransfer.files[0];if(!root.open)await openStation('');loadFile(f)});
window.openStation=async(q='',initialRequest='')=>{
 if(!root.open)root.showModal();
 const name=tracks.find(t=>q.includes(t))||(/自动恢复|故障自愈|任务编排|工作流编辑/.test(q)?'自动化运维':/权限/.test(q)?'成员':/阈值/.test(q)?'规则':tracks[0]);
 try{
 if(local)await update();
 await selectStation(tracks.includes(name)?name:tracks[0],initialRequest);if(/导入|上传/.test(q))file.click();
 }catch(e){go('故障回放');fail(e)}
};
$s('.closeStation').onclick=()=>root.close();root.onclose=()=>{stop();automationPanel?.dispose();automationPanel=null};
window.addEventListener('resize',()=>{if(root.open&&$s('canvas'))paint()});
if(local)setInterval(async()=>{
 if(document.hidden||drag!==null||timer)return;
 try{if(!root.open){const {count}=await api('count');entry.textContent='事件中心'+(count?' · '+count:'');return}await update();if(liveMode()&&right===rows.length-1&&left===0&&focus===right)initChart();else if(tab==='告警')go(tab)}catch(e){fail(e)}
},5000);
})();
