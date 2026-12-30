'use strict';
const groupApi=(action,body)=>api('groups/'+action,body);
let rooms=[], selected=null, dirty=false, watchPair, lastGroupState, openRequest=0, generation=0,scanSequence=0;
function paintGroupOverview(s={}){
  const ok=s.state==='online';
  const line=ok?'已登录 · '+s.active+' 个群正在回复':
    ({signed_out:'等待专用微信号登录',reconnecting:'小号正在重新连接',offline:'检查群聊服务中'})[s.state]||'正在检查群聊服务';
  text('roomSummary',line);
  $('roomSummary').closest('.row').classList.toggle('ready',ok);
  text('goGroups',ok?'管理群聊 →':'接入群聊 →');
}
function setGroupState(s){
  lastGroupState=s;paintGroupOverview(s);
  const on=s.state==='online';
  $('groupDot').classList.toggle('connected',on);
  text('groupState',on?'群聊账号已在线':({reconnecting:'小号正在重连',offline:'正在连接群聊服务'})[s.state]||'登录专用微信号');
  text('groupCaption',on?(s.ready?'群列表已同步':'正在同步联系人和群聊')+' · 已启用 '+s.enabled+' 个群 · 当前接收 '+s.active+' 个群':
    'Agent WeChat '+(s.version||'')+' · 好友和群聊共用小号。登录失效时请用原微信重新扫码。');
  show('connectGroup',!on);show('pauseGroups',on&&s.enabled>0);show('exitGroups',on||s.state==='reconnecting');
  show('groupGuide',!on);show('roomLayout',on);show('groupWarning',!on);
  text('groupError',s.problem||'');show('groupError',!!s.problem);
}
const errorGroup=e=>{text('groupError',e.message||'无法连接群聊服务');show('groupError');};
function markDirty(value){
  dirty=value;text('roomUnsaved',value?'有尚未保存的更改':'');
}
function drawList(){
  const q=$('groupSearch').value.trim().toLowerCase(),list=$('groupList');list.replaceChildren();
  const filtered=rooms.filter(r=>(r.name+' '+r.id.slice(0,6)).toLowerCase().includes(q));
  text('groupCount',filtered.length+' / '+rooms.length);
  for(const r of filtered){
    const a=document.createElement('button'),title=document.createElement('b'),hint=document.createElement('small'),signal=document.createElement('span');
    a.className='roomEntry'+(selected?.id===r.id?' chosen':'');title.textContent=r.name;
    signal.className='signal'+(r.active?' connected':'');
    const label=r.active?({mention:'仅 @ 和引用',follow:'连续对话',ambient:'主动接话'})[r.config.mode]:r.config.enabled?'等待同步':'未启用';
    hint.textContent='#'+r.id.slice(0,6)+' · '+label;
    a.append(signal,title,hint);a.setAttribute('aria-pressed',String(selected?.id===r.id));
    a.onclick=()=>{if(dirty&&!confirm('放弃本群未保存的更改？'))return;pickRoom(r);
      if(window.innerWidth<760)$('roomDetail').scrollIntoView({block:'start'});};
    list.append(a);
  }
  if(!filtered.length){const e=document.createElement('p');e.className='empty';e.textContent=q?'没有匹配的群。':'暂时没有同步到群聊。';list.append(e);}
}
function paintReceipt(r){
  const info=r.activity||'等待启用';
  text('roomInfo','#'+r.id.slice(0,6)+' · '+(r.active?'正在接收新消息':r.inList?'尚未接收消息':'暂未在微信列表中发现此群'));
  text('roomReceipt','微信已接受 '+r.delivered+' 条 · 今日已尝试 '+r.calls+' / '+r.config.cap+' 次 · '+info);
  text('roomFacts','查看成员记忆（'+r.count+'）');
  $('roomFacts').disabled=!r.config.sinceAt&&!r.count;
}
function roomOptions(){
  $('roomAuto').disabled=!$('roomLearn').checked;
  if($('roomAuto').disabled)$('roomAuto').checked=false;
  const mode=$('roomForm').elements.mode.value;
  for(const id of ['roomFollow','roomFrom','roomTo'])$(id).disabled=mode==='mention';
}
function pickRoom(r){
  selected=r;markDirty(false);show('roomDetail',!!r);show('roomEmpty',!r);drawList();if(!r)return;
  const c=r.config;text('roomName',r.name);
  $('roomPreset').value=c.voicePreset||'harbor';$('roomStyle').value=c.publicStyle||'';
  $('roomPublicTools').checked=!!c.publicTools;$('roomFaces').value=c.stickers||'off';
  $('roomJobs').checked=!!c.delegation;$('roomChanges').checked=!!c.changes;
  for(const [id,key]of Object.entries({roomEnabled:'enabled',roomLearn:'allowMemory',roomAuto:'automatic'}))$(id).checked=c[key];
  $('roomEnabled').disabled=!r.inList&&!c.enabled;
  for(const [id,key] of Object.entries({roomNick:'name',roomBio:'persona',roomNotes:'notes',roomCap:'cap',roomFollow:'followMinutes',roomFrom:'quietStart',roomTo:'quietEnd'}))$(id).value=c[key];
  $('roomForm').elements.mode.value=c.mode;paintReceipt(r);roomOptions();
}
async function openGroups(force=false){
  if(!authenticated||dirty&&!force)return;
  const seq=++openRequest;
  try{
    const [data,cards]=await Promise.all([groupApi('list'),api('library')]);
    $('roomPreset').replaceChildren(...cards.map(r=>new Option(r.title,r.id)));
    if(seq!==openRequest||dirty&&!force)return;
    setGroupState(data.summary);rooms=data.rooms;
    pickRoom(rooms.find(r=>r.id===selected?.id)||rooms[0]||null);
  }catch(e){errorGroup(e);}
}
$('goGroups').onclick=()=>document.querySelector('[data-view=groups]').click();
$('groupRefresh').onclick=async()=>{if(dirty&&!confirm('刷新会放弃未保存的更改，继续吗？'))return;
  $('groupRefresh').disabled=true;try{await openGroups(true)}finally{$('groupRefresh').disabled=false}};
