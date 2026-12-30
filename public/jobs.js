'use strict';
let jobData=null,jobFilter='all',jobDetail=null,jobBusy=false;
const needsDecision=t=>t.status==='approval'||t.status==='review';
const activeJob=t=>['queued','planning','collecting','writing','checking','sending'].includes(t.status);
const templateTasks=[
  '联网调研 Obsidian 和 Joplin，比较离线使用、同步、数据导出，整理成一份附来源的简短报告。',
  '用沙箱计算并核对 16、25、39、60 的合计与平均值，给我一张结果表。',
  '请把我附上的文档整理为 Markdown，分别列出结论、待确认事项和下一步，不添加原文没有的信息。'
];
for(const btn of $('examplesJobs').querySelectorAll('button'))btn.onclick=()=>{$('jobPrompt').value=templateTasks[Number(btn.dataset.eg)];$('jobPrompt').focus()};
$('jobFile').onchange=()=>text('fileHint',$('jobFile').value?'本任务只会读取该文件前 4200 字，关闭对外查询。':'任务默认不带入聊天记录、人物和记忆。');
function jobSummary(data){
  jobData=data;
  const pending=data.jobs.filter(needsDecision).length,active=data.jobs.filter(activeJob).length;
  text('jobCount',pending?pending+' 待确认':active?active+' 在进行':data.worker?'空闲':'检查连接');
  $('jobCount').parentElement.classList.toggle('attention',pending>0);
  text('workerLight',data.worker?'沙箱就绪':'暂时离线');$('workerLight').classList.toggle('wheat',!data.worker);
  text('busyCount',data.busy+' / '+data.capacity+' 正在执行');
  if(!$('jobForm').dataset.saving)$('startJob').disabled=!data.worker;
}
function jobAction(label,doIt,style='link'){
  return actionButton(label,async()=>{await doIt();await loadJobs(false);},style);
}
function controlsFor(t,detail=false){
  const ops=el('div','','itemOps');
  if(!detail)ops.append(actionButton('查看详情',async()=>{jobDetail=t.id;await detailJob(t.id)},'button'));
  if(t.canCancel)ops.append(jobAction(needsDecision(t)?(t.status==='review'?'仅自己保留':'拒绝'):'取消任务',async()=>{
    if(!confirm('确定停止 #'+t.id+' 的后续处理？'))return;
    await api('jobs',{action:'cancel',id:t.id});finishDialog();jobDetail=null;toast('已停止后续处理');
  },'link danger'));
  if(t.canRetry)ops.append(jobAction('重试',async()=>{await api('jobs',{action:'retry',id:t.id});finishDialog();jobDetail=null;toast('已提交新任务')}));
  if(detail&&!t.canCancel&&t.status!=='sending')ops.append(jobAction('删除记录',async()=>{
    if(!confirm('删除任务内容和运行记录？工作台中另存的文件会保留。'))return;
    await api('jobs',{action:'drop',id:t.id});finishDialog();jobDetail=null;toast('已删除');
  },'link danger'));
  return ops;
}
function jobCard(t){
  const row=el('section','','jobRow'),head=el('div','','between'),body=el('div','','jobBody');
  const id=el('span','#'+t.id,'jobId'),tag=el('span',t.label,'tag'+(needsDecision(t)||['failed','uncertain','interrupted'].includes(t.status)?' wheat':''));
  head.append(id,tag);body.append(el('h3',t.summary),el('p',t.source+' · '+fmtDate(t.created),'small'));
  if(t.code)body.append(el('p',t.code,'jobReason'));
  if(needsDecision(t))body.append(el('p',t.status==='approval'?'在绑定私聊中批准本次执行。':'先在私聊预览，再决定是否发布。','reviewHint'));
  row.append(head,body,controlsFor(t));return row;
}
function renderJobs(){
  const items=jobData.jobs.filter(t=>jobFilter==='all'||(jobFilter==='pending'?needsDecision(t):jobFilter==='active'?activeJob(t):!activeJob(t)&&!needsDecision(t)));
  const list=$('queueList');list.replaceChildren();
  if(!items.length){
    const empty=el('div','','queueEmpty');
    empty.append(picture('yes'),el('h3',jobFilter==='all'?'后台准备好了':'这里暂时没有任务'),el('p',jobFilter==='all'?'可以在本页提交，或在微信私聊里说「后台任务」加上要求。':'完成、取消和审批状态会在这里更新。','small'));
    list.append(empty);
  }else for(const t of items)list.append(jobCard(t));
}
async function detailJob(id,refresh=false){
  const t=await api('jobs',{action:'detail',id});if(jobDetail!==id||refresh&&!$('studioDialog').open)return;
  const body=popup('任务 #'+t.id);
  const row=el('div','','between jobDetailLine');row.append(el('strong',t.source),el('span',t.label,'tag'));body.append(row);
  body.append(el('p',t.prompt,'noteText'),el('p','允许范围 · '+t.capabilities,'small'));
  if(t.attached)body.append(el('p','包含指定的私人工作文件，外部网络查询已关闭。','small'));
  if(t.notifyState==='unconfirmed')body.append(el('p','微信通知未确认送达，请在私聊发「待审批」或「任务结果 '+id+'」。','reviewHint'));
  if(needsDecision(t))body.append(el('p','请在本人私聊里发「任务进度 '+t.id+'」取单次确认指令。'+fmtDate(t.until)+' 截止。','reviewHint'));
  const line=el('div','','timeline');
  for(const step of t.events){const item=el('div');item.append(el('span',fmtDate(step.at)),el('b',jobData.stages[step.status]));line.append(item);}
  body.append(line,el('p','模型调用 '+t.modelCalls+' 次 · 查询 '+t.reads+' 次'+(t.computed===true?' · 沙箱计算成功':t.computed===false?' · 未取得计算结果':''),'small'));
  if(t.code)body.append(el('p',t.code,'jobReason'));
  if(t.preview&&t.origin==='group'&&t.status==='review'){body.append(el('h3','待发回原群的完整文字'),el('pre',t.preview,'noteText reviewOutput'));}
  if(t.output&&!(t.output===t.preview&&t.status==='review')){
    body.append(el('h3','任务结果'),el('pre',t.output,'noteText'));
    const link=el('a','下载结果','button');const u=URL.createObjectURL(new Blob([t.output],{type:'text/markdown;charset=utf-8'}));link.href=u;link.download='小鲸任务-'+t.id+'.md';
    $('studioDialog').addEventListener('close',()=>URL.revokeObjectURL(u),{once:true});body.append(link);
  }
  if(t.sources?.length){const refs=el('div','','sourceList');refs.append(el('h3','核对来源'));for(const url of t.sources){
    if(!/^https:\/\//.test(url))continue;const link=el('a',url);link.href=url;link.target='_blank';link.rel='noopener noreferrer';refs.append(link);
  }body.append(refs);}
  body.append(controlsFor(t,true));
}
$('studioDialog').addEventListener('close',()=>{jobDetail=null;});
async function loadJobs(withFiles=true){
  if(!authenticated||jobBusy)return;
  jobBusy=true;
  try{
    const d=await api('jobs');const old=jobData?.jobs.find(t=>t.id===jobDetail);
    jobSummary(d);if(!$('jobs').hidden)renderJobs();
    if(jobDetail&&old&&old.updated!==d.jobs.find(t=>t.id===jobDetail)?.updated)await detailJob(jobDetail,true);
    if(withFiles&&!$('jobs').hidden){
      const s=await api('desk'),select=$('jobFile'),previous=select.value;
      select.replaceChildren(new Option('不附加文件',''),...s.files.map(v=>new Option(v.filename+' · '+fmtDate(v.created),v.id)));
      if(s.files.some(v=>v.id===previous))select.value=previous;select.onchange();
    }
  }finally{jobBusy=false;}
}
handle('jobForm','submit',async()=>{
  const f=$('jobForm');f.dataset.saving='1';
  try{
    const t=await api('jobs',{action:'create',prompt:$('jobPrompt').value,file:$('jobFile').value,review:$('jobReview').checked,notify:$('jobNotify').checked});
    f.reset();$('jobFile').onchange();jobFilter='all';toast('已派发 #'+t.id+'，可以继续聊天。');
    for(const b of document.querySelectorAll('[data-job-filter]'))b.classList.toggle('chosen',b.dataset.jobFilter==='all');
    await loadJobs(false);
  }finally{delete f.dataset.saving;}
});
handle('jobsRefresh','click',async()=>{await loadJobs();toast('任务状态已刷新');});
for(const b of document.querySelectorAll('[data-job-filter]'))b.onclick=()=>{
  for(const k of document.querySelectorAll('[data-job-filter]'))k.classList.toggle('chosen',b===k);
  jobFilter=b.dataset.jobFilter;if(jobData)renderJobs();
};
setInterval(()=>{if(authenticated&&!document.hidden&&(!$('jobs').hidden||!$('home').hidden&&jobData?.busy))loadJobs(false).catch(()=>{});},5000);
