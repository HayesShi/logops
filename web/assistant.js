// Only local navigation actions are clickable. Treat model output as untrusted text.
const md=window.markdownit({html:false,linkify:false,breaks:true,typographer:false})
  .disable(['link','image','autolink','reference']);
md.inline.ruler.before('escape','formula',(state,silent)=>{
  const s=state.src,p=state.pos;
  const pair=[['$$','$$'],['\\[','\\]'],['\\(','\\)'],['$','$']].find(x=>s.startsWith(x[0],p));
  if(!pair)return false;
  const start=p+pair[0].length;
  let end=s.indexOf(pair[1],start);
  while(end>=0 && s[end-1]==='\\')end=s.indexOf(pair[1],end+1);
  if(end<=start||end-start>1500||end>=state.posMax)return false;
  if(pair[0]==='$' && (/\s/.test(s[start])||/\s/.test(s[end-1])||s.slice(start,end).includes('\n')))return false;
  if(!silent){
    const token=state.push('formula','',0);
    token.content=s.slice(start,end);
    token.block=pair[0]==='$$'||pair[0]==='\\[';
  }
  state.pos=end+pair[1].length;
  return true;
});
md.renderer.rules.formula=(tokens,i)=>{
  const token=tokens[i];
  try{
    return katex.renderToString(token.content,{displayMode:token.block,output:'mathml',
      strict:'ignore',trust:false,maxExpand:150,maxSize:8,throwOnError:true});
  }catch{return '<code>'+md.utils.escapeHtml(token.content)+'</code>'}
};
const el=(tag,cls='',text='')=>{
  const n=document.createElement(tag);n.className=cls;n.textContent=text;return n;
};
function btn(text,fn,cls='',symbol=''){
  const b=el('button',cls,text);b.type='button';b.onclick=fn;
  if(symbol)b.insertAdjacentHTML('afterbegin',icon(symbol));
  return b;
}
function clipboard(text,b){
  const old=b.textContent;
  function result(label){b.textContent=label;setTimeout(()=>b.textContent=old,1500)}
  if(!navigator.clipboard)return result('请手动复制');
  navigator.clipboard.writeText(text).then(()=>result('已复制'),()=>result('请手动复制'));
}
function renderText(node,source){
  node.classList.remove('pending');
  node.innerHTML=md.render(String(source).slice(0,16000));
  for(const table of node.querySelectorAll('table')){
    const wrap=el('div','tableScroll');table.replaceWith(wrap);wrap.append(table);
  }
  for(const pre of node.querySelectorAll('pre')){
    const code=pre.textContent;
    const copy=btn('复制',()=>clipboard(code,copy),'copyCode');pre.before(copy);
  }
}
const stream=$('.messages'),tips=$('.tips'),promptForm=$('.prompt');
function say(text,user=false){
  const line=el('div',user?'asked':'answer',text);
  stream.append(line);stream.scrollTop=stream.scrollHeight;
  return line;
}
const sum=a=>a.reduce((v,n)=>v+n,0);
const totalCount=sum(hourly),errorCount=sum(faults);
const high=a=>a.indexOf(Math.max(...a));
const hourText=i=>String(i).padStart(2,'0')+':00';
const rateText=(a,b)=>b?(100*a/b).toFixed(2)+'%':'—';
const pctByHour=hourly.map((n,i)=>n?faults[i]/n:-1);
const quoteCode=cmd=>'\n\n~~~bash\n'+cmd+'\n~~~\n';
const mdTable=(labels,records)=>[labels,labels.map(()=>'---'),...records].map(row=>'| '+row.join(' | ')+' |').join('\n');
const targets={
  reports:['报告中心','reports','#reportCenter'],
  city:['分时流量','home','.trend'],errors:['错误日志','errors','#records'],
  urls:['热门路径','home','[aria-labelledby="url-title"]'],status:['状态码','home','[aria-labelledby="status-title"]'],
  trend:['对比趋势','analysis','#compare'],heat:['错误率热力图','analysis','#heat'],
  archive:['历史快照','analysis','#archive'],host:['主机负载','host','#live'],
  services:['容器状态','host','#services'],logs:['访问日志','host','#logs'],tasks:['运维操作','host','#tasks'],
  cpu:['CPU','host','.vitals article:nth-child(1)'],disk:['磁盘','host','.vitals article:nth-child(3)'],memory:['内存','host','.vitals article:nth-child(2)'],
  db:['PostgreSQL','host','#services>div:nth-child(2)'],web:['Nginx','host','#services>div:first-child'],
  export:['导出报表','home','.exportMenu'],home:['总览','home','.metrics']
};
let pinned='',previousHour=null;
function locate(){
  const spec=targets[pinned];
  if(!spec||spec[1]!==view)return;
  const item=$(spec[2]);
  if(!item||item.hidden)return;
  if(ops.dataset.active===pinned)item.classList.add('selectedService');
  item.classList.remove('flash');void item.offsetWidth;item.classList.add('flash');
  if(pinned==='export')$('.exportMenu').open=true;
  if(['home','errors','export'].includes(pinned))window.scrollTo({top:0,behavior:reduce?'instant':'smooth'});
  else item.scrollIntoView({behavior:reduce?'instant':'smooth',block:'center'});
  pinned='';
}
function jump(id,fromChat=true){
  const [name,arg]=id.split(':');
  const dest=targets[name];
  if(!dest||(!local&&dest[1]==='host'))return;
  if(innerWidth<1080 && !dialog.hidden){
    openPanel(false);
    $('.backChat')?.remove();
    panel.append(btn('返回对话',()=>openPanel(true),'backChat','Undo2'));
  }
  if(view!==dest[1])show(dest[1]);
  if(name==='reports'&&arg)document.querySelectorAll('.reportTypes button')[Number(arg)]?.click();
  if(name==='city'&&arg){
    all('.switch button')[arg[0]==='e'?1:arg[0]==='c'?2:0].click();
    previousHour=Number(arg.slice(1));
    hold(true);selectHour(previousHour);
  }
  if(name==='errors')setFilters(arg||'',id.split(':')[2]||'',id.split(':').slice(3).join(':'));
  if(name==='errors'&&arg)previousHour=Number(arg);
  if(name==='heat'){
    all('#heat button').forEach((b,i)=>b.classList.toggle('chosen',arg!==undefined&&i===+arg));
  }
  if(dialog.classList.contains('wide'))widen.click();
  document.querySelectorAll('.selectedService').forEach(x=>x.classList.remove('selectedService'));
  if(['db','web','cpu','memory','disk'].includes(name))ops.dataset.active=name;
  else delete ops.dataset.active;
  pinned=name;
  if(fromChat||name!=='errors')requestAnimationFrame(locate);
  else pinned='';
}
function linksFor(node,links){
  const list=el('div','jumpLinks');
  for(const id of new Set(links)){
    const [name,arg]=id.split(':');
    if(name==='csv'||name==='markdown'){
      const a=el('a','',name==='csv'?'下载 CSV':'下载 Markdown');
      a.href=name==='csv'?'summary.csv':'report.md';a.download='';list.append(a);continue;
    }
    const dest=targets[name];
    if(!dest || (dest[1]==='host'&&!local)||(name==='archive'&&$('#archive').hidden))continue;
    const label=name==='city'&&arg?hourText(+arg.slice(1))+(arg[0]==='e'?' 5xx':arg[0]==='c'?' 4xx':' 请求'):dest[0];
    list.append(btn(label,()=>jump(id),'','ArrowUpRight'));
  }
  if(list.childElementCount)node.append(list);
}