$('groupSearch').oninput=drawList;
$('roomForm').oninput=()=>{markDirty(true);roomOptions();};
handle('roomForm','submit',async()=>{
  if(!selected)return;
  const b={id:selected.id,changes:$('roomChanges').checked,delegation:$('roomJobs').checked,publicTools:$('roomPublicTools').checked,stickers:$('roomFaces').value,voicePreset:$('roomPreset').value,publicStyle:$('roomStyle').value,name:$('roomNick').value,persona:$('roomBio').value,notes:$('roomNotes').value,
    enabled:$('roomEnabled').checked,automatic:$('roomAuto').checked,allowMemory:$('roomLearn').checked,
    mode:$('roomForm').elements.mode.value,cap:Number($('roomCap').value),followMinutes:Number($('roomFollow').value),
    quietStart:$('roomFrom').value,quietEnd:$('roomTo').value};
  if(b.enabled&&(!selected.config.enabled||b.mode!==selected.config.mode||b.delegation&&!selected.config.delegation||b.changes&&!selected.config.changes)){
    const desc=b.mode==='ambient'?'会参考普通群消息，也可能在没有人 @ 时发言。':b.mode==='follow'?'同一成员在续聊期内可以免 @ 继续提问。':'只有被 @ 或被引用才会回复。';
    if(!confirm('允许助手用小号在「'+selected.name+'」中发言？\n'+desc+'\n只处理从现在开始的新消息。请确保群友知情。'))return;
    b.confirmed=true;
  }
  const r=await groupApi('save',b);
  if(selected?.id===b.id)markDirty(false);toast(r.active?'本群回复已开启':r.config.enabled?'已保存，等待微信同步':'设置已保存，本群不发言');
  await openGroups();
});
handle('pauseGroups','click',async()=>{
  if(!confirm('暂停所有群的回复和主动接话？人设和记忆将保留。'))return;
  await groupApi('pause',{});markDirty(false);await openGroups(true);toast('已暂停全部群聊');
});
handle('exitGroups','click',async()=>{
  if(!confirm('暂停所有群及好友服务，并退出这个微信小号的服务器会话？已保存的人设、记忆和微信客户端资料将保留。'))return;
  await groupApi('logout',{});markDirty(false);await openGroups(true);toast('已提交退出，建议在微信登录设备中复核。');
});
$('connectGroup').onclick=()=>{
  $('groupAgreed').checked=false;$('groupBegin').disabled=true;show('consent');show('groupScanning',false);$('groupLogin').showModal();
};
$('groupAgreed').onchange=()=>{$('groupBegin').disabled=!$('groupAgreed').checked;};
function scanError(msg){
  show('groupQR',false);$('groupQR').removeAttribute('src');show('groupRetry');text('groupScanNote',msg);
}
async function pollGroup(seq){
  if(seq!==scanSequence||!$('groupLogin').open)return;
  try{
    const p=await groupApi('pair');
    if(seq!==scanSequence||!$('groupLogin').open)return;
    if(p.state==='online'){
      $('groupLogin').close('done');toast('小号已登录，请选择要启用的群。');
      await openGroups(true);return;
    }
    if(p.state==='failed'||p.state==='cancelled'){
      scanError('登录未完成，二维码可能已过期或手机端未确认。请查看微信提示，再决定是否重试。');return;
    }
    if(p.image&&p.generation!==generation){$('groupQR').src=p.image;generation=p.generation;}
    show('groupQR',!!p.image);
    text('groupScanNote',p.state==='scanned'?'扫码成功，请在手机微信确认登录。':p.image?'用专用微信号扫一扫，在手机上确认。':'正在向微信申请二维码…');
    watchPair=setTimeout(()=>pollGroup(seq),1600);
  }catch(e){scanError(e.message);}
}
async function beginGroup(){
  if(!$('groupAgreed').checked)return;
  const seq=++scanSequence;clearTimeout(watchPair);generation=-1;
  show('consent',false);show('groupScanning');show('groupRetry',false);show('groupQR',false);
  text('groupScanNote','正在申请二维码…');
  try{await groupApi('login',{riskAccepted:true});await pollGroup(seq);}catch(e){scanError(e.message);}
}
$('groupBegin').onclick=beginGroup;$('groupRetry').onclick=beginGroup;
$('groupCancel').onclick=()=>$('groupLogin').close('cancel');
$('groupLogin').addEventListener('close',()=>{
  scanSequence++;clearTimeout(watchPair);$('groupQR').removeAttribute('src');
  if($('groupLogin').returnValue!=='done'&&authenticated)groupApi('cancel',{}).catch(()=>{});
  $('groupLogin').returnValue='';
});
function showMembers(data){
  const l=$('groupMemList');l.replaceChildren();
  text('groupMemCaption',selected.name+' · '+data.items.length+' 条。这里只显示本群保存的成员记录。');
  show('groupMemClear',!!data.items.length);
  for(const f of data.items){
    const row=document.createElement('div'),body=document.createElement('div'),label=document.createElement('small'),p=document.createElement('p'),del=document.createElement('button');
    row.className='between fact';label.textContent=f.name+' #'+f.tag+(f.paused?' · 已暂停':'')+(f.relation?' · '+f.relation:'')+' · '+new Date(f.at).toLocaleDateString('zh-CN',{timeZone:'Asia/Shanghai'});
    p.textContent=f.text;body.append(label,p);del.className='link danger';del.textContent='删除';
    const edit=document.createElement('button');edit.className='link';edit.textContent='编辑';
    edit.onclick=()=>{
      const input=document.createElement('textarea'),relation=document.createElement('input'),save=document.createElement('button');
      input.value=f.text;input.maxLength=180;input.rows=3;input.setAttribute('aria-label','本群中该成员的习惯');
      relation.value=f.relation||'';relation.maxLength=54;relation.placeholder='可公开的关系，例如同一读书小组';
      const paused=document.createElement('input'),caption=document.createElement('label');paused.type='checkbox';paused.checked=!!f.paused;caption.className='accept';caption.append(paused,'暂停这条记忆');
      save.className='main';save.textContent='保存';save.onclick=async()=>{try{showMembers(await groupApi('member-edit',{id:selected.id,factId:f.id,text:input.value,relation:relation.value,paused:paused.checked}))}catch(e){text('groupMemCaption',e.message)}};
      body.replaceChildren(label,relation,input,caption,save);edit.hidden=true;
    };
    del.onclick=()=>removeMembers({factId:f.id});row.append(body,edit,del);l.append(row);
  }
}
async function removeMembers(m){
  if(!confirm(m.all?'删除本群全部成员记忆？这不会删除其他群和私聊的记忆。':'删除这条成员记忆？'))return;
  try{const result=await groupApi('forget',{id:selected.id,...m});showMembers(result);
    selected.count=result.items.length;paintReceipt(selected);}
  catch(e){text('groupMemCaption',e.message);}
}
handle('roomFacts','click',async()=>{const result=await groupApi('memories',{id:selected.id});showMembers(result);$('groupMemDialog').showModal()});
$('groupMemClose').onclick=()=>$('groupMemDialog').close();$('groupMemClear').onclick=()=>removeMembers({all:true});
setInterval(async()=>{
  if(!authenticated||$('groups').hidden||document.hidden||$('groupLogin').open||$('groupMemDialog').open)return;
  try{
    const s=await groupApi('status');
    if(s.state!=='online'&&lastGroupState?.state==='online'){markDirty(false);rooms=[];pickRoom(null);}
    if(lastGroupState?.state!==s.state||s.state==='online'&&!rooms.length&&!dirty){await openGroups();return;}
    setGroupState(s);
  }catch(e){errorGroup(e);}
},12000);
