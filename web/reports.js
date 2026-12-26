// The browser, standalone HTML and XeLaTeX use one immutable set of observations.
(()=>{
const section=page('reports','<div id="reportCenter"></div>'),center=section.firstChild;
const kinds=['traffic','errors','quality'];
const titles=[['访问流量报告','Traffic analysis'],['5xx 异常分析','HTTP 5xx analysis'],['日志数据质量','Log data quality']];
const refs=[
 ['Google SRE · Monitoring Distributed Systems','https://sre.google/sre-book/monitoring-distributed-systems/'],
 ['RFC 9110 § 15.6 · Server Error 5xx','https://www.rfc-editor.org/rfc/rfc9110.html#section-15.6'],
 ['The Government Data Quality Framework','https://www.gov.uk/government/publications/the-government-data-quality-framework/the-government-data-quality-framework']
];
const valid=Number(main.dataset.valid),invalid=Number(main.dataset.invalid);
const codes=items.map(r=>[r.cells[0].textContent.trim(),number(r.cells[1])]);
const byStatus=prefix=>sum(codes.filter(([code])=>code.startsWith(prefix)).map(r=>r[1]));
const n4=sum(clients),pk=high(hourly),ep=high(faults),rp=high(pctByHour);
const ranked=values=>values.map((v,i)=>i).filter(i=>hourly[i]).sort((a,b)=>values[b]-values[a]||a-b);
const pct=(n,d)=>d?(n*100/d).toFixed(3)+'%':'—';
const initial=new Date(Date.now()+8*3600e3).toISOString().slice(0,10),results=new Map();
let kind=0,language='both',pending=null;
function checks(){
  return [
    ['解析拒绝行数','Rejected lines',invalid,0],
    ['小时请求合计','Hourly requests',totalCount,valid],
    ['状态码合计','Status counts',byStatus(''),valid],
    ['小时 4xx 合计','Hourly 4xx',n4,byStatus('4')],
    ['小时 5xx 合计','Hourly 5xx',errorCount,byStatus('5')],
    ['5xx 明细行数','5xx detail rows',events().length,byStatus('5')]
  ];
}
function documentData(k,en){
  const t=(zh,eng)=>en?eng:zh;
  const result=results.get(k);

  let summary,head,rows,method,next,caption;
  const hourNote=t('按日志原始小时跨日合并，未统一时区。','Hours pool all dates as logged, without time-zone conversion.');
  const na=t('没有有效请求，无法计算比率或峰值。','No valid requests. Rates and peak hours are undefined.');
  if(k===0){
    summary=valid?t('共 '+fmt(valid)+' 次有效请求，来自 '+fmt(ips)+' 个不同 IP。'+hourText(pk)+' 请求最多，共 '+fmt(hourly[pk])+' 次，占全部请求的 '+pct(hourly[pk],valid)+'。',
      fmt(valid)+' valid requests came from '+fmt(ips)+' distinct IP addresses. The busiest hour was '+hourText(pk)+' with '+fmt(hourly[pk])+' requests ('+pct(hourly[pk],valid)+' of total traffic).'):na;
    caption=t('请求量最高的时段','Busiest hours');
    head=en?['Hour','Requests','4xx','5xx','5xx rate']:['小时','请求量','4xx','5xx','5xx 占比'];
    rows=ranked(hourly).slice(0,5).map(i=>[hourText(i),fmt(hourly[i]),fmt(clients[i]),fmt(faults[i]),pct(faults[i],hourly[i])]);
    rows.push([t('全部时段','All hours'),fmt(valid),fmt(n4),fmt(errorCount),pct(errorCount,valid)]);
    method=hourNote+t('表内 5xx 占比按行计算。IP 数不等于访客数，日志不含时延。',' Each rate uses requests in that row. IPs do not identify users. Latency is unavailable.');
    next=valid?t('建议逐日核查高峰时段的请求量，并比对同期上游服务响应时间和主机资源使用情况。','Split peak hours by date and compare upstream latency and resource use for the same intervals.'):t('核对日志路径和解析格式。','Check the log path and parser format.');
  }else if(k===1){
    summary=!valid?na:!errorCount?t('本批有效请求中未发现 5xx。','No 5xx responses were observed in this sample.'):
      t(fmt(valid)+' 次请求中有 '+fmt(errorCount)+' 次 5xx（'+pct(errorCount,valid)+'）。'+hourText(ep)+' 错误最多（'+fmt(faults[ep])+' 次），'+hourText(rp)+' 错误率最高（'+pct(faults[rp],hourly[rp])+'）。',
      fmt(errorCount)+' of '+fmt(valid)+' requests returned 5xx ('+pct(errorCount,valid)+'). The highest count was at '+hourText(ep)+' ('+fmt(faults[ep])+'). The highest rate was at '+hourText(rp)+' ('+pct(faults[rp],hourly[rp])+').');
    caption=t('服务端错误分布','Server error distribution');
    head=en?['Status','Count','Share of 5xx','Share of all']:['状态码','请求量','占 5xx','占全部请求'];
    const failures=codes.filter(([c])=>/^5/.test(c)).sort((a,b)=>b[1]-a[1]);
    const top=failures.slice(0,4);
    if(failures.length>4)top.push([t('其他','Other'),sum(failures.slice(4).map(r=>r[1]))]);
    rows=[...top,['5xx',errorCount]].map(([c,n])=>[c,fmt(n),pct(n,errorCount),pct(n,valid)]);
    method=hourNote+t('5xx 占比以请求数为分母，无法据此推断停机时长或根因。',' The 5xx rate is request-based. It does not establish downtime or root cause.');
    next=errorCount?t('建议按日期和状态码整理'+ep+'时至'+(ep+1)+'时的错误记录，逐条核对上游服务日志。','Review errors at '+hourText(ep)+', group by date and status, then correlate them with upstream logs.'):t('核对采集范围和监控覆盖时段。','Check collection scope and monitoring coverage.');
  }else{
    const tests=checks(),passed=tests.filter(r=>r[2]===r[3]).length;
    summary=t('解析器接收 '+fmt(valid)+' 行，跳过 '+fmt(invalid)+' 行。接收率为 '+pct(valid,valid+invalid)+'。共 '+tests.length+' 项核验，'+passed+' 项通过。',
      'The parser accepted '+fmt(valid)+' lines and rejected '+fmt(invalid)+'. Acceptance rate: '+pct(valid,valid+invalid)+'. '+passed+' of '+tests.length+' checks passed.');
    caption=t('有效性与一致性核验','Validity and consistency checks');
    head=en?['Check','Observed','Expected','Result']:['检查项','实际值','预期值','结果'];
    rows=tests.map(([z,e,a,b])=>[t(z,e),fmt(a),fmt(b),a===b?t('通过','Pass'):t('复核','Review')]);
    method=t('首项以零拒绝为目标。第 2、3 项与有效行数对账，后 3 项与状态码分组对账。内部一致不能证明采集完整。','The first check targets zero rejects. Checks 2–3 use accepted rows, and 4–6 use status totals. Internal consistency cannot prove collection completeness.');
    next=passed===tests.length?t('建议抽查原始记录，并对照日志轮转清单逐一核实采集文件是否齐全。','Spot-check source records and reconcile input files with the rotation inventory.'):t('先复核未通过的检查项，再从原始日志重新生成统计。','Review failed checks and rebuild the aggregates from the source logs.');
  }
  const values=k===0?hourly:faults;
  const peak=Math.max(...values);
  const figure=k===2||!peak?null:{
    label:(k===0?t('分时请求量','Requests by hour'):t('分时 5xx 数量','5xx responses by hour'))+
      '  /  '+t('峰值 ','Peak ')+fmt(peak),
    values,peak
  };
  return {title:t(...titles[k]),figure,head,rows,lang:en?'en':'zh-CN',sections:[
    [t('摘要','Summary'),summary],[caption,null],[t('统计口径与局限','Method and limitations'),method],
    [t('后续工作建议','Recommended follow-up'),result?result[en?'en':'zh']:next]
  ]};
}
function pagesForReport(){
  return (language==='both'?[false,true]:[language==='en']).map(en=>formal(documentData(kind,en),kind));
}
// Never let a response supply markup, TeX commands, or link destinations.
const texChars={'\\':'\\textbackslash{}','{':'\\{','}':'\\}','%':'\\%','&':'\\&','#':'\\#',
  '$':'\\$','_':'\\_','^':'\\textasciicircum{}','~':'\\textasciitilde{}'};
const tex=s=>s.replace(/[\\{}%&#$_^~]/g,c=>texChars[c]);
const subjects=[
  ['关于服务器访问情况的报告','Report on Server Traffic'],
  ['关于服务器响应异常情况的报告','Report on Server Error Responses'],
  ['关于访问日志数据核验情况的报告','Report on Access Log Verification']
];
const enclosures=[
  ['服务器分时访问量统计表','Hourly traffic statistics'],
  ['服务器错误响应统计表','Server error statistics'],
  ['访问日志核验结果表','Access log verification results']
];
const dateInput=el('input');dateInput.type='date';dateInput.value=initial;
const addressee=el('input'),sender=el('input');
addressee.value='项目负责人';sender.value='日志分析项目组';
addressee.maxLength=18;sender.maxLength=16;
function formal(d,k){
  const en=d.lang==='en',t=(a,b)=>en?b:a;
  const [year,month,day]=(dateInput.value||initial).split('-').map(Number);
  const date=en?new Date(Date.UTC(year,month-1,day)).toLocaleDateString('en-GB',{timeZone:'UTC',dateStyle:'long'}):year+'年'+month+'月'+day+'日';
  const to=addressee.value.trim().replace(/[：:]+$/,'')||'项目负责人',by=sender.value.trim()||'日志分析项目组';
  const lead=t(['现将服务器访问情况报告如下。','经核查服务器访问日志，现将异常响应情况报告如下。','现将服务器访问日志核验情况报告如下。'][k],'This report covers the current batch of server access logs.');
  let summary=d.sections[0][1];
  if(!en&&valid&&k===0)summary='本批日志记录有效访问请求'+valid+'次，涉及'+ips+'个不同的源IP地址。'+pk+'时至'+(pk+1)+'时访问量最大，共计'+hourly[pk]+'次，占总量的'+pct(hourly[pk],valid)+'。';
  if(!en&&valid&&errorCount&&k===1)summary='本批日志共记录有效请求'+valid+'次，其中服务器错误响应（5xx）'+errorCount+'次，占'+pct(errorCount,valid)+'。'+ep+'时至'+(ep+1)+'时错误响应最多，共'+faults[ep]+'次。'+rp+'时至'+(rp+1)+'时错误响应占比最高，为'+pct(faults[rp],hourly[rp])+'。';
  if(!en&&k===2)summary='本次核验日志'+(valid+invalid)+'行，其中有效记录'+valid+'行，未通过解析的记录'+invalid+'行。'+checks().length+'项检查中有'+checks().filter(r=>r[2]===r[3]).length+'项通过。';
  const detail=[
    t('客户端错误响应'+n4+'次，服务器错误响应'+errorCount+'次。','There were '+fmt(n4)+' client errors and '+fmt(errorCount)+' server errors.'),
    t('现有记录不足以判定故障原因及持续时间。','Counts pool the same hour across dates. The logs do not establish the cause or duration of a service interruption.'),
    t('本次核对了解析结果、分时统计、状态码分类统计及错误明细，未核验源文件是否齐全。','The checks compare parser results, hourly counts, status totals and error records. They do not verify whether every source file was collected.')
  ][k];
  return {...d,date,lead,summary,detail,
    title:t(...subjects[k]),attachment:t(...enclosures[k]),
    to:en?(to==='项目负责人'?'To the Project Lead':('To: '+to)):to+'：',
    by:en&&by==='日志分析项目组'?'Log Analysis Project Team':by,
    h1:t(['一、访问情况','一、异常响应情况','一、核验结果'][k],['1. Traffic','1. Error responses','1. Verification results'][k]),
    h2:t('二、后续工作建议','2. Recommended follow-up'),
    next:d.sections[3][1],note:t('数据来源为本批访问日志汇总表。','Source: Access log summary for this batch.'),
    caption:t('附件','Enclosure')};
}
function toTeX(d){
  const en=d.lang==='en';
  const lines=['\\begin{gongwenbody}','\\gongwentitle{'+tex(d.title)+'}','\\gwline',
    '\\mainreceiver{'+tex(d.to)+'}',tex(d.lead)+'\\par',
    '\\gwhead{'+tex(d.h1)+'}',tex(d.summary+d.detail.replace(/^/,en?' ':''))+'\\par',
    '\\gwhead{'+tex(d.h2)+'}',tex(d.next)+'\\par',
    en?'\\gwline Enclosure: '+tex(d.attachment)+'\\par':'\\attachmentHZ{'+tex(d.attachment)+'}',
    '\\gwsign{'+tex(d.by)+'}{'+tex(d.date)+'}',
    '\\clearpage','\\noindent{\\heiti '+tex(d.caption)+'}\\par','\\gwline',
    '\\gongwentitle{'+tex(d.attachment)+'}','\\gwline','{\\zihao{4}\\setlength{\\baselineskip}{22pt}',
    '\\noindent\\begin{tabularx}{\\linewidth}{@{}X'+'r'.repeat(d.head.length-1)+'@{}}'];
  const row=r=>r.map(tex).join(' & ')+' \\\\';
  lines.push('\\toprule',row(d.head),'\\midrule',...d.rows.map(row),'\\bottomrule','\\end{tabularx}\\par}');
  if(d.figure){
    const {label,values,peak}=d.figure;
    lines.push('\\gwline{\\zihao{4}\\noindent '+tex(label)+'\\par\\noindent',
      values.map(n=>'\\makebox[0.0415\\linewidth]{\\rule{0.031\\linewidth}{'+(n/peak*24).toFixed(2)+'mm}}').join('%\n')+'\\par\\noindent',
      values.map((_,i)=>'\\makebox[0.0415\\linewidth]{\\small '+(i%3===0?String(i).padStart(2,'0'):'')+'}').join('%\n')+'\\par}');
  }
  lines.push('\\gwline\\noindent '+tex(d.note)+'\\par',tex(d.sections[2][1])+'\\par','\\end{gongwenbody}');
  return lines.join('\n');
}
function latex(){
  return reportTemplate.replace('LOGOPSBODY',()=>pagesForReport().map(toTeX).join('\n\\clearpage\n'));
}
function paper(d,index){
  const article=el('article'),annex=el('article','annex');
  article.lang=annex.lang=d.lang;
  article.append(el('h1','',d.title),el('div','receiver',d.to),el('p','',d.lead),
    el('h2','',d.h1),el('p','',d.summary+(d.lang==='en'?' ':'')+d.detail),el('h2','',d.h2),el('p','',d.next),
    el('p','enclosure',d.caption+(d.lang==='en'?': ':'：')+d.attachment));
  const sign=el('div','sign');sign.append(el('div','',d.by),el('div','',d.date));
  article.append(sign,el('footer','','— '+(2*index+1)+' —'));
  annex.append(el('div','mark',d.caption),el('h1','',d.attachment));
  const table=el('table'),tr=table.createTHead().insertRow();
  for(const label of d.head)tr.append(el('th','',label));
  const tbody=table.createTBody();
  for(const r of d.rows){
    const row=tbody.insertRow();for(const cell of r)row.insertCell().textContent=cell;
  }
  annex.append(table);
  if(d.figure){
    const {label,values,peak}=d.figure,fig=el('figure'),bars=el('div');
    fig.append(el('figcaption','',label),bars);
    values.forEach((n,h)=>{
      const bar=el('span','',h%3===0?hourText(h).slice(0,2):'');
      bar.title=hourText(h)+' · '+fmt(n);
      bar.style.setProperty('--bar',100*n/peak+'%');bars.append(bar);
    });
    annex.append(fig);
  }
  annex.append(el('div','note',d.note),el('p','',d.sections[2][1]),el('footer','','— '+(2*index+2)+' —'));
  return article.outerHTML+annex.outerHTML;
}

function standalone(){
  return '<!doctype html><html lang="'+(language==='en'?'en':'zh-CN')+'"><head><meta charset="utf-8">'+
    '<meta name="viewport" content="width=device-width,initial-scale=1"><meta name="referrer" content="no-referrer">'+
    '<title>Logops · '+titles[kind][language==='en'?1:0]+'</title><style>'+paperStyle+'</style></head><body>'+
    pagesForReport().map(paper).join('')+'</body></html>';
}
function save(ext,source){
  const a=el('a');
  a.download='logops-'+kinds[kind]+'-'+language+'.'+ext;
  a.href=URL.createObjectURL(new Blob([source],{type:(ext==='tex'?'application/x-tex':'text/html')+';charset=utf-8'}));
  a.click();setTimeout(()=>URL.revokeObjectURL(a.href),5000);
}
const bar=el('div','reportBar'),tabs=el('div','reportTypes'),actions=el('div','reportActions');
const lang=el('select');lang.setAttribute('aria-label','报告语言');
for(const [id,name] of [['both','中文及英译'],['zh','中文'],['en','English']])lang.add(new Option(name,id));
lang.onchange=()=>{language=lang.value;render()};
titles.forEach(([name],i)=>tabs.append(btn(name,()=>{kind=i;render()})));
const note=el('p','reportNotice');note.setAttribute('role','status');
const ai=btn('AI 分析',analyze,'reportAI','Sparkles');
ai.title='DeepSeek 只读分析 · 发送日志汇总、近七天汇总、主机用量和容器健康状态，不发送原始日志、IP 或路径';
const frame=el('iframe','paperFrame');frame.title='报告预览';
frame.setAttribute('sandbox','allow-same-origin allow-modals allow-popups allow-popups-to-escape-sandbox');
frame.referrerPolicy='no-referrer';
const print=btn('打印 / 存为 PDF',()=>frame.contentWindow.print());
actions.append(lang,ai,btn('LaTeX',()=>save('tex',latex()),'','ArrowDownToLine'),btn('HTML',()=>save('html',standalone()),'','ArrowDownToLine'),print);
const source=el('details','reportSources');
source.append(el('summary','','模板与统计依据'));
source.append(el('p','','中文稿参照 GB/T 9704—2012，英文为译文。正式排版以 XeLaTeX 为准。标题缺少小标宋时使用替代字体。'));
for(const [label,url] of [
  ['GB/T 9704—2012 党政机关公文格式','https://openstd.samr.gov.cn/bzgk/std/newGbInfo?hcno=F3CC9BEF482524C895FDA7A08BB4A70E'],
  ['gbt9704 0.1.4 · LPPL 1.3c · 项目改编版','https://ctan.org/pkg/gbt9704'],
  ['上游源码','https://github.com/songwupei/gbt9704-latex'],...refs]){
  const link=el('a','',label+' ↗');link.href=url;link.rel='noopener noreferrer';link.target='_blank';source.append(link);
}
const fields=el('details','reportFields'),line=el('div');
fields.append(el('summary','','主送、署名与成文日期'),line);
for(const [name,input] of [['主送',addressee],['署名',sender],['成文日期',dateInput]]){
  const label=el('label','',name);label.append(input);line.append(label);input.onchange=render;
}
bar.append(tabs,actions);center.append(bar,fields,note,frame,source);
let observer;
frame.onload=()=>{
  const body=frame.contentDocument.body;
  observer?.disconnect();
  observer=new ResizeObserver(()=>{frame.style.height=Math.ceil(body.getBoundingClientRect().height)+2+'px'});
  observer.observe(body);print.disabled=false;
};
const notices=new Map();
function render(){
  [...tabs.children].forEach((b,i)=>b.setAttribute('aria-pressed',String(i===kind)));
  note.textContent=notices.get(kind)||'';
  print.disabled=true;frame.srcdoc=standalone();
}
async function analyze(){
  if(!local||!connected){openKeys();return}
  if(pending!==null)return;
  const k=kind;
  pending=k;ai.disabled=true;ai.textContent='分析中…';
  notices.set(k,'DeepSeek 正在分析'+titles[k][0]+'…');note.textContent=notices.get(k);
  const data=documentData(k,false);
  const extra=k===2?'待复核项：'+data.rows.filter(r=>r[3]==='复核').map(r=>r[0]).join('、'):'';
  const q='只读，不要执行任务。根据本批日志的'+data.title+'撰写有针对性的核查建议。'+data.sections[0][1]+extra+
    ' 只依据本批汇总，不引用主机或历史。不假设根因，不编造事实。只输出一个JSON对象，zh为中文建议，en为同义英文翻译。公文语气，直接写具体核查办法，不加标题或称呼。中文限50字，英文限160字符。纯文本，无Markdown或链接。';
  const ctrl=new AbortController(),timer=setTimeout(()=>ctrl.abort(),65000);
  try{
    const r=await dashboardRequest('task',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({q}),signal:ctrl.signal});
    if(!r.ok)throw Error();
    const response=await r.json(),raw=String(response.message||'').trim();
    if(/^已有任务运行中|^DeepSeek \d+|^连接或处理失败/.test(raw))throw new Error('unavailable');
    const answer=JSON.parse(raw.replace(/^\x60{3}(json)?\s*|\s*\x60{3}$/gi,''));
    const clean=(s,max)=>{
      if(typeof s!=='string'||s.length>max||/sk-[\w-]{10,}|https?:|[\u0000-\u0008\u202a-\u202e\u2066-\u2069]/i.test(s))throw Error();
      return s.replace(/\s+/g,' ').trim();
    };
    const zh=clean(answer.zh,120),en=clean(answer.en,320);
    if(!/[\u4e00-\u9fff]/.test(zh)||!/[a-z]{2}/i.test(en)||/[\u4e00-\u9fff]/.test(en))throw Error();
    results.set(k,{zh,en});
    notices.set(k,'中英文稿已更新，请复核第二部分的建议。');
  }catch(e){
    notices.set(k,(e.name==='AbortError'?'分析超时。':e.message==='unavailable'?'服务繁忙或 API 不可用。':'未收到有效的双语建议。')+'已保留当前报告，可重试。');
  }finally{
    clearTimeout(timer);pending=null;ai.disabled=false;ai.innerHTML=icon('Sparkles')+'AI 分析';
    if(kind===k)render();
  }
}
render();
})();