const answers={};
const groups=new Map();
function add(group,id,label,body,links=[],question=label){
  if(!groups.has(group))groups.set(group,[]);
  groups.get(group).push(id);
  answers[id]={label,body,links,question};
}
const hourlyRow=i=>[hourText(i),fmt(hourly[i]),fmt(clients[i]),fmt(faults[i]),rateText(faults[i],hourly[i])];
function hourTable(indices){
  return mdTable(['时段','请求','4xx','5xx','5xx 率'],[...new Set(indices)].map(hourlyRow));
}
const hPeak=high(hourly),fPeak=high(faults),rPeak=high(pctByHour);
const cityAt=(i,mode='r')=>'city:'+mode+i;
const noData='这份日志没有有效请求。';
const peakInfo=(arr,name)=>sum(arr)?name+'高峰在 **'+hourText(high(arr))+'**，共 **'+fmt(Math.max(...arr))+' 次**。':'没有'+name+'记录。';
const codeRows=items.filter(r=>r.cells[0].textContent.startsWith('5')).map(r=>[r.cells[0].textContent,r.cells[1].textContent,rateText(number(r.cells[1]),errorCount)]);
add('分析','lights','当前整点小时的请求构成',()=>{
  const i=target;
  return '**'+hourText(i)+' 的请求构成**\n\n'+mdTable(['响应类别','请求数','占比'],[
    ['5xx',fmt(faults[i]),rateText(faults[i],hourly[i])],['4xx',fmt(clients[i]),rateText(clients[i],hourly[i])],
    ['其他',fmt(hourly[i]-faults[i]-clients[i]),rateText(hourly[i]-faults[i]-clients[i],hourly[i])]
  ]);
},()=>[cityAt(target),'status']);
add('分析','verify','核心指标汇总',()=>mdTable(['指标','当前报告','核对方式'],[
  ['有效请求',fmt(totalCount),'累加 24 个时段'],['独立 IP',fmt(ips),'按客户端地址去重'],['5xx',fmt(errorCount),'累加 500 至 599']
])+'\n\n'+(sum(items.map(r=>number(r.cells[1])))===totalCount&&sum(items.filter(r=>/^5/.test(r.cells[0].textContent)).map(r=>number(r.cells[1])))===errorCount?'小时合计、状态码和 5xx 明细相符。':'汇总不一致，请核对原始日志。')+'',['status','csv']);
add('分析','peak','访问高峰',()=>peakInfo(hourly,'请求')+(totalCount?'\n\n'+hourTable([hPeak,fPeak]):''),[cityAt(hPeak),'trend']);
add('分析','fault','5xx 高峰',()=>peakInfo(faults,'5xx')+(errorCount?'全天共有 **'+fmt(errorCount)+' 次**，占有效请求的 **'+rateText(errorCount,totalCount)+'**。\n\n'+hourTable([fPeak,rPeak])+'\n\n'+(rPeak===fPeak?'该时段的错误率也最高。':'5xx 数量最多和错误率最高出现在不同时段。'):''),
  [cityAt(fPeak,'e'),'heat','errors']);
