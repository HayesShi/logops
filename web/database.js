// Read-only PostgreSQL object explorer and paginated metrics grid.
window.mountDatabaseExplorer = (parent, api, notify) => {
  const view=el('div','dbWorkspace');parent.append(view);
  const add=(p,tag,cls='',text='')=>{const n=el(tag,cls,text);p.append(n);return n};
  const fmtCount=n=>Number.isFinite(Number(n))?Number(n).toLocaleString('zh-CN'):'—';
  const byteSize=n=>!Number.isFinite(Number(n))?'—':n>=1048576?(n/1048576).toFixed(2)+' MiB':(n/1024).toFixed(1)+' KiB';
  let overview=null, page=1, active='data', disposed=false, requestId=0;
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
  for(const [mode,label] of [['data','数据'],['schema','表结构'],['backup','备份记录']]){
    tabs[mode]=btn(label,()=>show(mode),'dbTab');tabBar.append(tabs[mode]);
  }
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
    active=mode;requestId++;
    for(const [id,button] of Object.entries(tabs))button.setAttribute('aria-pressed',String(id===mode));
    treeSchema.classList.toggle('active',mode==='schema');
    tableNode.classList.toggle('active',mode==='data');
    filter.hidden=paging.hidden=mode!=='data';note.textContent='';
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
