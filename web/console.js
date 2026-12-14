// A single navigation bar keeps the workspace and global tools available at all widths.
(()=>{
  const brand=$('.product');
  brand.innerHTML='<svg viewBox="0 0 32 32" aria-hidden="true"><path d="M1 26 11 5h6L7 26Z" fill="#087b70"/><path d="m10 26 8-17h6l-8 17Z" fill="#12b29d"/><path d="m19 26 6-13h6l-6 13Z" fill="#172f33"/></svg>Logops';
  const head=$('.heading'),state=$('.rail>span'),entry=$('.apiEntry');
  const tools=el('div','globalTools');
  tools.append(omni,entry,state);
  rail.append(tools);
  const periods=main.dataset.range;
  if(periods){
    const period=el('time','period',periods);
    period.title='按日志日期汇总，各日期的同一小时合并计算';
    pageTitle.after(period);
  }
  const downloads=$('.downloads'),menu=el('details','exportMenu');
  const summary=el('summary','','导出数据');summary.insertAdjacentHTML('afterbegin',icon('ArrowDownToLine'));
  menu.append(summary,downloads);head.append(menu,btn('生成报告',()=>show('reports'),'toReports','FileText'));
  document.addEventListener('click',e=>{if(!summary.contains(e.target))menu.open=false});
  document.addEventListener('keydown',e=>{if(e.key==='Escape'&&menu.open){menu.open=false;summary.focus()}});
  const svg='<svg viewBox="0 0 40 40" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.35">'+
    Array.from({length:9},(_,i)=>'<ellipse cx="20" cy="20" rx="8.3" ry="16.5" transform="rotate('+(i*13-50)+' 20 20)"/>').join('')+'</svg>';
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
  [hourly,hourlyIps,clients,faults].forEach((values,i)=>{
    const node=all('.metric')[i];
    if(i===1){
      const strip=el('div','mini IPbars');
      for(const [h,n] of values.entries()){
        const bar=el('i');bar.style.height=(100*n/Math.max(1,...values))+'%';
        bar.title=hh(h)+' · '+fmt(n)+' 个独立 IP';strip.append(bar);
      }
      node.append(strip);
    }else node.insertAdjacentHTML('beforeend',mini(values,['#0b9986','#637b99','#d79237','#da6457'][i]));
    if(i===1)node.title='总量按整批日志去重，曲线按小时去重';
  });
  const more=$('.hour-details'),heading=more.querySelector('summary');
  heading.textContent='逐小时明细';
  const detailHead=more.querySelector('thead tr');
  for(const text of ['独立 IP','4xx','5xx','5xx 率'])detailHead.append(el('th','',text));
  all('.hour-details tbody tr').forEach((r,i)=>{
    for(const t of [hourlyIps[i]??'—',fmt(clients[i]),fmt(faults[i]),rateText(faults[i],hourly[i])])r.append(el('td','',t));
  });
  const left=$('.plotArea');
  left.append(more);
  const pathTitle=$('#url-title');pathTitle.textContent='访问路径排行';
  const meter=el('th','','流量分布');

  for(const r of urls){
    const bar=r.querySelector('i'),cell=el('td','shareBar');cell.append(bar);r.lastChild.after(cell);
  }
  pathsTable.querySelector('thead tr').append(meter);
  if(!urls.length)pathsTable.querySelector('.empty').colSpan=4;
  if(urls.length)pathTitle.after(el('span','rowCount','TOP '+urls.length));

  for(const r of urls){
    const path=r.cells[0].textContent;
    r.title='筛选此路径的 5xx 请求';r.setAttribute('aria-label',path+'，查看 5xx');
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
    ...(local?[['系统运维','host','Server'],['容器服务','services','Database'],['主机负载','cpu','Cpu']]:[]),
    ['API 设置',openKeys,'KeyRound']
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
      const match=query.match(/(?:^|[^\d:])([01]?\d|2[0-3])(?::00|点|时|$)/),code=query.match(/(?:^|\D)(5\d\d)(?=\D|$)/)?.[1];
      const hour=match?Number(match[1]):null;
      if((code||hour!==null)&&!query.includes('/')&&!query.includes('.')){
        const label=(hour===null?'':hh(hour)+' · ')+(code||'5xx');
        if(hour!==null&&!code&&!/5xx|错误/.test(query))addOption(hh(hour)+' 请求构成',cityAt(hour,/4xx/.test(query)?'c':'r'),'Activity',fmt(hourly[hour])+' 次');
        if(!/4xx/.test(query))addOption(label+' 错误日志','errors:'+(hour??'')+':'+(code||''),'CircleAlert');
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
