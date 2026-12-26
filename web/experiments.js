// Live events come from lab.sh. No replay or synthetic samples.
window.mountExperiments = (parent, api) => {
  const root=el('section','labView');parent.append(root);
  const add=(p,tag,cls='',text='')=>{const n=el(tag,cls,text);p.append(n);return n};
  const fmt=n=>Number(n).toLocaleString('zh-CN');
  const ms=us=>(us/1000).toFixed(2)+' ms';
  const options={docker:[['long','持续到连续失败 3 次'],['short','首次失败后就恢复']],
    shell:[['100000','前 10 万行'],['50000','前 5 万行'],['10000','前 1 万行']]};
  const labels={docker:'Docker 健康检查',shell:'Shell 日志统计'};
  const jobs={},tabs={},selection={docker:'long',shell:'100000'};
  let active='docker',busy=true,disposed=false,timer,lastDraw='';
  const top=add(root,'div','labTop');
  add(top,'h2','','现场实验');
  const nav=add(top,'div','labSwitch');
  for(const name of ['docker','shell']){
    tabs[name]=btn(labels[name],()=>{active=name;draw(true)},'labTab');
    nav.append(tabs[name]);
  }
  const panel=add(root,'section','labPaper');
  const header=add(panel,'div','labHead');
  const prompt=add(header,'div');
  const title=add(prompt,'h3');
  const context=add(prompt,'p','labIntro');
  const form=add(header,'div','labForm');
  const select=add(form,'select');
  select.setAttribute('aria-label','实验条件');
  select.onchange=()=>{selection[active]=select.value;draw(true)};
  const start=btn('开始实测',()=>request(true),'labStart');
  form.append(start);
  const status=add(panel,'div','labStatus');
  status.setAttribute('role','status');
  const output=add(panel,'div','labOutput');
  const further=add(panel,'details','labDetails');
  const summary=add(further,'summary','','查看终端命令和实验方法');
  const command=add(further,'code');
  const method=add(further,'p');

  function dockerView(job){
    const container=job?.events.find(e=>e.event==='container');
    const probes=job?.events.filter(e=>e.event==='probe')||[];
    const info=add(output,'div','labMeta');
    add(info,'span','',container?'临时容器 '+container.id:'临时容器');
    add(info,'span','','每秒检查一次');
    add(info,'span','','连续失败 3 次判异常');
    if(job?.events.some(e=>e.event==='cleaned'))add(info,'b','','临时容器已清理');
    const wrapper=add(output,'div','labScroll');
    const table=add(wrapper,'table','labTimeline');
    const heading=add(add(table,'thead'),'tr');
    for(const field of ['时间','探测阶段','容器进程','/healthz','/report/','连续失败','Docker 健康状态','重启'])add(heading,'th','',field);
    const body=add(table,'tbody');
    if(!probes.length){
      const msg=job?.status==='running'?'等待 Docker 返回第一条健康记录…':'开始后，这里会逐次显示真实探测记录。';
      add(add(body,'tr'),'td','labEmpty',msg).colSpan=8;
    }
    for(const p of probes){
      const row=add(body,'tr',p.health==='unhealthy'?'labDown':'');
      add(row,'td','labNumber',(p.ms/1000).toFixed(2)+' s');
      add(row,'td','',p.phase==='init'?'正常访问':p.phase==='restored'?'放回报表':'移走报表后');
      add(row,'td','labNumber',p.status);
      for(const code of [p.ping,p.http])add(row,'td','labNumber '+(code===200?'labGood':'labBad'),String(code));
      add(row,'td','labNumber',p.streak+' / 3');
      const health=add(row,'td');
      add(health,'span','labTag '+(p.health==='healthy'?'isOk':'isBad'),p.health);
      add(row,'td','labNumber',p.restarts+' 次');
    }
    if(job?.status==='done'){
      const flipped=probes.some(p=>p.health==='unhealthy');
      const insight=add(output,'div','labFinding');
      add(insight,'strong','',flipped?'进程一直在运行，报表却无法打开。':'一次报错没有触发状态切换。');
      add(insight,'span','',flipped?'基础接口仍返回 200。报表连续失败达到阈值后，Docker 才标记异常。放回文件后，下一次探测成功，健康状态恢复。':'报表在下一次检查时已经恢复，连续失败次数清零。换成持续故障，再看第三次检查。');
    }
  }
  function shellView(job){
    const sample=job?.events.find(e=>e.event==='sample');
    const trials=job?.events.filter(e=>e.event==='trial')||[];
    const result=job?.events.find(e=>e.event==='summary');
    if(!sample){
      const flow=add(output,'div','labPreview');
      for(const [kind,desc] of [['三遍扫描','wc 数行，awk 和 sort 去重，再用 awk 统计 5xx'],['一遍扫描','一次 awk，读到一行就同时更新三个计数']]){
        const box=add(flow,'div');
        add(box,'b','',kind);add(box,'p','',desc);
      }
      return;
    }
    const meta=add(output,'div','labMeta');
    for(const label of [fmt(sample.rows)+' 条请求',fmt(sample.ips)+' 个独立 IP',fmt(sample.errors)+' 条 5xx'])add(meta,'span','',label);
    if(result)add(meta,'b','','三轮结果均一致');
    const timing=result||trials.at(-1);
    if(timing){
      const charts=add(output,'div','labCharts');
      for(const [title,values,format] of [[result?'耗时中位数':'最近一轮耗时',[timing.three_us,timing.one_us],ms],
           ['累计扫描的输入行数',[sample.rows*3,sample.rows],fmt]]){
        const chart=add(charts,'figure','labChart');
        add(chart,'figcaption','',title);
        for(let i=0;i<2;i++){
          const line=add(chart,'div','labBar');
          add(line,'span','',i?'一遍':'三遍');
          add(add(line,'div','labTrack'),'i').style.width=(100*values[i]/Math.max(1,...values))+'%';
          add(line,'b','labNumber',format(values[i]));
        }
      }
    }
    if(trials.length){
      const wrap=add(output,'div','labScroll'),table=add(wrap,'table','labTimes');
      const heading=add(add(table,'thead'),'tr');
      for(const h of ['实测轮次','三遍扫描','一遍扫描','总数、独立 IP、5xx'])add(heading,'th','',h);
      const body=add(table,'tbody');
      for(const t of trials){
        const r=add(body,'tr');
        for(const v of ['第 '+t.round+' 轮',ms(t.three_us),ms(t.one_us),'一致'])add(r,'td','',v);
      }
    }
    if(result){
      const finding=add(output,'div','labFinding');
      const gain=100*(result.three_us-result.one_us)/Math.max(1,result.three_us);
      add(finding,'strong','',Math.abs(gain)<.1?'两组耗时接近。':'一遍扫描耗时'+(gain>0?'减少 ':'增加 ')+Math.abs(gain).toFixed(1)+'%。');
      add(finding,'span','','单次 awk 省去排序和额外进程，代价是要在内存里记住不同的 IP。扫描行数按输入计算，缓存会影响实际磁盘读取。');
    }
  }
  function draw(force=false){
    if(disposed)return;
    const job=jobs[active]?.option===selection[active]?jobs[active]:null;
    const fingerprint=JSON.stringify([active,selection[active],busy,job]);
    if(!force&&lastDraw===fingerprint)return;
    lastDraw=fingerprint;
    const docker=active==='docker';
    for(const [k,b] of Object.entries(tabs)){
      b.setAttribute('aria-pressed',String(k===active));b.disabled=busy;
    }
    title.textContent=docker?'容器还在运行，网页就能打开吗？':'同一份日志，一遍能算完吗？';
    context.textContent=docker?'在同镜像的隔离副本里移走报表再放回，正式服务不受影响。':'同一份快照，比较多命令管道与单次 awk。各预热一次，交替测三轮。';
    if(select.dataset.kind!==active){
      select.replaceChildren(...options[active].map(([v,label])=>new Option(label,v)));
      select.dataset.kind=active;further.open=false;
    }
    select.value=selection[active];
    select.disabled=start.disabled=busy;
    start.textContent=busy?'测量中…':job?'再次实测':'开始实测';
    status.classList.toggle('hasError',job?.status==='error');
    status.textContent=job?.message||(busy?(docker?'正在读取隔离容器的健康记录…':'正在核对三项指标并计时…'):'');
    command.textContent='./lab.sh '+active+' '+selection[active];
    method.textContent=docker?'用同一 Web 镜像启动无宿主端口、无项目挂载的临时容器。实验专用探针同时记录两个 URL，三次连续失败才标记 unhealthy。恢复由实验脚本放回文件完成。正式服务的健康检查只检查 /healthz。':'取所选行数范围内符合实验格式的访问记录，固定同一个输入文件。三遍法用 wc、awk、sort -u 和管道。一遍法用 awk 关联数组。计时包含进程开销，不包含准备快照的时间。';
    output.replaceChildren();
    if(docker)dockerView(job);else shellView(job);
  }
  async function request(run=false){
    if(disposed||run&&busy)return;
    clearTimeout(timer);
    if(run){busy=true;delete jobs[active];draw()}
    try{
      const res=await api('automation',run?{action:'lab-run',name:active,option:selection[active]}:{action:'lab-status'});
      if(disposed)return;
      const job=res.lab;
      busy=job?.status==='running';
      if(job){
        jobs[job.name]=job;
        if(busy||run||!lastDraw){active=job.name;selection[active]=job.option}
      }
      draw();
      if(busy)timer=setTimeout(()=>request(),450);
    }catch(err){
      if(disposed)return;
      busy=false;draw();
      status.classList.add('hasError');status.textContent=err.message;
    }
  }
  request();
  return {dispose(){disposed=true;clearTimeout(timer)}};
};
