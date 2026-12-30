'use strict';
const el=(type,content='',className='')=>{const e=document.createElement(type);if(className)e.className=className;if(content)e.textContent=content;return e;};
const actionButton=(label,request,style='link')=>{
  const e=el('button',label,style);e.type='button';
  e.onclick=async()=>{e.disabled=true;try{await request()}catch(error){if($('studioDialog').open)text('studioError',error.message);else toast(error.message)}finally{e.disabled=false;}};
  return e;
};
const fmtDate=value=>value?new Date(value).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai',month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit',hour12:false}):'';
const faceUrl=id=>'/pond/faces/'+encodeURIComponent(id)+'.png';
function picture(id){const e=el('img');e.alt='';e.src=faceUrl(id);e.loading='lazy';e.decoding='async';return e;}
function popup(title){
  text('dialogTitle',title);text('studioError','');const area=$('dialogContent');area.replaceChildren();
  if(!$('studioDialog').open)$('studioDialog').showModal();return area;
}
$('studioClose').onclick=()=>$('studioDialog').close();
const finishDialog=()=>{if($('studioDialog').open)$('studioDialog').close();};
const states={active:'生效中',archived:'已归档',pending:'待确认',done:'已完成'};
const sources={chat:'来自私聊',panel:'手动录入',auto:'自动记录',manual:'手动保存',proposal:'助手提议',tool:'工具保存'};
let activeRoles, draftId='custom',roleChanged=false,labHistory=[],memMode='person',records,toolData,workspace;
const inputs={name:'name',core:'bio',voice:'voice',judgment:'judgment',warmth:'warmth',samples:'samples'};
function heading(data){
  records=data;
  text('peopleCount',data.counts.people+' 人');text('pendingCount',data.counts.pending+' 条');
  text('taskCount',data.counts.tasks+' 项');text('memoryCount',data.counts.facts+' 条长期记忆');
  $('pendingGo').classList.toggle('attention',data.counts.pending>0);
}
function summaryTools(d){
  toolData=d;
  const count=d.plugins.filter(k=>d.settings[k.id]).reduce((n,k)=>n+k.tools.filter(t=>!d.settings.disabled.includes(t.id)).length,0);
  text('toolCount',count+' 项可用');
}
function titleRole(d){
  const title=d.library.find(r=>r.id===d.active.id)?.title||'自定义';
  text('activeRole',title.replace(/^小鲸 · /,''));
}
async function loadSummary(){
  void loadJobs(false).catch(()=>text('jobCount','暂不可用'));
  const [counts,tools,roles,publicCards]=await Promise.all([api('records'),api('tools'),api('roles'),api('library')]);
  heading(counts);summaryTools(tools);titleRole(roles);
  if(!roleChanged)activeRoles=roles;
  if(!$('roomPreset').options.length)$('roomPreset').replaceChildren(...publicCards.map(r=>new Option(r.title,r.id)));
}
async function openStudioView(v){
  if(v==='home'){await loadSummary();return;}
  if(v==='persona'){
    activeRoles=await api('roles');drawLibrary();
    if(!roleChanged)draft(activeRoles.active,'当前私聊人设',true);
  }
  if(v==='memory')await loadRecords();
  if(v==='desk')await loadDesk();
  if(v==='tools'){summaryTools(await api('tools'));drawKits();}
}
for(const button of document.querySelectorAll('[data-go]'))button.onclick=()=>{
  if(button.dataset.go==='memory')memMode=button.id==='pendingGo'?'pending':'person';
  document.querySelector('[data-view="'+button.dataset.go+'"]').click();
};
function draft(c,title,live=false){
  draftId=c.id||'custom';for(const [field,id] of Object.entries(inputs))$(id).value=c[field]||'';
  text('roleLabel',title);text('draftStatus',live?'使用中':'仅预览');
  roleChanged=!live;resetLab();highlightCard();
}
handle('importPersona','click',()=>{
  const area=popup('导入人设');
  area.append(el('p','接受小鲸、MaiBot、AstrBot 和常见 V2 / V3 人物卡的文本字段，也能直接粘贴设定。只加载草稿，不导入工具权限、记忆和对话日志。','small'));
  const file=el('input');file.type='file';file.accept='.json,.md,.txt';file.setAttribute('aria-label','选择人设文件');
  area.append(file);
  const input=inputRow(area,'设定正文或 JSON','',21000,8);
  file.onchange=async()=>{const f=file.files[0];if(!f)return;if(f.size>85000){text('studioError','文件太大，请选择短一些的设定。');return;}input.value=await f.text();};
  area.append(actionButton('载入草稿',async()=>{
    const v=await api('roles',{action:'import',value:input.value});draft(v.card,'导入的人设');finishDialog();toast('仅预览，当前使用的人设没有变化');
  },'main'));
});
handle('exportPersona','click',()=>{
  const data={format:'xiaojing.persona',version:1,character:readDraft()};
  const url=URL.createObjectURL(new Blob([JSON.stringify(data,null,2)],{type:'application/json'}));
  const a=el('a');a.href=url;a.download='xiaojing-persona.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),3000);
});
function readDraft(){
  const c={id:draftId};for(const [field,id] of Object.entries(inputs))c[field]=$(id).value.trim();
  return c;
}
function highlightCard(){
  for(const e of document.querySelectorAll('.roleChoice')){e.classList.toggle('chosen',e.dataset.key===draftId);e.setAttribute('aria-pressed',String(e.dataset.key===draftId));}
}
function resetLab(){labHistory=[];$('labChat').replaceChildren();}
function drawLibrary(){
  const box=$('templates'),saved=$('savedRoles');box.replaceChildren();saved.replaceChildren();
  for(const v of activeRoles.library){
    const b=actionButton('',()=>draft(v.card,v.title),'roleChoice');b.dataset.key=v.id;
    const msg=el('span');msg.append(el('b',v.title),el('small',v.summary));b.append(picture(v.face),msg);box.append(b);
  }
  if(activeRoles.saved.length)saved.append(el('h3','我的设定'));
  for(const v of activeRoles.saved){
    const row=el('div','','between');row.append(actionButton(v.title,()=>draft(v.card,v.title)),actionButton('移除',async()=>{
      if(!confirm('移除保存的这份人设？正在使用的版本不受影响。'))return;
      activeRoles=await api('roles',{action:'remove',id:v.id});drawLibrary();
    },'link danger'));saved.append(row);
  }
  highlightCard();
}
$('personal').oninput=e=>{
  roleChanged=true;draftId='custom';highlightCard();text('draftStatus','尚未应用');resetLab();
};
handle('personal','submit',async()=>{
  const b=readDraft();activeRoles=await api('roles',{action:'apply',card:b});
  config=(await api('settings')).config;titleRole(activeRoles);drawLibrary();draft(activeRoles.active,'当前私聊人设',true);
  if(lastStatus)paintStatus(lastStatus);toast('已应用到私聊，原有记忆保留。');
});
handle('saveCopy','click',()=>{
  const area=popup('另存人设');const title=el('input');title.maxLength=35;title.placeholder='例如，工作日的小鲸';
  const submit=actionButton('保存副本',async()=>{activeRoles=await api('roles',{action:'keep',card:readDraft(),title:title.value});
    drawLibrary();finishDialog();toast('已加入人设库，当前人设未改变。');},'main');
  area.append(el('p','副本会保存在你的私人资料中。'),title,submit);title.focus();
});
handle('roleVersions','click',async()=>{
  activeRoles=await api('roles');const area=popup('人设历史');
  area.append(el('p','保留最近 15 个版本。点击预览可以先试聊，恢复会立即更换私聊人设。','small'));
  if(!activeRoles.history.length)area.append(el('p','首次改动后，上一版会留在这里。','empty'));
  for(const version of activeRoles.history){
    const box=el('div','','logRow'),controls=el('div','','itemOps');
    controls.append(actionButton('预览',()=>{draft(version.card,'历史人设');finishDialog();}),actionButton('恢复',async()=>{
      if(!confirm('恢复这一版私聊人设？当前人设仍会保存在历史中。'))return;
      activeRoles=await api('roles',{action:'restore',id:version.id});config=(await api('settings')).config;
      drawLibrary();draft(activeRoles.active,'当前私聊人设',true);titleRole(activeRoles);finishDialog();toast('已恢复');
    },'button'));
    box.append(el('b',version.card.name+' · '+fmtDate(version.at)),el('p',version.card.core.slice(0,145)),controls);area.append(box);
  }
});
$('resetLab').onclick=resetLab;
for(const b of $('scenarios').querySelectorAll('button'))b.onclick=()=>{$('labText').value=b.textContent;$('labText').focus();};
handle('labForm','submit',async()=>{
  const q=$('labText').value.trim();if(!q)return;
  const lab=$('labChat'),c=readDraft(),history=labHistory;
  const bubble=el('p',q,'bubble user'),result=el('p','正在试聊…','bubble');
  lab.append(bubble,result);$('labText').value='';lab.scrollTop=lab.scrollHeight;
  try{
    const data=await api('test',{text:q,card:c,history});if(history!==labHistory)return;
    result.textContent=data.reply;history.push({q,a:data.reply});while(history.length>4)history.shift();
    while(lab.children.length>12)lab.firstElementChild.remove();
  }catch(e){result.textContent=e.message;}
  lab.scrollTop=lab.scrollHeight;
});
function inputRow(area,label,value='',max=140,rows=0){
  const block=el('label',label),field=el(rows?'textarea':'input');if(rows)field.rows=rows;
  field.value=value||'';field.maxLength=max;block.append(field);area.append(block);return field;
}
const readableKind=kind=>({task:'待办',person:'人物',note:'笔记',file:'工作文档',fact:'记忆'})[kind];
function editItem(kind,item=null){
  const area=popup((item?'编辑':'新建')+readableKind(kind)),f=el('form');area.append(f);
  const name=inputRow(f,kind==='person'?'姓名或代称':'标题',item?.title,kind==='person'?32:kind==='file'?60:140);name.required=true;
  let relation;if(kind==='person')relation=inputRow(f,'和我的关系',item?.relation,64);
  const content=inputRow(f,({person:'习惯、偏好和相处时要留意的事',task:'时间和备注',note:'正文',file:'Markdown 正文'})[kind],item?.body,kind==='file'?11000:kind==='note'?6000:900,kind==='file'?10:5);
  if(kind==='person')f.append(el('p','只在私聊里使用。即使群友同名，也不会关联到这份档案。','small'));
  if(kind==='task')f.append(el('p','这是待办清单。置顶后，日常问候可以提及它。','small'));
  const submit=el('button',kind==='file'?'保存到工作区':item?.state==='pending'?'保存并确认':'保存','main');f.append(submit);
  f.onsubmit=async e=>{
    e.preventDefault();submit.disabled=true;
    try{
      if(kind==='file'){await api('desk',{action:'write',title:name.value,body:content.value});await loadDesk();}
      else{
        const payload={kind,title:name.value,body:content.value,relation:relation?.value||'',...(item?{id:item.id}:{})};
        if(item?.state==='pending')payload.state='active';
        heading(await api('records',{action:'put',item:payload}));
        if(kind==='person'){memMode='person';drawMemory();}else drawDesk();
      }
      finishDialog();toast('已保存');
    }catch(err){text('studioError',err.message);}
    finally{submit.disabled=false;}
  };name.focus();
}
function isFact(r){return Object.hasOwn(r,'txt')}
function entry(r){
  const row=el('div','','recordRow'),head=el('div','','recordHead'),meta=el('div','','metaLine'),ops=el('div','','itemOps');
  const fact=isFact(r),label=fact?'个人记忆':readableKind(r.kind);
  if(r.pin)head.append(el('span','置顶','tag'));
  head.append(el('strong',fact?r.txt:r.title));
  if(r.relation)head.append(el('span',r.relation,'tag sea'));
  if(r.state!=='active')head.append(el('span',states[r.state],'tag wheat'));
  row.append(head);if(!fact&&r.body)row.append(el('p',r.body.length>310?r.body.slice(0,310)+'…':r.body));
  const info=[label+' #'+r.id,sources[r.source||r.kind]||'手动保存',fmtDate(r.updated||r.stamp),r.uses?'使用 '+r.uses+' 次'+(r.lastUsed?' · 最近 '+fmtDate(r.lastUsed):''):'尚未使用'];
  meta.textContent=info.join(' · ');row.append(meta);
  const update=async patch=>{
    const body=fact?{action:'flags',id:r.id,...patch}:{action:'put',item:{id:r.id,...patch}};
    await recordAction(body);
  };
  if(r.state==='pending'){
    const same=records.list.filter(v=>v.kind==='person'&&r.kind==='person'&&v.state==='active'&&v.title.normalize('NFKC').toLowerCase()===r.title.normalize('NFKC').toLowerCase());
    if(same.length===1)ops.append(actionButton('比较并更新',()=>{
      const old=same[0],area=popup('核对同名人物');
      area.append(el('h3','原记录'),el('p',[old.title,old.relation,old.body].filter(Boolean).join(' · ')),el('h3','待确认的内容'),el('p',[r.title,r.relation,r.body].filter(Boolean).join(' · ')),
        el('p','更新时，新资料中非空的关系或备注会替换原来的对应字段。','small'),
        actionButton('用新信息更新',async()=>{await recordAction({action:'accept',id:r.id,replace:old.id});finishDialog()},'main'));
    },'button'));
    ops.append(actionButton(same.length?'另存为不同的人':'确认',()=>fact?update({state:'active'}):recordAction({action:'accept',id:r.id}),'button'));
  }
  if(r.kind==='task')ops.append(actionButton(r.state==='done'?'重新打开':'完成',()=>update({state:r.state==='done'?'active':'done'}),'button'));
  if(r.state==='active')ops.append(actionButton(r.pin?'取消置顶':'置顶',()=>update({pin:!r.pin})));
  if(r.state==='active'&&r.kind!=='task'||r.state==='archived')ops.append(actionButton(r.state==='archived'?'恢复':'归档',()=>update({state:r.state==='archived'?'active':'archived'})));
  ops.append(actionButton('编辑',()=>{
    if(fact){
      memMode='fact';drawMemory();editing=r.id;$('fact').value=r.txt;text('saveFact','保存修改');show('cancelEdit');$('fact').focus();
    }else editItem(r.kind,r);
  }));
  if(r.kind==='note'&&r.body)ops.append(actionButton('转成文件',()=>editItem('file',{title:r.title,body:r.body})));
  ops.append(actionButton('删除',async()=>{
    if(!confirm('删除这条'+label+'？删除后会清空本次私聊的近期上下文。'))return;
    if(fact){await api('forget',{id:r.id});await loadRecords();}else await recordAction({action:'drop',id:r.id});
    toast('已删除');
  },'link danger'));
  row.append(ops);return row;
}
async function recordAction(b){
  heading(await api('records',b));if(!$('memory').hidden)drawMemory();if(!$('desk').hidden)drawDesk();
}
const emptyState=(box,msg)=>box.append(el('p',msg,'empty'));
function drawMemory(){
  if(!records)return;
  const query=$('memSearch').value.trim().toLocaleLowerCase();
  const all=[...records.list,...records.facts];
  const filter=(e,mode)=>mode==='person'?e.kind==='person'&&e.state==='active':mode==='fact'?isFact(e)&&e.state==='active':e.state===mode;
  const rows=all.filter(r=>filter(r,memMode)&&[r.title,r.txt,r.body,r.relation].join(' ').toLowerCase().includes(query));
  const titles={person:'人物档案',fact:'我的记忆',pending:'等你确认',archived:'已归档'};
  for(const b of $('memFilters').querySelectorAll('button')){
    const mode=b.dataset.mode;b.classList.toggle('chosen',mode===memMode);
    b.textContent=({person:'人物',fact:'我的记忆',pending:'待确认',archived:'已归档'})[mode]+' '+all.filter(r=>filter(r,mode)).length;
  }
  text('memHeading',titles[memMode]);text('memTotal',rows.length+' 条');
  const area=$('memCards');area.replaceChildren();show('quickFact',memMode==='fact');
  if(!rows.length)emptyState(area,query?'没有匹配的记录。':({person:'在微信里告诉小鲸，谁对你重要，以及他们的习惯。',fact:'可以在这里添加记忆，也可以在微信里说「记住……」。',pending:'暂无需要你核对的记忆。',archived:'归档后不会被召回，需要时可以恢复。'})[memMode]);
  for(const row of rows)area.append(entry(row));
}
async function loadRecords(){heading(await api('records'));drawMemory();}
for(const b of $('memFilters').querySelectorAll('button'))b.onclick=()=>{memMode=b.dataset.mode;resetEdit();$('memSearch').value='';drawMemory();};
$('newPerson').onclick=()=>editItem('person');$('memSearch').oninput=drawMemory;
$('addTask').onclick=()=>editItem('task');$('addNote').onclick=()=>editItem('note');$('addFile').onclick=()=>editItem('file');
function drawDesk(){
  if(!workspace||!records)return;
  const m=$('metrics');m.replaceChildren();const v=workspace.metrics;
  if(v)for(const [label,val] of [['系统主机',v.处理器核数+' 核'],['最近 1 分钟负载',v.平均负载_1_5_15分钟[0]],['内存总量',v.内存总量GiB+' GiB'],['磁盘可用',v.所在磁盘可用GiB+' GiB'],['已运行',v.运行小时+' 小时']]){
    const cell=el('div');cell.append(el('small',label),el('b',String(val)));m.append(cell);
  }
  m.hidden=!v;
  for(const [id,kind,state,message] of [['taskList','task','active','目前没有待办。'],['doneList','task','done','还没有完成记录。'],['noteList','note','active','在微信说「记笔记」加上内容，或在这里添加。']]){
    const area=$(id);area.replaceChildren();const list=records.list.filter(r=>r.kind===kind&&r.state===state);
    if(!list.length)emptyState(area,message);else for(const r of list)area.append(entry(r));
  }
  const files=$('workFiles');files.replaceChildren();show('addFile',workspace.filesEnabled);
  if(!workspace.files.length)emptyState(files,workspace.filesEnabled?'新建一份 Markdown 文档，或请小鲸在私聊中帮你生成。':'文件工具已关闭。');
  for(const f of workspace.files){
    const row=el('div','','between fileRow'),left=el('div','','grow'),ops=el('div','','itemOps');
    left.append(el('strong',f.filename),el('p',fmtDate(f.created)+' · '+Math.max(1,Math.ceil(f.bytes/1024))+' KB','small'));
    const down=el('a','下载','button');down.href='/pond/api/download/'+f.id;down.download=f.filename;
    ops.append(actionButton('查看',async()=>{const v=await api('desk',{action:'read',id:f.id});popup(f.filename).append(el('pre',v.body,'noteText'));}),down,actionButton('删除',async()=>{
      if(!confirm('从工作目录删除「'+f.filename+'」？'))return;
      await api('desk',{action:'drop',id:f.id});await loadDesk();
    },'link danger'));
    row.append(left,ops);files.append(row);
  }
}
async function loadDesk(){
  const [items,space]=await Promise.all([api('records'),api('desk')]);heading(items);workspace=space;drawDesk();
}
handle('deskRefresh','click',async()=>{await loadDesk();toast('已刷新主机与工作台');});
function drawKits(){
  if(!toolData)return;
  const {plugins,settings,faces}=toolData;
  $('faceMode').value=settings.stickers;
  const grid=$('faceGrid');
  if(!grid.children.length)for(const f of faces){
    const cell=el('figure');cell.append(picture(f.id),el('figcaption',f.label));grid.append(cell);
  }
  const keyword=$('kitSearch').value.trim().toLowerCase(),kits=$('kits');kits.replaceChildren();
  const count=plugins.filter(p=>settings[p.id]).length;
  text('kitCount',count+' / '+plugins.length+' 组已启用');
  for(const p of plugins){
    if(![p.label,p.subtitle,p.access,...p.tools.map(t=>t.label+' '+t.id)].join(' ').toLowerCase().includes(keyword))continue;
    const box=el('article'),head=el('div','','between'),info=el('div');
    info.append(el('span',p.access,'tag'),el('h3',p.label));
    const toggle=el('label','','toggle'),e=el('input');e.type='checkbox';e.checked=settings[p.id];e.setAttribute('aria-label',p.label);toggle.append(e,el('i'));
    e.onchange=async()=>{const desired=e.checked;e.disabled=true;try{summaryTools(await api('tools',{[p.id]:desired}));toast(p.label+(desired?'已启用':'已关闭'));drawKits();}catch(err){e.checked=!desired;toast(err.message)}finally{e.disabled=false;}};
    head.append(info,toggle);box.append(head,el('p',p.subtitle));
    const detail=el('details'),list=el('div','','toolDetail');
    detail.append(el('summary',p.tools.filter(t=>!settings.disabled.includes(t.id)&&settings[p.id]).length+' / '+p.tools.length+' 项模型工具'));
    detail.open=!!keyword||toolOpen.has(p.id);
    detail.ontoggle=()=>{if(!detail.isConnected||keyword)return;if(detail.open)toolOpen.add(p.id);else toolOpen.delete(p.id)};
    for(const t of p.tools){
      const row=el('div','','between toolUnit'),box=el('input');box.type='checkbox';box.checked=!settings.disabled.includes(t.id);box.disabled=!settings[p.id];box.setAttribute('aria-label','允许'+t.label);
      box.onchange=async()=>{const desired=box.checked;box.disabled=true;try{summaryTools(await api('tools',{tool:{id:t.id,enabled:desired}}));toolOpen.add(p.id);drawKits();toast(t.label+(desired?'已允许':'已停用'));}catch(err){toast(err.message);drawKits()}};
      row.append(el('span',t.label+' · '+(t.network?'外部请求':t.write?'写入':t.group?'本地计算':'只读')),box);list.append(row);
    }
    detail.append(list);box.append(detail);kits.append(box);
  }
  if(!kits.children.length)emptyState(kits,'没有匹配的工具。');
}
const toolOpen=new Set();
$('kitSearch').oninput=drawKits;
handle('faceMode','change',async()=>{try{summaryTools(await api('tools',{stickers:$('faceMode').value}));toast('表情偏好已保存');}finally{$('faceMode').value=toolData.settings.stickers;}});
handle('auditShow','click',async()=>{
  summaryTools(await api('tools'));const area=popup('最近的工具调用');
  area.append(el('p','只记录时间、工具、结果和耗时，保留最近 60 条。不记录问题、参数和返回内容。','small'));
  const names=Object.fromEntries(toolData.plugins.flatMap(p=>p.tools.map(t=>[t.id,t.label])));names.sticker='微信表情图';names.document='微信文档';
  if(!toolData.audit.length)emptyState(area,'尚未调用工具。');
  for(const row of toolData.audit){
    const line=el('div','','between logRow');line.append(el('strong',names[row.id]||'未知工具'),el('small',fmtDate(row.at)+' · '+row.ms+' ms'),
      el('span',({ok:'成功',error:'失败',denied:'权限拒绝'})[row.status]||row.status,'tag'));area.append(line);
  }
});