add('分析','ratio','错误率怎么算？',()=>totalCount?'**本次 5xx 错误率**\n\n$$\\frac{'+errorCount+'}{'+totalCount+'}\\times 100\\% = '+rateText(errorCount,totalCount).replace('%','\\%')+'$$\n\n分子是 5xx 请求数，分母是全部有效请求数。热力图按各小时单独计算。\n\n'+hourTable([rPeak,fPeak]):noData,['heat','trend']);
add('分析','codes','哪些错误最多？',()=>errorCount?mdTable(['状态码','次数','占 5xx'],codeRows.slice().sort((a,b)=>Number(b[1].replaceAll(',',''))-Number(a[1].replaceAll(',',''))).slice(0,10))+'\n\n状态码能定位错误类别，具体原因还需核对相同时间的服务日志。':'没有 5xx 记录。',['status','errors']);
add('分析','correlation','流量与错误相关吗？',()=>{
  const a=hourly.map(n=>n-totalCount/24),b=faults.map(n=>n-errorCount/24);
  const dot=(x,y)=>sum(x.map((n,i)=>n*y[i]));
  const d=Math.sqrt(dot(a,a)*dot(b,b));
  return d?'24 个时段的请求量与 5xx 次数的皮尔逊相关系数为 **'+(dot(a,b)/d).toFixed(3)+'**。\n\n'+hourTable([hPeak,fPeak,rPeak])+'\n\n相关性不能证明因果。这里比较的是错误次数，排查时也要看每小时的错误率。':'至少一列没有变化，无法计算相关系数。';
},['trend','heat']);
add('分析','paths','热门路径',()=>urls.length?mdTable(['路径','请求','占比'],urls.slice(0,5).map(r=>[r.cells[0].textContent.replace(/[^\p{L}\p{N}./_-]/gu,c=>encodeURIComponent(c).replaceAll('|','%7C')),r.cells[1].textContent,r.cells[2].textContent])):'没有可展示的 URL。',['urls','csv']);
const routeLabels={home:'概览',analysis:'趋势',errors:'错误日志',host:'运维',workflow:'编排',reports:'报告',bot:'助手'};
const rail=el('aside','rail');
rail.append($('.product'),dock);
document.body.prepend(rail);
for(const b of dock.children)b.querySelector('span').textContent=routeLabels[b.dataset.id];
$('.heading>div').remove();
const pageTitle=el('h1','sectionName','访问日志');
const omni=btn('搜索或提问',()=>openPanel(true),'omni','Search');omni.append(el('kbd','','Ctrl K'));
$('.heading').prepend(pageTitle,omni);
rail.append(el('span',local?'hostState':'offline',local?'连接中':'离线报告'));

