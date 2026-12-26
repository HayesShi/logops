// A single navigation bar keeps the workspace and global tools available at all widths.
(()=>{
  const brand=$('.product');
  brand.innerHTML='<svg viewBox="0 0 30 30" aria-hidden="true"><path fill="currentColor" d="M2 4h6v22H2zm10 6h6v16h-6zm10-8h6v24h-6z"/></svg>Logops';
  const head=$('.heading'),state=$('.rail>span'),entry=$('.apiEntry');
  const tools=el('div','globalTools');
  tools.append(omni,entry,state);
  rail.append(tools);
  const periods=main.dataset.range;
  if(periods){
    const period=el('time','period',periods);
    period.title='按日志日期汇总，各日期的同一时段合并计算';
    pageTitle.after(period);
  }
  const downloads=$('.downloads'),menu=el('details','exportMenu');
  const summary=el('summary','','导出数据');summary.insertAdjacentHTML('afterbegin',icon('ArrowDownToLine'));
  menu.append(summary,downloads);head.append(menu,btn('编制报告',()=>show('reports'),'toReports','FileText'));
  document.addEventListener('click',e=>{if(!summary.contains(e.target))menu.open=false});
  document.addEventListener('keydown',e=>{if(e.key==='Escape'&&menu.open){menu.open=false;summary.focus()}});
  const svg='<svg viewBox="0 0 32 32" fill="none" stroke="currentColor" stroke-linecap="round" stroke-width="2.7" aria-hidden="true"><path d="M4 14v4m6-9v14m6-19v24m6-16v8m6-7v5"/></svg>';
  orb.innerHTML=svg;
  $('.dialog .head b').innerHTML=svg+'日志助手';
  orb.title='打开日志助手';
  const client=el('div','metric client');
  client.innerHTML='<dt>4xx 请求</dt><dd><strong>'+fmt(sum(clients))+'</strong><small>'+rateText(sum(clients),totalCount)+'</small></dd>';
  statsEls[2].before(client);
  statsEls[0].querySelector('dt').textContent='请求总量';
  statsEls[1].querySelector('dt').textContent='独立 IP';
  statsEls[2].querySelector('dt').textContent='5xx 请求';
  const hourlyIps=main.dataset.ips.split(',').map(Number);
  const more=$('.hour-details'),heading=more.querySelector('summary');
  heading.textContent='逐小时明细';
  const detailHead=more.querySelector('thead tr');
  for(const text of ['独立 IP','4xx','5xx','5xx 率'])detailHead.append(el('th','',text));
  all('.hour-details tbody tr').forEach((r,i)=>{
    for(const t of [hourlyIps[i]??'—',fmt(clients[i]),fmt(faults[i]),rateText(faults[i],hourly[i])])r.append(el('td','',t));
  });
  const left=$('.plotArea');
  left.append(more);
const pathTitle=$('#url-title');pathTitle.textContent='请求路径';
  const addCell=(tr,tag,text,cls)=>tr.append(el(tag,cls,text));
  for(const [name,cls] of [['5xx','errN'],['5xx 率','errP'],['5xx 分时分布','micro']])addCell(pathsTable.querySelector('thead tr'),'th',name,cls);
  if(!urls.length)pathsTable.querySelector('.empty').colSpan=6;
  const reason={200:'OK',201:'Created',204:'No Content',301:'Moved Permanently',302:'Found',304:'Not Modified',400:'Bad Request',401:'Unauthorized',403:'Forbidden',404:'Not Found',429:'Too Many Requests',500:'Internal Server Error',502:'Bad Gateway',503:'Service Unavailable',504:'Gateway Timeout'};
  for(const row of items){
    const item=row.cells[0];
    item.dataset.reason=reason[item.textContent]||'';
    row.style.setProperty('--share',item.style.getPropertyValue('--share'));
  }
  codesTable.classList.add('statusList');
  // Decode only after the embedded error data has been declared.
  document.addEventListener('DOMContentLoaded',()=>{
    const byPath=new Map(urls.map(r=>[r.cells[0].textContent,Array(24).fill(0)]));
    for(const [stamp,,,path] of events()){
      const values=byPath.get(path);
      if(values)values[+stamp.slice(12,14)]++;
    }
    const max=Math.max(1,...Array.from(byPath.values(),a=>Math.max(...a)));
    for(const row of urls){
      const path=row.cells[0].textContent,arr=byPath.get(path),n=sum(arr);
      row.title='筛选此路径的 5xx 请求';
      row.classList.toggle('affected',!!n);
      addCell(row,'td',fmt(n),'errN');addCell(row,'td',rateText(n,number(row.cells[1])),'errP');
      const col=el('td','micro'),track=el('div');
      arr.forEach((v,i)=>{
        const bar=el('i');bar.style.height=v?Math.max(2,Math.round(v*23/max))+'px':'1px';
        bar.title=hh(i)+' · '+fmt(v)+' 次错误';
        if(!v)bar.className='zero';
        track.append(bar);
      });
      col.append(track);row.append(col);
    }
    const impacted=btn('仅看有 5xx 的路径',()=>{
      const active=impacted.getAttribute('aria-pressed')!=='true';
      impacted.setAttribute('aria-pressed',String(active));
      for(const row of urls)row.hidden=active&&!row.classList.contains('affected');
      impacted.textContent=active?'显示全部路径':'仅看有 5xx 的路径';
    },'onlyBad');
    if(urls.some(row=>row.classList.contains('affected')))pathTitle.after(impacted);
  },{once:true});
  const safe=el('a','', '仅汇总 CSV');
  safe.insertAdjacentHTML('afterbegin',icon('ArrowDownToLine'));
  safe.download='logops-aggregate.csv';
  const records=[['metric','key','count'],['total_requests','all',totalCount],['unique_ips','all',ips],['invalid_lines','all',Number(main.dataset.invalid)]];
  for(const row of items)records.push(['status_code',row.cells[0].textContent,number(row.cells[1])]);
  hourly.forEach((n,i)=>{for(const [key,num] of [['requests',n],['4xx',clients[i]],['5xx',faults[i]]])records.push(['hourly_'+key,hh(i),num])});
  safe.href=URL.createObjectURL(new Blob(['\ufeff',Papa.unparse(records)],{type:'text/csv;charset=utf-8'}));
  downloads.prepend(safe);
  downloads.querySelector('.primary').lastChild.textContent='标准 CSV';
  const pick=$('.switch');pick.title='按响应类别筛选';
  const select=$('.plotArea select');
  select.title='按日志原始时刻跨日合并统计';
  const rect=el('div','categories');
  for(const text of ['其他响应','4xx','5xx'])rect.append(el('span','',text));
  left.insertBefore(rect,more);
  const note=el('span','binNote','跨日合并');if(periods?.includes('–'))rect.append(note);
  const ip=statsEls[1].querySelector('dt');
  ip.title='按整批日志去重，小时分布见逐小时明细';
  for(const [i,node] of all('.metric').entries()){
    const action=btn('',()=>{
      if(i===1){more.open=!more.open;more.scrollIntoView({block:'nearest'});return}
      all('.switch button')[[0,0,2,1][i]].click();
    },'metricAction');
    action.setAttribute('aria-label',i===1?'展开独立 IP 分时明细':'查看'+node.querySelector('dt').textContent+'分布');
    node.append(action);
  }
})();
// Search stays in this document. Only explicit submission in the chat can call the assistant.
(()=>{
  const picker=el('dialog','quickFind');
  picker.setAttribute('aria-label','快速查找');
  picker.innerHTML='<div class="searchLine">'+icon('Search')+
    '<input type="search" aria-label="查找" placeholder="搜索页面、时段、状态码或路径" maxlength="200" autocomplete="off">'+
    '<button type="button" aria-label="关闭查找">Esc</button></div><div class="findList" role="listbox"></div>';
  document.body.append(picker);
  const input=picker.querySelector('input'),list=picker.querySelector('.findList');
  input.setAttribute('role','combobox');input.setAttribute('aria-controls','findResults');input.setAttribute('aria-expanded','true');
  list.id='findResults';
  let selected=0;
  const entries=[
    ['流量总览','home','Activity'],['请求与错误趋势','trend','ChartSpline'],['错误日志','errors','CircleAlert'],
    ['错误率热力图','heat','ChartNoAxesCombined'],['访问路径排行','urls','Layers'],['HTTP 状态码','status','Layers'],
    ['访问流量报告','reports:0','FileText'],['5xx 异常报告','reports:1','FileText'],['数据质量核验报告','reports:2','FileText'],
    ...(local?[['系统运维','host','Server'],['自动化运维',()=>window.openStation('自动化运维'),'Activity'],['数据库浏览',()=>window.openStation('数据库'),'Database'],['容器服务','services','Database'],['主机负载','cpu','Cpu']]:[]),
    [classroom?'DeepSeek 连接说明':keyLabel.textContent,openKeys,'KeyRound']
  ];
  function highlight(n){
    const options=[...list.children];
    selected=(n+options.length)%options.length;
    options.forEach((option,i)=>option.setAttribute('aria-selected',String(i===selected)));
    input.setAttribute('aria-activedescendant',options[selected].id);
    options[selected].scrollIntoView({block:'nearest'});
  }
  function populate(){
    const q=input.value.trim(),query=q.toLowerCase();
    list.replaceChildren();
    const addOption=(label,route,glyph,info='')=>{
      const row=btn('',()=>{
        picker.close();
        if(typeof route==='function')route();else jump(route,false);
      },'',glyph);
      row.append(el('span','',label),el('small','',info));row.role='option';
      const i=list.childElementCount;row.id='find-'+i;row.tabIndex=-1;
      row.onpointermove=()=>{if(i!==selected)highlight(i)};list.append(row);
    };
    if(query){
      const match=query.match(/(?:^|[^\d:])([01]?\d|2[0-3])(?::00|点|时|$)/),code=query.match(/(?:^|\D)([45]\d\d|[45]xx)(?=\D|$)/)?.[1];
      const hour=match?Number(match[1]):null;
      if((code||hour!==null)&&!query.includes('/')&&!query.includes('.')){
        const label=(hour===null?'':hh(hour)+' · ')+(code||'5xx');
        if(hour!==null&&!code&&!/5xx|错误/.test(query))addOption(hh(hour)+' 请求构成',cityAt(hour,/4xx/.test(query)?'c':'r'),'Activity',fmt(hourly[hour])+' 次');
        addOption(label+' 错误日志','errors:'+(hour??'')+':'+(code==='5xx'?'':code||''),'CircleAlert');
      }
      for(const r of urls.filter(r=>r.cells[0].textContent.toLowerCase().includes(query)).slice(0,5)){
        const path=r.cells[0].textContent;addOption(path,()=>exactPath(path),'ArrowUpRight','筛选 5xx');
      }
    }
    for(const [label,route,glyph] of entries)if(!query||label.toLowerCase().includes(query))addOption(label,route,glyph);
    addOption(query?'向助手提问：“'+q+'”':'日志助手',()=>{openPanel(true);if(q)field.value=q;field.focus()},'Sparkles','');
    highlight(0);
  }
  function openSearch(){
    if(settings.open||picker.open)return;
    picker.showModal();input.value='';populate();input.focus();
  }
  omni.onclick=openSearch;
  omni.setAttribute('aria-label','搜索或提问');
  picker.querySelector('button').onclick=()=>picker.close();
  picker.addEventListener('click',e=>{if(e.target===picker)picker.close()});
  input.oninput=populate;
  input.onkeydown=e=>{
    if(e.isComposing)return;
    if(['ArrowUp','ArrowDown'].includes(e.key)){
      e.preventDefault();highlight(selected+(e.key==='ArrowUp'?-1:1));
    }else if(e.key==='Enter'){e.preventDefault();list.children[selected].click()}
  };
  document.addEventListener('keydown',e=>{
    if(e.key==='Escape'&&picker.open)e.stopPropagation();
    if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='k'){
      e.preventDefault();openSearch();
    }
  },true);
})();
// This local brief remains available without credentials.
(()=>{
  const brief=el('section','brief');
  brief.append(el('h3','','日志摘要'));
  const body=el('p');
  body.textContent=!totalCount?'没有有效请求。':!errorCount?'未发现 5xx 响应。':
    (fPeak===rPeak?'5xx 数量与占比均在 '+hh(fPeak)+' 达到峰值。':
    hh(fPeak)+' 的 5xx 最多，'+hh(rPeak)+' 的错误率最高。');
  brief.append(body);
  if(errorCount){
    const ribbon=el('div','errorRibbon');
    faults.forEach((v,i)=>{
      const b=btn('',()=>jump('errors:'+i));
      const col=el('i');col.style.height=(v/Math.max(...faults)*100)+'%';
      b.title=hh(i)+' · '+fmt(v)+' 次 5xx';b.setAttribute('aria-label',b.title);
      if(i===fPeak)b.className='max';
      b.append(col);ribbon.append(b);
    });
    brief.append(ribbon);
    const overview=el('div','briefLinks');
    for(const [name,value,destination] of [['5xx 峰值',fmt(faults[fPeak])+' 次','errors:'+fPeak],['最高错误率',rateText(faults[rPeak],hourly[rPeak]),'heat:'+rPeak]]){
      const b=btn('',()=>jump(destination));b.append(el('span','',name),el('strong','',value));
      b.insertAdjacentHTML('beforeend',icon('ArrowUpRight'));overview.append(b);
    }
    brief.append(overview);
  }
  tips.before(brief);
})();
