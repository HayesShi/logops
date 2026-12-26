// Worker palette and editable dependency canvas, inspired by flow-based editors.
window.mountWorkflowEditor = (parent, api, options) => {
  const root=el('div','flowEditor');
  parent.append(root);
  const add=(p,tag,cls='',text='')=>{const n=el(tag,cls,text);p.append(n);return n};
  const actionIcons={live:'Activity',containers:'Box',load:'Activity',capacity:'Layers',pressure:'Activity',sockets:'Activity',
    probe:'Search',latency:'History',traffic:'ChartColumn',trend:'ChartColumn',slo:'ShieldCheck',acceptance:'ShieldCheck',
    database:'Database',connections:'Database',locks:'Search',dbstats:'ChartColumn',vacuum:'Database',
    query:'Search',history:'History',freshness:'History',reconcile:'Layers',alerts:'Activity',backups:'Database',check:'ShieldCheck',report:'FileText',backup:'Database',restore:'History',
    sync:'Database',rotate:'Layers',deploy:'Box',compare:'ChartColumn',restart:'RotateCw',repair:'Activity'};
  const DEFAULT_WIDTH=166,DEFAULT_HEIGHT=60;
  const catalog=new Map((options.catalog||[]).map(item=>[item.action,item]));
  let custom={...(options.workers||{})},flows={...(options.flows||{})};
  let graph=options.graph?JSON.parse(JSON.stringify(options.graph)):{nodes:[],edges:[]};
  let selected=graph.nodes[0]?.id||null, selectedEdge=null, connecting=null, drag=null, validated=null;
  let disposed=false,busy=false;

  const header=add(root,'div','flowToolbar');
  header.append(btn('返回运维',options.onBack,'flowBack','Undo2'));
  add(header,'h3','','工作流编辑器');
  const name=add(header,'input','flowName');
  name.placeholder='工作流名称';name.maxLength=32;name.setAttribute('aria-label','工作流名称');
  const saved=add(header,'select','flowTemplates');saved.setAttribute('aria-label','已保存工作流');
  const blank=btn('新建',()=>{graph={nodes:[],edges:[]};name.value='';selected=null;selectedEdge=null;dirty();render()},'');
  header.append(blank);
  const save=btn('保存',saveFlow,'flowOutline');
  const check=btn('校验流程',validate,'flowPrimary');
  const apply=btn('应用并返回',()=>{if(validated)options.onApply(validated)},'flowPrimary');
  const arrange=btn('自动布局',layoutGraph,'flowOutline');
  header.append(save,arrange,check,apply);
  const notice=add(root,'div','flowNotice');
  notice.setAttribute('role','status');

  const body=add(root,'div','flowLayout');
  const palette=add(body,'aside','flowPalette');
  const paletteTitle=add(palette,'h4','','Worker 库');
  add(paletteTitle,'span','flowTotal',String(catalog.size));
  const byGroup=new Map();
  for(const item of catalog.values()){
    const group=item.group||'标准操作';
    if(!byGroup.has(group))byGroup.set(group,[]);
    byGroup.get(group).push({...item,label:item.title});
  }
  const recipes=[
    ['网页响应慢',['latency','containers','pressure','connections','locks']],
    ['发布前验收',['live','freshness','reconcile','acceptance']],
    ['流量异常',['trend','slo','alerts','containers']],
    ['数据库拥堵',['connections','locks','dbstats','vacuum']],
    ['备份演练',['database','backup','restore']]
  ].filter(([,actions])=>actions.every(id=>catalog.has(id))).map(([label,actions])=>({label,actions}));
  if(options.branching&&['probe','containers','locks'].every(k=>catalog.has(k))){
    recipes.unshift({label:'异常才排查',actions:['probe','containers','locks'],rules:['down','']});
  }
  const aliases={latency:'响应慢 卡顿 延迟 耗时',pressure:'卡顿 IO 等待 内存 PSI',containers:'内存不足 重启 OOM 崩溃',
    connections:'连接池 耗尽',locks:'卡死 阻塞 锁表',capacity:'空间不足 磁盘满',acceptance:'上线 HTTP',vacuum:'表膨胀'};
  const category=add(palette,'select','flowCategory');
  category.setAttribute('aria-label','按分类查找 Worker');
  category.add(new Option('全部分类',''));
  for(const [group,items] of byGroup)category.add(new Option(group+' · '+items.length,group));
  if(recipes.length)category.add(new Option('场景组合','场景组合'));
  category.add(new Option('自定义 Worker','自定义 Worker'));
  category.onchange=()=>{search.value='';renderPalette();list.scrollTop=0};
  const search=add(palette,'input','flowSearch');search.placeholder='搜名称或问题';search.setAttribute('aria-label','查找 Worker');
  const list=add(palette,'div','flowPaletteList');
  const create=add(palette,'details','flowCreate');
  add(create,'summary','','＋ 自定义 Worker');
  const workerForm=add(create,'form','flowWorkerForm');
  const workerName=add(workerForm,'input');workerName.placeholder='Worker 名称';workerName.maxLength=32;workerName.required=true;
  const workerType=add(workerForm,'select');workerType.setAttribute('aria-label','Worker 动作，可多选');workerType.multiple=true;workerType.size=4;
  for(const [id,item] of catalog)workerType.add(new Option(item.title,id));
  add(workerForm,'span','flowMuted','可组合多个动作，拖入时展开为连线节点');
  const createButton=add(workerForm,'button','flowOutline','保存 Worker');createButton.type='submit';
  workerForm.onsubmit=async e=>{
    e.preventDefault();if(busy)return;setBusy(true);
    try{
      const result=await api('automation',{action:'save-worker',name:workerName.value.trim(),actions:[...workerType.selectedOptions].map(option=>option.value)});
      custom=result.workers;workerName.value='';create.open=false;category.value='自定义 Worker';search.value='';renderPalette();notice.textContent='Worker 已加入节点库';
    }catch(err){notice.textContent=err.message}
    finally{setBusy(false)}
  };

  const field=add(body,'section','flowField');
  const fieldHead=add(field,'div','flowFieldHead');
  const counts=add(fieldHead,'span','','0 节点 · 0 连线');
  const hint=add(fieldHead,'span','flowHint','拖入节点 · 拖动位置 · 输出端连到输入端');
  const scroll=add(field,'div','flowScroll');
  scroll.setAttribute('aria-label','流程画布');
  const world=add(scroll,'div','flowWorld');
  const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');
  svg.classList.add('flowWires');world.append(svg);
  const layer=add(world,'div','flowNodes');
  const empty=add(world,'div','flowEmpty','从左侧拖入 Worker 开始');
  const inspector=add(body,'aside','flowInspector');
  add(inspector,'h4','','节点属性');
  const property=add(inspector,'div','flowProperty');

  function selectTemplates(){
    const value=saved.value;
    saved.replaceChildren(new Option('加载已保存流程',''));
    for(const key of Object.keys(flows).sort())saved.add(new Option(key,key));
    if(Object.hasOwn(flows,value))saved.value=value;
  }
  saved.onchange=()=>{
    if(!Object.hasOwn(flows,saved.value))return;
    graph=JSON.parse(JSON.stringify(flows[saved.value]));
    name.value=saved.value;selected=graph.nodes[0]?.id||null;selectedEdge=null;dirty();render();
  };
  search.oninput=()=>{category.value='';renderPalette();list.scrollTop=0};

  function setBusy(value){
    busy=value;
    save.disabled=busy||!graph.nodes.length;
    check.disabled=busy||!graph.nodes.length;
    apply.disabled=busy||!validated;
    arrange.disabled=busy||!graph.nodes.length;
    root.classList.toggle('busy',busy);
    createButton.disabled=busy;blank.disabled=busy;saved.disabled=busy;
  }
  function dirty(){
    validated=null;
    notice.textContent='未校验';
    setBusy(false);
  }
  function layoutGraph(){
    if(busy||!graph.nodes.length)return;
    const remaining=graph.nodes.map(node=>node.id), levels=new Map(), slots=new Map();
    while(remaining.length){
      const ready=remaining.filter(id=>!graph.edges.some(edge=>edge.to===id&&remaining.includes(edge.from)));
      if(!ready.length){notice.textContent='流程存在循环，无法自动布局';return}
      for(const id of ready){
        const level=Math.max(0,...graph.edges.filter(edge=>edge.to===id).map(edge=>(levels.get(edge.from)??-1)+1));
        levels.set(id,level);remaining.splice(remaining.indexOf(id),1);
      }
    }
    for(const node of graph.nodes){
      const level=levels.get(node.id), slot=slots.get(level)||0;
      node.x=42+level*204;node.y=52+slot*112;slots.set(level,slot+1);
    }
    dirty();render();
  }
  function nodeById(id){return graph.nodes.find(n=>n.id===id)}
  function nextId(){
    let i=1;while(nodeById('n'+i))i++;
    return 'n'+i;
  }
  const repeatable=action=>Boolean(options.branching&&catalog.get(action)?.readonly);
  function addNode(action,label,x=null,y=null,args){
    if(busy||!catalog.has(action))return;
    if(graph.nodes.length>=36){notice.textContent='一次最多 36 个节点';return}
    if(!repeatable(action)&&graph.nodes.some(n=>n.action===action)){
      notice.textContent='此操作在同一流程中只允许执行一次';
      return;
    }
    const i=graph.nodes.length;
    const node={id:nextId(),action,label,x:Math.round(x??(45+(i%4)*195)),y:Math.round(y??(50+Math.floor(i/4)*120))};
    if(args)node.args={...args};
    node.x=Math.max(8,Math.min(7230,node.x));node.y=Math.max(8,Math.min(4030,node.y));
    graph.nodes.push(node);selected=node.id;selectedEdge=null;dirty();render();
  }
  function addWorker(item,x=null,y=null){
    if(busy)return;
    const actions=item.actions||[item.action];
    if(actions.length===1)return addNode(actions[0],item.label,x,y);
    if(!Array.isArray(actions)||actions.length+graph.nodes.length>36){notice.textContent='一次最多 36 个节点';return}
    if(actions.some(action=>!catalog.has(action)||(!repeatable(action)&&graph.nodes.some(n=>n.action===action)))){
      notice.textContent='组合 Worker 含已在流程中使用的动作';
      return;
    }
    const start=graph.nodes.length;
    const originX=Math.round(Math.max(8,Math.min(1300,x??(45+(start%4)*195))));
    const originY=Math.round(Math.max(8,Math.min(1250,y??(50+Math.floor(start/4)*120))));
    let previous=null;
    actions.forEach((action,i)=>{
      const node={id:nextId(),action,label:catalog.get(action).title,x:Math.min(7230,originX+i%4*195),y:Math.min(4030,originY+Math.floor(i/4)*120)};
      graph.nodes.push(node);
      if(previous){
        const edge={from:previous,to:node.id};
        if(item.rules?.[i-1])edge.when=item.rules[i-1];
        graph.edges.push(edge);
      }
      previous=node.id;selected=node.id;
    });
    dirty();render();
  }
  function renderPalette(){
    list.replaceChildren();
    const query=search.value.trim().toLowerCase();
    const groups=[...byGroup,['场景组合',recipes],['自定义 Worker',Object.values(custom)]];
    for(const [title,items] of groups){
      if(category.value&&category.value!==title)continue;
      const filtered=items.filter(item=>[title,item.label,item.description,aliases[item.action],...(item.actions||[item.action])].join(' ').toLowerCase().includes(query));
      if(!filtered.length)continue;
      add(list,'h5','',title);
      for(const item of filtered){
        const row=btn('',()=>addWorker(item),'flowPaletteItem',actionIcons[item.action]||'Layers');
        const caption=add(row,'span','',item.label);
        caption.title=item.label;
        if(item.actions?.length>1)add(row,'small','flowWorkerCount',item.actions.length+'步');
        row.draggable=true;
        row.title=item.description||item.actions?.map(k=>catalog.get(k)?.title).join(' → ')||'点击添加';
        row.setAttribute('aria-label',item.label);
        row.ondragstart=e=>{e.dataTransfer.effectAllowed='copy';e.dataTransfer.setData('text/plain',JSON.stringify(item))};
        if((item.actions||[item.action]).some(a=>!repeatable(a)&&graph.nodes.some(n=>n.action===a)))row.classList.add('used');
        list.append(row);
      }
    }
    if(!list.childElementCount)add(list,'p','flowMuted',query?'没有匹配项，试试「连接」或「报表」':'还没有自定义 Worker');
  }
  function point(event){
    const bound=world.getBoundingClientRect();
    return {x:event.clientX-bound.left,y:event.clientY-bound.top};
  }
  scroll.ondragover=e=>{e.preventDefault();e.dataTransfer.dropEffect='copy'};
  scroll.ondrop=e=>{
    e.preventDefault();
    try{
      const item=JSON.parse(e.dataTransfer.getData('text/plain'));
      const at=point(e);addWorker(item,at.x-DEFAULT_WIDTH/2,at.y-DEFAULT_HEIGHT/2);
    }catch{}
  };

  function pathBetween(a,b){
    const x1=a.x+DEFAULT_WIDTH,y1=a.y+DEFAULT_HEIGHT/2;
    const x2=b.x,y2=b.y+DEFAULT_HEIGHT/2;
    if(x2<x1&&Math.abs(y2-y1)>=90){
      const mid=(y1+y2)/2, right=x1+19, left=Math.max(3,x2-19), dy=Math.sign(y2-y1)*9;
      return `M ${x1} ${y1} Q ${right} ${y1} ${right} ${y1+dy} V ${mid-dy} Q ${right} ${mid} ${right-10} ${mid} H ${left+10} Q ${left} ${mid} ${left} ${mid+dy} V ${y2-dy} Q ${left} ${y2} ${x2} ${y2}`;
    }
    const bend = Math.max(10,Math.min(42,Math.abs(x2-x1)*.5));
    return 'M '+x1+' '+y1+' C '+(x1+bend)+' '+y1+' '+(x2-bend)+' '+y2+' '+x2+' '+y2;
  }
  function path(d,cls){
    const p=document.createElementNS(svg.namespaceURI,'path');p.setAttribute('d',d);p.setAttribute('class',cls);svg.append(p);return p;
  }
  function drawWires(){
    svg.replaceChildren();
    for(const edge of graph.edges){
      const a=nodeById(edge.from),b=nodeById(edge.to);
      if(!a||!b)continue;
      const d=pathBetween(a,b);
      path(d,'flowWire'+(edge.when?' conditional':'')+(selectedEdge===edge?' selected':''));
      const hit=path(d,'flowWireHit');
      hit.onclick=e=>{e.stopPropagation();selected=null;selectedEdge=edge;render()};
      const tip=document.createElementNS(svg.namespaceURI,'circle');
      tip.setAttribute('cx',b.x);tip.setAttribute('cy',b.y+DEFAULT_HEIGHT/2);
      tip.setAttribute('r','3');tip.setAttribute('class','flowWireTip');svg.append(tip);
    }
    if(connecting){
      const a=nodeById(connecting.from);
      if(a&&connecting.point){
        const p=connecting.point,x=a.x+DEFAULT_WIDTH,y=a.y+DEFAULT_HEIGHT/2,bend=Math.max(30,Math.abs(p.x-x)*.5);
        path('M '+x+' '+y+' C '+(x+bend)+' '+y+' '+(p.x-bend)+' '+p.y+' '+p.x+' '+p.y,'flowWire preview');
      }
    }
  }
  function connect(from,to){
    if(busy||!from||!to||from===to||!nodeById(from)||!nodeById(to))return;
    if(graph.edges.some(edge=>edge.from===from&&edge.to===to)){connecting=null;drawWires();return}
    graph.edges.push({from,to});connecting=null;selectedEdge=null;dirty();render();
  }
  function removeNode(id){
    graph.nodes=graph.nodes.filter(n=>n.id!==id);
    graph.edges=graph.edges.filter(e=>e.from!==id&&e.to!==id);
    selected=graph.nodes[0]?.id||null;selectedEdge=null;connecting=null;dirty();render();
  }
  function bindNode(element,node){
    element.onpointerdown=e=>{
      if(busy||e.button!==0||e.target.closest('.flowPort'))return;
      e.preventDefault();selected=node.id;selectedEdge=null;
      const at=point(e);drag={id:node.id,dx:at.x-node.x,dy:at.y-node.y,changed:false};
      element.setPointerCapture(e.pointerId);highlight();renderInspector();
    };
    element.onpointermove=e=>{
      if(!drag||drag.id!==node.id)return;
      const at=point(e),x=Math.round(Math.max(8,Math.min(7230,at.x-drag.dx))),y=Math.round(Math.max(8,Math.min(4030,at.y-drag.dy)));
      if(x!==node.x||y!==node.y){drag.changed=true;node.x=x;node.y=y;element.style.left=x+'px';element.style.top=y+'px';drawWires()}
    };
    element.onpointerup=()=>{if(drag?.changed)dirty();drag=null;sizeWorld();renderInspector()};
    element.onpointercancel=()=>{if(drag?.changed)dirty();drag=null;sizeWorld()};
    element.onkeydown=e=>{
      if(busy||e.target.closest('.flowPort'))return;
      if(e.key==='Enter'){selected=node.id;selectedEdge=null;highlight();renderInspector()}
      const move={ArrowLeft:[-10,0],ArrowRight:[10,0],ArrowUp:[0,-10],ArrowDown:[0,10]}[e.key];
      if(move){e.preventDefault();node.x=Math.max(8,Math.min(7230,node.x+move[0]));node.y=Math.max(8,Math.min(4030,node.y+move[1]));dirty();render();layer.querySelector('[data-id="'+node.id+'"]').focus()}
    };
  }
  function sizeWorld(){
    const x=Math.max(800,scroll.clientWidth,...graph.nodes.map(n=>n.x+DEFAULT_WIDTH+32));
    const y=Math.max(440,scroll.clientHeight,...graph.nodes.map(n=>n.y+DEFAULT_HEIGHT+40));
    world.style.width=x+'px';world.style.height=y+'px';
    svg.setAttribute('width',String(x));svg.setAttribute('height',String(y));
  }
  function renderNodes(){
    layer.replaceChildren();empty.hidden=!!graph.nodes.length;
    sizeWorld();
    for(const node of graph.nodes){
      const n=add(layer,'div','flowNode'+(selected===node.id?' selected':''));
      n.dataset.id=node.id;n.tabIndex=0;n.role='group';n.setAttribute('aria-label',node.label);
      n.style.left=node.x+'px';n.style.top=node.y+'px';
      const glyph=add(n,'span','flowNodeIcon');glyph.innerHTML=icon(actionIcons[node.action]||'Terminal');
      const text=add(n,'div','flowNodeLabel');
      add(text,'strong','',node.label);
      const option=catalog.get(node.action).option;
      if(option)add(text,'small','',(option.choices.find(([v])=>v===node.args?.[option.key])||option.choices[0])[1]);
      else if(node.label!==catalog.get(node.action).title)add(text,'small','',catalog.get(node.action).title);
      const conditional=graph.edges.filter(e=>e.to===node.id&&e.when);
      if(conditional.length){
        const condition=conditional.map(e=>catalog.get(nodeById(e.from).action).rules[e.when]).join(' 且 ');
        add(n,'span','flowRuleBadge',condition).title=condition;
      }
      const input=btn('',()=>{if(connecting)connect(connecting.from,node.id)},'flowPort in');
      input.dataset.node=node.id;input.setAttribute('aria-label','连接到 '+node.label);n.append(input);
      let linkedByDrag=false;
      const output=btn('',()=>{
        if(linkedByDrag){linkedByDrag=false;return}
        connecting={from:node.id,point:{x:node.x+DEFAULT_WIDTH+35,y:node.y+DEFAULT_HEIGHT/2}};
        notice.textContent='选择目标节点的输入端';drawWires()
      },'flowPort out');
      output.dataset.node=node.id;output.setAttribute('aria-label','从 '+node.label+' 建立连接');n.append(output);
      output.onpointerdown=e=>{
        e.stopPropagation();linkedByDrag=false;output.setPointerCapture(e.pointerId);
        connecting={from:node.id,point:point(e)};drawWires();
      };
      output.onpointermove=e=>{if(connecting?.from===node.id&&e.buttons){connecting.point=point(e);drawWires()}};
      output.onpointerup=e=>{
        const target=document.elementFromPoint(e.clientX,e.clientY)?.closest('.flowPort.in');
        if(target){linkedByDrag=true;e.preventDefault();connect(node.id,target.dataset.node)}
      };
      bindNode(n,node);
    }
    drawWires();
  }
  function highlight(){
    layer.querySelectorAll('.flowNode').forEach(n=>n.classList.toggle('selected',n.dataset.id===selected));
    drawWires();
  }
  function rulePicker(edge){
    const parent=nodeById(edge.from);
    const rules=catalog.get(parent.action)?.rules;
    if(!options.branching||!rules||!Object.keys(rules).length)return;
    const wrapper=add(property,'label','flowOption','执行条件');
    const select=add(wrapper,'select');
    select.setAttribute('aria-label',parent.label+' 的执行条件');
    select.add(new Option('前置步骤完成后执行',''));
    for(const [key,label] of Object.entries(rules))select.add(new Option('仅当'+label,key));
    select.value=edge.when||'';
    select.onchange=()=>{
      if(select.value)edge.when=select.value;else delete edge.when;
      dirty();renderNodes();
    };
  }
  function renderInspector(){
    property.replaceChildren();
    if(selectedEdge){
      add(property,'b','','连接');
      add(property,'p','',nodeById(selectedEdge.from)?.label+' → '+nodeById(selectedEdge.to)?.label);
      rulePicker(selectedEdge);
      property.append(btn('删除连接',()=>{graph.edges=graph.edges.filter(e=>e!==selectedEdge);selectedEdge=null;dirty();render()},'flowDelete'));
      return;
    }
    const node=nodeById(selected);
    if(!node){add(property,'p','flowMuted','选择一个节点或连线');return}
    const label=add(property,'label','','名称');
    const input=add(label,'input');input.value=node.label;input.maxLength=32;
    input.onchange=()=>{const value=input.value.trim();if(value){node.label=value;dirty();render()}else input.value=node.label};
    add(property,'div','flowPropertyLabel','执行类型');
    const meta=catalog.get(node.action);
    add(property,'strong','',meta.title);
    const describe=add(property,'p','flowDescription',meta.description||'');
    const option=meta.option;
    if(option){
      const field=add(property,'label','flowOption',option.label);
      const choice=add(field,'select');
      for(const [value,title] of option.choices)choice.add(new Option(title,String(value)));
      choice.value=String(node.args?.[option.key]??option.choices[0][0]);
      const explain=()=>{
        const target=option.choices[choice.selectedIndex][1];
        describe.textContent={
          probe:'从服务器本机请求'+target+'，记录状态和响应时间。',
          latency:'从本机连续请求'+target+' 5 次，统计成功数、中位数和最慢值。',
          traffic:'汇总最近 '+target+' 的已采集请求、4xx 和 5xx。',
          trend:'对比相邻两个 '+target+' 时段的流量和 5xx。',
          slo:'用最近 5 分钟已有采样与 '+target+' 上限比较。无请求时不判达标。',
          query:'按页面统计离线日志，显示'+target+'最多的五项。'
        }[node.action]||meta.description;
      };
      explain();
      choice.onchange=()=>{
        const value=option.choices[choice.selectedIndex][0];
        node.args={[option.key]:value};explain();dirty();renderNodes();
      };
    }
    add(property,'div','flowPropertyLabel','前置节点');
    const inputs=graph.edges.filter(e=>e.to===node.id);
    if(!inputs.length)add(property,'p','flowMuted','无。连接前置节点后可按其结果设置条件。');
    if(inputs.length>1)add(property,'p','flowMuted','所有前置条件同时满足才执行。');
    for(const edge of inputs){
      const line=add(property,'div','flowDependency');
      add(line,'span','',nodeById(edge.from)?.label||edge.from);
      line.append(btn('×',()=>{graph.edges=graph.edges.filter(e=>e!==edge);dirty();render()},'flowRemoveEdge'));
      rulePicker(edge);
    }
    if(repeatable(node.action)){
      property.append(btn('复制为下一步',()=>{
        const before=graph.nodes.length;
        const nextX=node.x+195;
        const wrap=nextX+DEFAULT_WIDTH>Math.max(scroll.clientWidth,810);
        addNode(node.action,node.label,wrap?45:nextX,wrap?node.y+120:node.y,node.args);
        if(graph.nodes.length>before)connect(node.id,selected);
      },'flowCopy'));
    }
    property.append(btn('删除节点',()=>removeNode(node.id),'flowDelete'));
  }
  function render(){
    counts.textContent=graph.nodes.length+' 节点 · '+graph.edges.length+' 连线';
    renderPalette();renderNodes();renderInspector();setBusy(busy);
  }
  async function validate(){
    if(busy||!graph.nodes.length)return;
    setBusy(true);
    try{
      const result=await api('automation',{action:'graph-preview',graph});
      graph=result.graph;selectedEdge=null;validated=result;
      notice.textContent='已校验 · '+result.steps.map(step=>step.title).join(' → ');
      render();
    }catch(error){validated=null;notice.textContent=error.message}
    finally{setBusy(false)}
  }
  async function saveFlow(){
    if(!name.value.trim()){name.focus();notice.textContent='请输入工作流名称';return}
    if(busy)return;setBusy(true);
    try{
      const result=await api('automation',{action:'save-flow',name:name.value.trim(),graph});
      graph=result.graph;selectedEdge=null;flows=result.flows;validated=null;
      selectTemplates();saved.value=name.value.trim();
      notice.textContent='工作流已保存';render();
    }catch(error){notice.textContent=error.message}
    finally{setBusy(false)}
  }
  world.onclick=e=>{if(e.target===world||e.target===svg||e.target===layer||e.target===empty){selected=null;selectedEdge=null;connecting=null;highlight();renderInspector()}};
  selectTemplates();render();
  return {dispose:()=>{disposed=true;root.remove()}};
};