const logPage=page('errors','<section class="card big" id="records"><div class="linehead"><h2>错误请求 <small></small></h2><button class="saveRows">导出筛选结果</button></div><div class="logFilters"><input type="search" autocomplete="off" placeholder="搜索路径、IP 或方法" aria-label="搜索错误日志"><select aria-label="选择小时"></select><select aria-label="选择状态码"></select><button>重置</button></div><div class="eventBars" aria-label="按小时分布"></div><div class="eventScroll"><table><thead><tr><th>时间</th><th>客户端 IP</th><th>方法</th><th>路径</th><th>状态码</th></tr></thead><tbody></tbody></table></div><div class="pager"></div></section>');
const [timeFilter,codeFilter]=all('.logFilters select'),searchBox=$('.logFilters input');
const minuteFilter=el('select');minuteFilter.setAttribute('aria-label','分钟范围');
minuteFilter.add(new Option('整小时',''));timeFilter.after(minuteFilter);minuteFilter.hidden=true;
function selectInterval(m,size){
  minuteFilter.length=1;minuteFilter.hidden=m===null;
  if(m===null)return;
  for(let j=0;j<60;j+=size)minuteFilter.add(new Option(j+'–'+(j+size-1)+' 分',j+','+size));
  minuteFilter.value=m+','+size;
}
minuteFilter.onchange=()=>filterEvents();
timeFilter.add(new Option('全部时段',''));
hourly.forEach((v,i)=>timeFilter.add(new Option(hourText(i),String(i))));
codeFilter.add(new Option('全部 5xx',''));
codeFilter.add(new Option('全部 4xx','4xx'));
for(const row of items){
  const code=row.cells[0].textContent;
  if(/^[45]/.test(code))codeFilter.add(new Option(code,code));
}
const dayFilter=el('select');dayFilter.setAttribute('aria-label','日志日期');
dayFilter.add(new Option('全部日期',''));timeFilter.before(dayFilter);
dayFilter.onchange=()=>filterEvents();
let clientCache;
function clientEvents(){
  if(!clientCache){
    const bytes=Uint8Array.from(atob(encodedClients),c=>c.charCodeAt(0));
    clientCache=new TextDecoder().decode(bytes).split('\n').filter(Boolean).map(line=>line.split('\t'));
  }
  return clientCache;
}
document.addEventListener('DOMContentLoaded',()=>{
  const days=new Set();
  for(const group of [events(),clientEvents()])for(const r of group)days.add(r[0].slice(0,11));
  for(const day of [...days].sort((a,b)=>Date.parse(a.replaceAll('/',' '))-Date.parse(b.replaceAll('/',' '))))dayFilter.add(new Option(day,day));
  dayFilter.hidden=days.size<2;
});
let eventsCache,matching=[],pageNum=0;
const pageSize=15;
function events(){
  if(!eventsCache){
    const bytes=Uint8Array.from(atob(encodedEvents),c=>c.charCodeAt(0));
    eventsCache=Papa.parse(new TextDecoder().decode(bytes),{delimiter:',',skipEmptyLines:true}).data
      .map(r=>[r[1],r[3],r[4],r[5],r[6]]);
  }
  return eventsCache;
}
function paintLogs(){
  const body=$('#records tbody');body.replaceChildren();
  for(const row of matching.slice(pageNum*pageSize,(pageNum+1)*pageSize)){
    const tr=el('tr');
    row.forEach((value,i)=>{
      const td=el('td');
      if([1,2,3,4].includes(i))td.append(btn(value,()=>{if(i===4)codeFilter.value=value;else{exactUrl=i===3?value:null;searchBox.value=value}filterEvents()}));
      else td.textContent=value;
      tr.append(td);
    });
    body.append(tr);
  }
  if(!matching.length){
    const td=el('td','empty','没有匹配的错误请求');td.colSpan=5;
    const row=el('tr');row.append(td);body.append(row);
  }
  const pages=Math.max(1,Math.ceil(matching.length/pageSize));
  const move=n=>{pageNum=n;paintLogs();$('#records').scrollIntoView({block:'start'})};
  const prev=btn('上一页',()=>move(pageNum-1)),next=btn('下一页',()=>move(pageNum+1));
  prev.disabled=!pageNum;next.disabled=pageNum>=pages-1;
  $('.pager').replaceChildren(prev,el('span','',fmt(pageNum+1)+' / '+fmt(pages)),next);
}
let exactUrl=null;
function exactPath(path){
  jump('errors',false);
  exactUrl=path;searchBox.value=path;filterEvents();
}
function filterEvents(){
  pageNum=0;
  searchBox.title=exactUrl===null?'搜索路径、IP 或方法':'精确匹配请求路径，编辑以切换至模糊搜索';
  const query=searchBox.value.trim().toLowerCase(),h=timeFilter.value,c=codeFilter.value;
  const counts=hourly.map(()=>0);
  const [minStart,minSize]=minuteFilter.value.split(',').map(Number);
  const pool=c.startsWith('4')?clientEvents():events();
  matching=pool.filter(row=>{
    if(c&&c!=='4xx'&&row[4]!==c)return false;
    if(dayFilter.value&&row[0].slice(0,11)!==dayFilter.value)return false;
    if(exactUrl!==null ? row[3]!==exactUrl : query&&!row.slice(1,4).some(v=>v.toLowerCase().includes(query)))return false;
    const when=Number(row[0].slice(12,14));counts[when]++;
    const min=Number(row[0].slice(15,17));
    return (!h||when===+h)&&(!minSize||(min>=minStart&&min<minStart+minSize));
  });

  $('#records h2 small').textContent=fmt(matching.length)+' / '+fmt(pool.length);
  $('.saveRows').disabled=!matching.length;
  $('.eventBars').hidden=!counts.some(Boolean);
  $('.pager').hidden=!matching.length;
  const max=Math.max(...counts,1);
  $('.eventBars').replaceChildren(...counts.map((n,i)=>{
    const label=hourText(i)+' · '+fmt(n)+' 次';
    const b=btn('',()=>{selectInterval(null);timeFilter.value=h===String(i)?'':String(i);filterEvents()});
    b.title=label;b.setAttribute('aria-label',label);b.setAttribute('aria-pressed',String(h===String(i)));
    const bar=el('i');bar.style.height=(n/max*76)+'px';
    b.append(bar,el('span','',i%3===0?hourText(i).slice(0,2):' '));
    return b;
  }));
  paintLogs();
}
function setFilters(h='',code='',text=''){
  selectInterval(null);dayFilter.value='';exactUrl=null;searchBox.value=text;
  if(/^[45]\d{2}$/.test(code)&&![...codeFilter.options].some(o=>o.value===code))codeFilter.add(new Option(code,code));
  timeFilter.value=h;codeFilter.value=code;filterEvents();
}
function syncPage(name){
  pageTitle.textContent=({home:'访问日志',analysis:'趋势分析',errors:'错误日志',host:'系统运维',reports:'报告中心'})[name];
  if(name==='errors'&&!$('#records tbody').childElementCount)filterEvents();
}
searchBox.oninput=()=>{exactUrl=null;filterEvents()};
timeFilter.onchange=()=>{selectInterval(null);filterEvents()};codeFilter.onchange=filterEvents;
$('.logFilters button').onclick=()=>setFilters();
$('.saveRows').onclick=()=>{
  const csv=Papa.unparse({fields:['time','ip','method','url','status'],data:matching},{escapeFormulae:true});
  const href=URL.createObjectURL(new Blob(['\uFEFF',csv],{type:'text/csv;charset=utf-8'}));
  const a=el('a');a.download=codeFilter.value.startsWith('4')?'logops-4xx.csv':'logops-5xx.csv';a.href=href;a.click();setTimeout(()=>URL.revokeObjectURL(href),5000);
};
const oldErrors=$('.errors');
views.home.splice(views.home.indexOf(oldErrors),1);oldErrors.remove();
const drill=btn('',()=>{
  jump('errors:'+target+(series===clients?':4xx':''),false);
  if(minute!==null){selectInterval(minute,granularity);filterEvents()}
},'hourDrill');
legend.append(drill);selectHour(target,minute);
function drillRow(row,fn){
  row.tabIndex=0;row.classList.add('clickRow');row.title='筛选相关错误日志';
  row.onclick=fn;row.addEventListener('keydown',e=>{if(e.key==='Enter')fn()});
}
for(const r of urls)drillRow(r,()=>exactPath(r.cells[0].textContent));
for(const r of items)if(/^[45]/.test(r.cells[0].textContent))drillRow(r,()=>jump('errors::'+r.cells[0].textContent,false));
const more=btn('全部 5xx ↗',()=>jump('errors',false),'seeAll');
$('#status-title').parentElement.append(more);
const grouping=el('div','routeTabs');
const askList=el('div','askList');
tips.append(grouping,askList);
const tools=el('div','chatTools');
const reset=btn('新对话',()=>{if(!field.disabled){stream.replaceChildren();previousHour=null;dialog.classList.remove('hasMessages');setGroup('分析');groupOrigin()}},'resetChat');
const widen=btn('展开',()=>{widen.textContent=dialog.classList.toggle('wide')?'收起':'展开'},'wideChat');
function planFromChat(query){
  if(/sk-[A-Za-z0-9_-]{10,}/.test(query)){
    field.value='';
    openKeys();
    return;
  }
  openPanel(false);
  window.openStation('自动化运维',query);
}
if(classroom){
  const plan=btn('转到任务编排',()=>planFromChat(field.value.trim()),'toWorkflow','Layers');
  plan.title='带着问题进入编排页，可自动执行或预览计划';
  tools.append(plan);
}
tools.append(reset,widen);dialog.insertBefore(tools,stream);
const methods=[
 ['查看趋势','trend'],['错误日志','errors'],['热门路径','urls'],['状态码分布','status'],['错误率热力图','heat'],['双语报告','reports'],['下载报表','export'],
 ...(local?[['主机负载','host'],['数据库状态','db'],['访问日志','logs'],['历史快照','archive']]:[])
];
for(const [label,id] of methods)add('定位','go'+id,label,'',[id]);
if(local){
  const operations=classroom?['检查服务','重新生成报告','全库备份','备份并恢复演练']:['检查服务','重新生成报告','备份并恢复演练','镜像对比','七天归档','恢复服务'];
  for(const text of operations)add('操作','op'+text,text,'');
}
function setGroup(name){
  for(const b of grouping.children)b.setAttribute('aria-pressed',String(b.textContent===name));
  askList.replaceChildren();
  for(const id of groups.get(name)){
    const a=answers[id];
    const button=btn(a.label,()=>preset(id),'',name==='分析'?'ChartNoAxesCombined':name==='定位'?'ArrowUpRight':'Terminal');
    askList.append(button);
  }
}
for(const name of groups.keys())grouping.append(btn(name,()=>setGroup(name)));
setGroup('分析');
const mark=el('span','origin','本地计算');grouping.append(mark);
function groupOrigin(){mark.textContent=grouping.querySelector('[aria-pressed=true]').textContent==='操作'?(classroom?'进入编排':'执行任务'):'本机处理'}
grouping.addEventListener('click',groupOrigin);
function preset(id){
  const a=answers[id];if(field.disabled)return;
  if(id.startsWith('op'))return ask(a.question,true);
  if(id.startsWith('go'))return ask('打开'+a.label,false,a.links[0]);
  say(a.question,true);
  const drillTo={lights:cityAt(target),peak:cityAt(hPeak),fault:cityAt(fPeak,'e'),ratio:'heat:'+rPeak,codes:'status',correlation:'trend',paths:'urls',verify:'home'};
  if(innerWidth>=1080&&drillTo[id])jump(drillTo[id]);
  const dest=typeof a.links==='function'?a.links():a.links;
  const out=say('');finish(out,typeof a.body==='function'?a.body():a.body,dest);
}
function finish(reply,content,links=[],source='本机'){
  renderText(reply,content);
  linksFor(reply,links);
  const foot=el('div','answerFoot',source);
  const copy=btn('复制',()=>clipboard(content,copy));foot.append(copy);reply.append(foot);
  dialog.classList.add('hasMessages');
  stream.scrollTop=stream.scrollHeight;
}

