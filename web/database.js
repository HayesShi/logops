// Read-only PostgreSQL object explorer and paginated metrics grid.
window.mountDatabaseExplorer = (parent, api, notify,initial='') => {
  const view=el('div','dbWorkspace');parent.append(view);
  const add=(p,tag,cls='',text='')=>{const n=el(tag,cls,text);p.append(n);return n};
  const fmtCount=n=>Number.isFinite(Number(n))?Number(n).toLocaleString('zh-CN'):'—';
  const byteSize=n=>!Number.isFinite(Number(n))?'—':n>=1048576?(n/1048576).toFixed(2)+' MiB':(n/1024).toFixed(1)+' KiB';
  let overview=null, page=1, active=initial==='index'?'index':'data', disposed=false, requestId=0;
  let day='',metric='',loading=false;
  const header=add(view,'div','dbHeader');
  const title=add(header,'div');
  add(title,'h2','','数据库浏览');
  const serverStatus=add(header,'span','dbStatus','连接中');
  const refresh=btn('刷新',loadOverview,'dbRefresh','RefreshCw');
  header.append(refresh);

  const summary=add(view,'div','dbMetrics');
  const values={};
  for(const [key,label] of [['database','数据库'],['rows','指标记录'],['database_bytes','数据库占用'],['table_bytes','metrics 表占用'],['latest_day','最近快照']]){
    const item=add(summary,'div');
    add(item,'span','',label);values[key]=add(item,'strong','','—');
  }

  const layout=add(view,'div','dbLayout');
  const explorer=add(layout,'aside','dbExplorer');
  add(explorer,'h3','','对象');
  const tree=add(explorer,'div','dbTree');
  for(const [label,level,iconName] of [['PostgreSQL',0,'Server'],['logops',1,'Database'],['public',2,'Layers']]){
    const row=add(tree,'div','dbTreeRow');row.style.paddingLeft=(level*13+8)+'px';
    const glyph=add(row,'span');glyph.innerHTML=icon(iconName);
    add(row,'span','',label);
  }
  const tableNode=btn('metrics',()=>show('data'),'dbTreeSelected','FileText');
  tree.append(tableNode);
  const treeSchema=btn('列 / Columns',()=>show('schema'),'dbTreeLink','Layers');tree.append(treeSchema);
  add(explorer,'h4','','按指标分类');
  const breakdown=add(explorer,'div','dbBreakdown');

  const main=add(layout,'section','dbMain');
  const tabBar=add(main,'div','dbTabs');
  const tabs={};
  for(const [mode,label] of [['data','数据'],['schema','表结构'],['backup','备份记录'],['index','索引实测']]){
    tabs[mode]=btn(label,()=>show(mode),'dbTab');tabBar.append(tabs[mode]);
  }
  tabs.index.hidden=true;
  const content=add(main,'div','dbContent');
  const filter=add(content,'div','dbFilters');
  const daySelect=add(filter,'select');daySelect.setAttribute('aria-label','发布日期');
  const metricSelect=add(filter,'select');metricSelect.setAttribute('aria-label','指标类型');
  daySelect.onchange=()=>{day=daySelect.value;page=1;loadRows()};
  metricSelect.onchange=()=>{metric=metricSelect.value;page=1;loadRows()};
  const resultCount=add(filter,'span','dbResultCount','');
  const grid=add(content,'div','dbTableScroll');
  const paging=add(content,'div','dbPager');
  const prev=btn('上一页',()=>{if(page>1){page--;loadRows()}},'dbPagerButton');
  const next=btn('下一页',()=>{page++;loadRows()},'dbPagerButton');
  const pageText=add(paging,'span','', '—');
  paging.prepend(prev);paging.append(next);
  const note=add(content,'div','dbNote');
  const lab=add(content,'section','ixLab');
  lab.hidden=true;
  const keys=add(lab,'div','ixFields');
  const statusField=add(keys,'label','','HTTP 状态码');
  const code=add(statusField,'input');
  Object.assign(code,{type:'number',min:'100',max:'599',value:'503',required:true});
  const hourField=add(keys,'label','','日志时段');
  const hour=add(hourField,'select');
  hour.add(new Option('全天','all'));
  const hh=n=>String(n).padStart(2,'0');
  for(let i=0;i<24;i++)hour.add(new Option(hh(i)+':00 – '+hh(i)+':59',String(i)));
  hour.value='12';
  const runTest=btn('运行对比',measure,'ixRun');
  const flip=btn('改查全天 200',()=>{
    const wide=hour.value==='all'&&code.value==='200';
    code.value=wide?'503':'200';hour.value=wide?'12':'all';
    resetExperiment();measure();
  },'ixFlip');
  keys.append(runTest,flip);
  const status=add(lab,'p','ixStatus');
  status.setAttribute('role','status');
  const result=add(lab,'div','ixResult');
  const formatMs=n=>Number(n).toFixed(3)+' ms';
  const scanName={'Seq Scan':'顺序扫描','Index Scan':'索引扫描','Index Only Scan':'仅索引扫描','Bitmap Heap Scan':'位图堆扫描'};
  function resetExperiment(){
    result.replaceChildren();
    flip.textContent=hour.value==='all'&&code.value==='200'?'改查中午 503':'改查全天 200';
    status.textContent='读取访问日志前 10 万行，在临时表上运行同一条查询。实验结束后自动清理。';
  }
  code.oninput=hour.onchange=resetExperiment;
  resetExperiment();
  async function measure(){
    if(runTest.disabled||!code.reportValidity())return;
    const query={action:'index-test',code:code.valueAsNumber,hour:hour.value==='all'?null:Number(hour.value)};
    result.replaceChildren();
    runTest.disabled=code.disabled=hour.disabled=flip.disabled=true;
    runTest.textContent='测量中…';
    status.textContent='正在导入临时表、建立索引并对比查询计划…';
    try{
      const data=await api('automation',query);
      if(disposed)return;
      if(!data.same_rows||data.runs?.length!==2)throw Error('未取得完整的实测结果。');
      drawExperiment(data);
    }catch(err){if(!disposed)status.textContent=err.message}
    finally{
      runTest.disabled=code.disabled=hour.disabled=flip.disabled=false;
      runTest.textContent='运行对比';
    }
  }
  function drawExperiment(data){
    const [a,b]=data.runs;
    const share=b.hits*100/data.total;
    const indexed=b.scan.includes('Index')||b.scan==='Bitmap Heap Scan';
    const countLabel=fmtCount(data.total);
    const period=data.hh===null?'全天':hh(data.hh)+' 点';
    status.textContent=period+' · HTTP '+data.code+' · '+countLabel+' 条有效日志中命中 '+fmtCount(b.hits)+' 条（'+share.toLocaleString('zh-CN',{maximumFractionDigits:3})+'%） · 两次命中的行号完全一致';
    const intro=add(result,'div','ixHeadline');
    const title=indexed?'用上了联合索引':b.scan==='Seq Scan'?'建了索引，仍走顺序扫描':'建索引后选择 '+b.scan;
    add(intro,'h3','',title);
    const saving=a.ms>0?(a.ms-b.ms)*100/a.ms:0;
    const diff=(!a.ms||Math.abs(saving)<0.1)?'两组耗时接近':'查询耗时'+(saving>0?'减少 ':'增加 ')+Math.abs(saving).toFixed(1)+'%';
    add(intro,'strong','',a.scan===b.scan?'扫描方式未变，耗时会波动':diff);
    const bars=add(result,'div','ixCharts');
    for(const [key,label,fmt] of [['ms','查询耗时 · 中位数',formatMs],['blocks','缓冲块访问',n=>fmtCount(n)+' 次']]){
      const figure=add(bars,'figure','ixChart');
      add(figure,'figcaption','',label);
      const max=Math.max(a[key],b[key]);
      for(const row of [a,b]){
        const line=add(figure,'div','ixRow');
        add(line,'span','',row.stage?'建后':'建前');
        const track=add(line,'div','ixTrack');
        const bar=add(track,'i');
        bar.style.width=(max?100*row[key]/max:0)+'%';
        add(line,'b','',fmt(row[key]));
      }
    }
    const route=add(result,'div','ixRoute');
    for(const row of [a,b]){
      const text=add(route,'div');
      add(text,'span','',row.stage?'建索引后':'建索引前');
      add(text,'strong','',scanName[row.scan]||row.scan);
      add(text,'code','',row.scan);
    }
    const explanation=b.scan==='Seq Scan'
      ? '优化器估算直接读表的成本更低。命中范围越大，先查索引再回表就越不划算。'
      :b.scan==='Bitmap Heap Scan'?'数据库先用索引标出匹配的位置，再按数据页读取命中的行。'
      :'数据库按估算成本选择访问路径。可展开下方执行计划查看依据。';
    add(result,'p','ixExplain',explanation);
    add(result,'p','ixCost','建立索引另用 '+formatMs(data.build_ms)+'，占用 '+byteSize(data.index_bytes)+'。查询耗时不含导入和建索引。');
    const details=add(result,'details','ixProof');
    add(details,'summary','','查看 SQL、三次计时与原始执行计划');
    add(details,'pre','',data.query+';\nCREATE INDEX status_hour_idx ON log_sample (status, hh);');
    add(details,'p','','两组各预热一次。下方为三次计时中居中的那次执行计划。缓冲块访问按根节点 Local Hit Blocks 与 Local Read Blocks 相加，包含重复访问。');
    for(const row of [a,b]){
      add(details,'b','',(row.stage?'建后':'建前')+'  '+row.times.map(formatMs).join('  /  '));
      add(details,'pre','',JSON.stringify(row.raw,null,2));
    }
  }
  const daysCard=add(view,'section','dbDays');
  const daysHeader=add(daysCard,'div','dbDaysHeader');
  add(daysHeader,'h3','','历史发布批次');
  add(daysHeader,'span','','按日保存的指标记录');
  const chart=add(daysCard,'div','dbDaysChart');

  const types={
    total_requests:'总请求数',unique_ips:'独立 IP',invalid_lines:'无效行',
    hourly_requests:'分小时请求',hourly_5xx:'分小时 5xx',hourly_4xx:'分小时 4xx',
    status_code:'状态码',top_url:'热门路径',error_5xx:'5xx 明细'
  };
  function textTable(columns,rows){
    grid.replaceChildren();
    const table=add(grid,'table','dbDataTable'),head=add(table,'thead'),tr=add(head,'tr');
    for(const label of columns)add(tr,'th','',label);
    const body=add(table,'tbody');
    for(const data of rows){
      const row=add(body,'tr');
      for(const value of data){
        const cell=add(row,'td','',value==null||value===''?'—':String(value));
        cell.title=cell.textContent;
      }
    }
    if(!rows.length){const row=add(body,'tr');const cell=add(row,'td','dbEmpty','暂无符合条件的记录');cell.colSpan=columns.length}
  }
  function updateOptions(){
    const lastDay=day,lastMetric=metric;
    daySelect.replaceChildren(new Option('全部发布日期',''));
    for(const record of overview.days)daySelect.add(new Option(record.day,record.day));
    metricSelect.replaceChildren(new Option('全部指标',''));
    for(const record of overview.metrics)metricSelect.add(new Option((types[record.metric]||record.metric)+' · '+record.metric,record.metric));
    if([...daySelect.options].some(option=>option.value===lastDay))daySelect.value=lastDay;
    if([...metricSelect.options].some(option=>option.value===lastMetric))metricSelect.value=lastMetric;
    day=daySelect.value;metric=metricSelect.value;
  }
  function renderOverview(){
    for(const [key,node] of Object.entries(values)){
      node.textContent=key==='rows'?fmtCount(overview.total_rows):key.endsWith('_bytes')?byteSize(overview[key]):overview[key]||'—';
    }
    serverStatus.textContent='PostgreSQL '+overview.version;
    serverStatus.classList.add('connected');
    breakdown.replaceChildren();
    const total=overview.metrics.reduce((n,m)=>n+Number(m.rows||0),0)||1;
    for(const item of overview.metrics){
      const row=btn('',()=>{metric=item.metric;page=1;metricSelect.value=metric;show('data')},'dbMetricType');
      const label=add(row,'span','',types[item.metric]||item.metric);
      label.title=item.metric;
      add(row,'b','',fmtCount(item.rows));
      const track=add(row,'span','dbMetricTrack');
      const bar=add(track,'i');bar.style.width=Math.max(1,100*item.rows/total)+'%';
      breakdown.append(row);
    }
    chart.replaceChildren();
    const days=overview.days.slice(0,14).reverse();
    const max=Math.max(1,...days.map(d=>Number(d.rows)));
    for(const record of days){
      const column=btn('',()=>{day=record.day;daySelect.value=day;page=1;show('data')},'dbDay');
      column.title=record.day+' · '+fmtCount(record.rows)+' 行';
      add(column,'span','',fmtCount(record.rows));
      const plot=add(column,'div','dbDayPlot');
      const bar=add(plot,'i');bar.style.height=Math.max(3,100*record.rows/max)+'%';
      add(column,'time','',record.day.slice(5));
      chart.append(column);
    }
    if(!days.length)add(chart,'p','dbEmpty','尚无历史快照');
    updateOptions();
  }
  async function loadOverview(){
    if(disposed||loading)return;loading=true;refresh.disabled=true;
    try{
      overview=await api('database');
      if(disposed)return;
      renderOverview();show(active);
    }catch(err){
      if(disposed)return;
      serverStatus.textContent='数据库不可用';serverStatus.classList.remove('connected');
      note.textContent=err.message;notify(err);
    }finally{loading=false;refresh.disabled=false}
  }
  async function loadRows(){
    if(active!=='data'||disposed)return;
    const id=++requestId;
    prev.disabled=next.disabled=true;note.textContent='正在读取数据库…';
    const params=new URLSearchParams({day,metric,page:String(page)});
    try{
      const result=await api('database/rows?'+params);
      if(disposed||active!=='data'||id!==requestId)return;
      const columns=['day','metric','key','n','ip','method','url','status'];
      textTable(columns,result.rows.map(row=>columns.map(name=>row[name])));
      const max=Math.max(1,Math.ceil(result.total/result.page_size));
      resultCount.textContent=fmtCount(result.total)+' 行';
      pageText.textContent=result.page+' / '+max;
      prev.disabled=result.page<=1;next.disabled=result.page>=max;
      note.textContent='只读查询 · 每页 '+result.page_size+' 行';
    }catch(err){if(!disposed&&id===requestId)note.textContent=err.message}
  }
  function show(mode){
    if(!overview){active=mode;return}
    tabs.index.hidden=!overview.index_experiment;
    if(mode==='index'&&tabs.index.hidden)mode='data';
    active=mode;requestId++;
    lab.hidden=mode!=='index';
    grid.hidden=note.hidden=daysCard.hidden=mode==='index';
    layout.classList.toggle('ixOpen',mode==='index');
    for(const [id,button] of Object.entries(tabs))button.setAttribute('aria-pressed',String(id===mode));
    treeSchema.classList.toggle('active',mode==='schema');
    tableNode.classList.toggle('active',mode==='data');
    filter.hidden=paging.hidden=mode!=='data';note.textContent='';
    if(mode==='index')return;
    if(mode==='data')loadRows();
    else if(mode==='schema'){
      textTable(['序号','字段','数据类型','可为空'],overview.columns.map(row=>[
        row.ordinal_position,row.column_name,row.data_type,row.is_nullable]));
      note.textContent='public.metrics · PostgreSQL information_schema';
    }else{
      const records=overview.backups||[];
      textTable(['备份标识','大小','最近恢复时间','行数','验证结果'],records.map(row=>[
        row.id,byteSize(row.bytes),row.restored_at,row.rows,row.result]));
      note.textContent='备份与恢复演练可在「自动化运维」执行。';
    }
  }
  loadOverview();
  return {dispose:()=>{disposed=true;requestId++}};
};
