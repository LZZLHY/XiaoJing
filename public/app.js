'use strict';
const $=id=>document.getElementById(id);
let config,editing,notification,polling,checking=false,online=false,authenticated=false;
const show=(id,yes=true)=>{$(id).hidden=!yes};
const text=(id,s)=>{$(id).textContent=s};
function toast(msg){text('toast',msg);show('toast');clearTimeout(notification);notification=setTimeout(()=>show('toast',false),4000)}
function lock(){
  authenticated=false;
  if($('binding').open)$('binding').close();
  $('qr').removeAttribute('src');show('dashboard',false);show('access');$('code').focus();
}
async function api(op,body){
  const res=await fetch('/pond/api/'+op,body===undefined?{cache:'no-store'}:
    {method:'POST',headers:{'content-type':'application/json','x-pond':'1'},body:JSON.stringify(body)});
  const data=await res.json();
  if(!res.ok){
    if(res.status===401&&op!=='login'){if(authenticated){location.replace('/pond/');}else lock();}
    throw Error(data.error||'服务暂不可用');
  }
  return data;
}
function handle(id,ev,fn){
  $(id).addEventListener(ev,async e=>{
    e.preventDefault();
    const btn=e.submitter??(e.target.tagName==='BUTTON'?e.target:null);
    if(btn)btn.disabled=true;
    try{await fn(e);}catch(err){if($('studioDialog')?.open)text('studioError',err.message);else if(id==='login')text('loginError',err.message);else if($('binding').open)text('pairNote',err.message);else toast(err.message);}
    finally{if(btn)btn.disabled=false;}
  });
}
function decorate(){
  const hour=Number(new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Shanghai',hour:'2-digit',hourCycle:'h23'}).format(new Date()));
  text('greet',(hour<6?'夜深了':hour<12?'早上好':hour<18?'下午好':'晚上好')+' · 微信私人助手');
  text('daily',config.proactive?'问候时间 '+config.at:'主动问候已暂停');
}
let lastStatus;
function paintStatus({dsh,wx,groups,social}){
  online=dsh.connected;lastStatus={dsh,wx,groups,social};
  if(social)text('serviceBrief',(social.service?'好友服务已启用':'好友服务关闭')+' · '+social.active+' 位已开通 · '+social.circles+' 个圈');
  paintGroupOverview(groups);
  const paired=wx.status==='online';
  text('headline',online?(paired?config.name+' 在微信等你':'让'+config.name+'住进微信'):'准备认识'+config.name);
  text('intro',!online?'先登录服务器上的 DeepSeek，返回这里继续绑定微信。':!paired?'用自己的微信扫码，确认后发一句「你好」。':'在微信发「养鱼帮助」查看指令，或说「记住」加上想保存的事。');
  text('modelState',online?'账号已连接 · '+dsh.model:dsh.error?'正在等待模型服务':'等待账号登录');
  text('dsh',online?'打开 DSH ↗':'登录 DSH ↗');
  text('wxState',({unbound:'等待扫码',connecting:'正在连接',online:'已连接 · 仅本人',retrying:'正在重连',expired:'授权失效，请重新扫码'})[wx.status]||'暂未连接');
  $('modelState').closest('.row').classList.toggle('ready',online);
  $('wxState').closest('.row').classList.toggle('ready',paired);
  show('pair',!wx.bound||wx.status==='expired');show('unlink',wx.bound);
  text('trialNote',online?'仅预览，不写入记忆':'请先登录 DSH');$('send').disabled=!online||$('trial').dataset.busy==='yes';
  text('event',wx.event||'暂无主动问候记录');
}
async function status(){
  if(!authenticated||checking)return;
  checking=true;
  try{paintStatus(await api('status'));}catch{if(authenticated)text('modelState','连接中断，正在重试');}finally{checking=false;}
}
function renderFacts(list){
  text('memoryCount',list.filter(f=>f.state==='active').length+' 条长期记忆');
}
function resetEdit(){editing=undefined;$('fact').value='';text('saveFact','添加记忆');show('cancelEdit',false);}
async function facts(){
  const data=await api('settings');renderFacts(data.memories);
  if(config){config=data.config;$('auto').checked=config.automatic;$('proactive').checked=config.proactive;decorate();}
}
async function init(){
  const d=await api('settings');authenticated=true;config=d.config;show('access',false);show('dashboard');
  $('name').value=config.name;$('bio').value=config.persona;$('auto').checked=config.automatic;
  $('proactive').checked=config.proactive;$('idle').value=config.idleHours;
  for(const k of ['at','quietStart','quietEnd'])$(k).value=config[k];
  decorate();renderFacts(d.memories);await Promise.all([status(),loadSummary()]);
}
async function save(patch){
  const latest=(await api('settings')).config;
  const next={...latest,...patch};await api('settings',next);config=next;decorate();
  if(lastStatus)paintStatus(lastStatus);
  toast('设置已保存');
}
handle('login','submit',async()=>{text('loginError','');await api('login',{code:$('code').value.replace(/\s/g,'')});$('code').value='';await init()});
handle('logout','click',async()=>{await api('logout',{});location.replace('/pond/')});
handle('refresh','click',async()=>{await status();await facts();await loadSummary();toast('已刷新')});

handle('auto','change',async()=>{try{await save({automatic:$('auto').checked})}catch(e){$('auto').checked=config.automatic;throw e}});
handle('timing','submit',()=>save({proactive:$('proactive').checked,at:$('at').value,quietStart:$('quietStart').value,quietEnd:$('quietEnd').value,idleHours:Number($('idle').value)}));
handle('add','submit',async()=>{await api('remember',{text:$('fact').value,id:editing});resetEdit();await loadRecords();await facts();toast('已保存到长期记忆')});
handle('cancelEdit','click',resetEdit);
handle('clear','click',async()=>{await api('clear',{});toast('近期上下文已清空')});
handle('trial','submit',async()=>{
  $('trial').dataset.busy='yes';text('send','等待回复…');show('reply',false);
  try{const d=await api('test',{text:$('trialText').value});text('reply',d.reply);show('reply');}
  finally{$('trial').dataset.busy='';text('send','发送');}
});
for(const b of document.querySelectorAll('[data-view]'))b.onclick=()=>{
  clearTimeout(notification);show('toast',false);
  document.querySelectorAll('[data-view]').forEach(x=>x.classList.toggle('active',x===b));
  document.querySelectorAll('.view').forEach(x=>x.hidden=x.id!==b.dataset.view);
  if(b.dataset.view==='groups')openGroups();
  if(b.dataset.view==='social')window.socialOpen();
  if(b.dataset.view==='wxadmin')window.wechatOpen();
  if(b.dataset.view==='jobs')loadJobs().catch(err=>toast(err.message));
  openStudioView(b.dataset.view).catch(err=>toast(err.message));
  if(['home','memory','time'].includes(b.dataset.view))facts().catch(err=>toast(err.message));
  if(b.dataset.view==='home')status();
};
async function poll(){
  clearTimeout(polling);
  if(!$('binding').open)return;
  try{
    const {wx,image}=await api('pair');
    if(!$('binding').open)return;
    if(wx.bound&&!wx.phase&&wx.status!=='expired'){$('binding').close();toast('微信已绑定，去发第一条消息吧');await status();return;}
    show('qr',!!image);if(image&&$('qr').src!==image)$('qr').src=image;
    show('verify',wx.phase==='verify');show('again',wx.phase==='error'||!wx.phase);
    text('pairNote',wx.hint||({pending:'打开微信扫一扫，再在手机上确认授权。',scanned:'已扫码，请在手机上确认。',verify:'请填写手机微信上显示的配对码。',creating:'正在获取二维码…'})[wx.phase]||'本次绑定已结束。');
    if(wx.phase&&wx.phase!=='error')polling=setTimeout(poll,1700);
  }catch{show('again');text('pairNote','连接中断，请重试。')}
}
async function bind(){
  clearTimeout(polling);show('again',false);show('qr',false);show('verify',false);text('pairNote','正在获取二维码…');
  if(!$('binding').open)$('binding').showModal();
  await api('connect',{});await poll();
}
handle('pair','click',bind);handle('again','click',bind);
handle('verify','submit',async()=>{const code=$('verifyCode').value;$('verifyCode').value='';await api('verify',{code});await poll()});
handle('closePair','click',()=>$('binding').close());
$('binding').addEventListener('close',()=>{clearTimeout(polling);$('qr').removeAttribute('src');$('verifyCode').value='';if(authenticated)api('cancel',{}).catch(()=>{});});
handle('unlink','click',async()=>{if(confirm('解除本机微信绑定并清除授权？长期记忆会保留，重新绑定时需使用原微信。')){await api('disconnect',{});await status();toast('已解除本机绑定。如需撤销平台授权，请在微信内操作。')}});
window.addEventListener('focus',status);
setInterval(()=>{if(!document.hidden)status()},20000);
window.addEventListener('DOMContentLoaded',()=>init().catch(()=>lock()),{once:true});