function analyzeQuery(q){
  const text=q.toLowerCase().replace(/([零一二两三四五六七八九十]{1,3})(?=点|时)/g,word=>{
    const digit=c=>'零一二三四五六七八九'.indexOf(c==='两'?'二':c);
    const [t,u]=word.split('十');
    return String(u===undefined?digit(t):(t?digit(t):1)*10+(u?digit(u):0));
  });
  const m=text.match(/(?:^|[^\d])(\d{1,2})(?:点|时|[:：]\d\d|h\b)/);
  const code=text.match(/(?:^|\D)([45]\d{2})(?!\d)/)?.[1]||'';
  const err=/5xx|5ｘｘ|错误|异常|故障|失败|报错|error/i.test(text)||code.startsWith('5');
  const client=/4xx|客户端错误/.test(text)||code.startsWith('4');
  const peakQuery=/高峰|最高|峰值|最多/.test(q);
  const contextual=/这个时段|这时|当时|那时|那一小时|该时段|同一时段|这个时间|那个时段/.test(q)||(/^(那|再|只看|其中)/.test(q)&&(err||code||/明细/.test(q)));
  const h=m?Number(m[1])+(/下午|晚上/.test(text)&&+m[1]<12?12:0):contextual?(previousHour??target):peakQuery?high(/错误率|失败率/.test(q)?pctByHour:client?clients:err?faults:hourly):null;
  if(h!==null && h>23)return {answer:'小时应在 0 到 23 之间。',links:[]};
  const path=q.match(/\/[\w.%~?&=+\/-]+/)?.[0]||q.match(/\b(?:\d{1,3}\.){3}\d{1,3}\b/)?.[0]||'';
  const logs='errors:'+(h??'')+':'+(code||(client?'4xx':''))+':'+path;
  let route='';
  if(/数据库|postgres|db\b/.test(text))route='db';
  else if(/nginx|web *服务|web *状态|网页状态/.test(text))route='web';
  else if(/cpu|处理器/.test(text))route='cpu';
  else if(/磁盘|硬盘|空间/.test(text))route='disk';
  else if(/内存|ram\b/.test(text))route='memory';
  else if(/访问日志|实时日志|滚动日志/.test(text))route='logs';
  else if(/容器|健康|服务状态/.test(text))route='services';
  else if(/主机|负载|运维|资源占用/.test(text))route='host';
  else if(/历史|近七天|快照/.test(text))route='archive';
  else if(/公文|核验报告|双语|中英|latex|报告中心|流量报告|异常报告|质量报告|分析报告|pdf|ai\s*分析/i.test(text))route='reports:'+(/质量|核验/.test(text)?2:/5xx|异常|错误/.test(text)?1:0);
  else if(/下载|导出|报表文件/.test(text))route='export';
  else if(/热力|错误率|失败率/.test(text))route=h===null?'heat':'heat:'+h;
  else if(/相关性|对比|趋势|曲线/.test(text))route='trend';
  else if(path||code||/错误日志|异常日志|明细|记录|筛选/.test(text))route=logs;
  else if(/状态码|响应码/.test(text)||code.startsWith('4'))route='status';
  else if(/热门|路径|url|页面排行/.test(text))route='urls';
  else if(h!==null||err||client||/楼|流量|城市|访问量/.test(text))route=cityAt(h??high(client?clients:err?faults:hourly),client?'c':err?'e':'r');
  else if(/总览|概览|首页|独立 *ip/.test(text))route='home';
  else if(/备份|恢复|重启|轮转|归档|巡检|部署/.test(text))route='tasks';
  const links=[route,...(h==null?[]:[cityAt(h,client?'c':'e'),logs])].filter(Boolean);
  if(h!==null)previousHour=h;
  return {route,h,links:[...new Set(links)],client,err,code};
}
function destination(route){
  const [name,arg]=route.split(':');
  if(name==='city'&&arg)return hourText(+arg.slice(1))+(arg[0]==='e'?' 的 5xx':arg[0]==='c'?' 的 4xx':' 的请求量');
  return targets[name]?.[0]||'';
}
async function localReply(info){
  const {route,h,client}=info,name=route?.split(':')[0];
  if(name==='reports')return '已打开报告中心，可以选择流量、5xx 异常或数据质量报告。';
  if(info.answer)return info.answer;
  if(targets[name]?.[1]==='host'){
    if(!local)return '静态报告没有连接主机。请打开本机运维台查看实时指标。';
    const s=await get('metrics');
    if(name==='db'||name==='web')return '**'+destination(route)+'** 当前为 '+s.services[name]+'。';
    if(name==='logs')return '当前可查看最近 **'+s.logs.length+'** 条 Web 访问记录。';
    if(name==='tasks')return '已定位到运维操作。尚未执行任务。';
    return mdTable(['资源','使用率'],signals.map((k,i)=>[['CPU','内存','磁盘'][i],s[k]==null?'采样中':s[k]+'%']))+'\n\nWeb · '+s.services.web+'　PostgreSQL · '+s.services.db;
  }
  if(name==='archive')return $('#archive').hidden?'还没有可用的历史快照。':'已定位到按日期归档的访问统计。';
  if(name==='errors')return '匹配 **'+fmt(matching.length)+'** 条 '+(client?'4xx':'5xx')+' 记录。'+(h!==null?'\n\n'+hourTable([h]):'');
  if(h!==null)return hourTable([h]);
  if(name==='status'&&info.code){
    const row=items.find(r=>r.cells[0].textContent===info.code);
    return 'HTTP '+info.code+' 共 **'+(row?row.cells[1].textContent:'0')+'** 次。';
  }
  const a=answers[({heat:'ratio',status:'codes',urls:'paths',home:'verify',trend:'correlation'})[name]];
  if(a)return a.body();
  if(name==='export')return '可以下载完整 CSV 或 Markdown 报告。';
  return '可以输入「看 12 点的 5xx」「找 503 明细」或「对比流量和错误」。';
}
async function ask(q,task=false,explicit=''){
  if(!q||field.disabled)return;
  if(/sk-[A-Za-z0-9_-]{10,}/.test(q)){field.value='';openKeys();return}
  if(classroom&&task)return planFromChat(q);
  if(classroom&&/操作审计|配置阈值|用户权限|自动恢复|故障自愈/.test(q)){
    say(q,true);field.value='';
    finish(say(''),'课堂演示支持查看告警和故障回放。进入编排页后，AI 能逐步查询日志、告警和服务状态，也能按授权备份和验证。');
    return;
  }
  if(/事件中心|告警中心|故障回放|时间线回放|操作审计|配置阈值|历史对比|导入日志|上传日志|用户权限|实时日志流|自动化运维|自动恢复|故障自愈|任务编排|工作流编辑|数据库浏览|数据库管理|查看数据表/.test(q)){
    field.value='';openPanel(false);window.openStation(q);return;
  }
  const info=analyzeQuery(q);
  const search=/去看|看一下|打开|跳转|定位|在哪|带我|看看|查看|给我看|显示|找|切到|筛选|搜|转到|进入|前往/.test(q);
  const action=!classroom&&(task||(!search&&!/如何|怎么|为什么|什么是|不要|别|取消|[?？]/.test(q)&&/检查服务|执行巡检|巡检一下|运行巡检|备份|恢复演练|重新生成|生成(?:运维|日志|统计)?报告|更新报告|刷新报|镜像对比|轮转|归档|重启|执行部署|恢复服务|修复服务|同步入库|执行.*Worker/.test(q)));
  const route=explicit||info.route||'';
  const routeName=route.split(':')[0];
  const direct=(!action&&routeName==='reports')||!!explicit||(!action&&routeName==='city'&&info.h!==null&&!/分析|解释|原因/.test(q))||(!action&&search&&route&&!/分析|解释|原因|为什么/.test(q))||!!info.answer||(!action&&routeName==='errors'&&!/分析|解释|原因/.test(q));
  say(q,true);field.value='';field.disabled=true;
  const reply=say('正在查看…');reply.classList.add('pending');dialog.classList.add('hasMessages');
  let timer;
  try{
    if(route&&!action)jump(route);
    if(direct||!local||(!connected&&!action)){
      const content=await localReply({...info,route});
      const ids=routeName==='export'?['csv','markdown']:info.links;
      finish(reply,content,ids);
      return;
    }
    const known=['reports','city','trend','heat','errors','status','urls','host','cpu','memory','disk','services','db','web','logs','archive','tasks','home'];
    const suffix='\n请只读回答，末行用 [goto:目标] 指向最相关页面，目标限 '+known.join(',')+' 或 none。不要执行任务。';
    const note=info.h!==null&&info.h!==undefined?'当前所指时段 '+hourText(info.h)+'。':'';
    const query=action?q:(q+note+suffix).length<=360?q+note+suffix:q.slice(0,350)+'（只读，不要执行）';
    if(action)timer=setInterval(()=>progress(reply),1100);
    const r=await dashboardRequest('task',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({q:query})});
    if(!r.ok)throw Error();
    const answer=await r.json();
    clearInterval(timer);
    showSteps(reply,answer.steps);
    const raw=String(answer.message||'未收到回复。');
    const match=raw.match(/\[goto:\s*([a-z]+)\]\s*$/i);
    const suggested=match?.[1].toLowerCase();
    const best=known.includes(suggested)?suggested:'';
    if(!route&&best&&!action)jump(best);
    if(action&&info.route)jump(info.route);
    const links=action?['services','tasks',...(answer.refresh?['csv']:[])]:[...info.links,...(best?[best]:[])];
    finish(reply,match?raw.slice(0,match.index).trim()||'已定位。':raw,links,answer.source||(connected?'DeepSeek':'本机'));
    if(answer.refresh){
      const link=el('a','reload','刷新看板 ↗');link.href='./';reply.append(link);
    }
    updateHost();
  }catch{finish(reply,'暂时无法获取结果，请检查运维台连接。',[])}
  finally{
    clearInterval(timer);field.disabled=false;
    if(classroom&&!explicit){
      reply.querySelector('.answerFoot')?.append(btn('用这条提问编排任务',()=>planFromChat(q),'planQuestion'));
    }
    if(!dialog.hidden&&!matchMedia('(pointer:coarse)').matches)field.focus({preventScroll:true});
    stream.scrollTop=stream.scrollHeight;
  }
}
promptForm.onsubmit=e=>{e.preventDefault();ask(field.value.trim())};
field.placeholder=classroom?'输入问题，或点「转到任务编排」':'问数据，或说“带我看 503”';
