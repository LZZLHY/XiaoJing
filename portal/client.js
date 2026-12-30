'use strict';
(()=>{
  const $=id=>document.getElementById(id),root=$('body');
  let state,tab='chat',timer,busy=false;const messages=[];
  function warn(s){clearTimeout(timer);$('notice').textContent=s;$('notice').hidden=false;timer=setTimeout(()=>$('notice').hidden=true,4300)}
  const lock=()=>{state=null;messages.length=0;root.replaceChildren();$('app').hidden=true;$('gate').hidden=false;$('code').value='';$('code').focus()};
  const api=async(op,b={})=>{
    const r=await fetch('/member/'+op,{method:'POST',headers:{'content-type':'application/json','x-xj-member':'1'},body:JSON.stringify(b),cache:'no-store'});
    const d=await r.json();
    if(!r.ok){if(r.status===401)lock();throw Error(d.error||'该操作暂不可用。')}
    if(d.logout||op==='logout'||op==='erase')lock();
    return d;
  };
  const el=(name,cls='',s)=>{const n=document.createElement(name);if(cls)n.className=cls;if(s!==undefined)n.textContent=s;return n};
  const add=(node,...children)=>{node.append(...children.filter(x=>x!=null));return node};
  const box=(cls,...children)=>add(el('div',cls),...children),p=t=>el('p','',t),h=t=>el('h3','',t);
  const card=(title,...rows)=>add(el('article'),el('h2','',title),...rows);
  const field=(label,node)=>add(el('label'),label,node);
  const input=(placeholder,value='',long=false)=>{const n=el(long?'textarea':'input');n.placeholder=placeholder;n.value=value;return n};
  const check=(name,value=false)=>{const x=el('input');x.type='checkbox';x.checked=value;return {node:x,body:add(el('label','check'),x,name)}};
  const select=rows=>{const x=el('select');for(const [id,name] of rows)x.add(new Option(name,id));return x};
  const button=(title,fn,cls='')=>{
    const b=el('button',cls,title);b.type='button';
    b.onclick=async()=>{if(b.disabled)return;b.disabled=true;try{await fn()}catch(e){warn(e.message)}finally{b.disabled=false}};
    return b;
  };
  const actions=(...children)=>box('controls',...children);
  const row=(title,hint,...buttons)=>box('row',box('',h(title),p(hint||'')),actions(...buttons));
  const save=(filename,text,mime='text/plain')=>{const x=el('a');x.download=filename;x.href=URL.createObjectURL(new Blob([text],{type:mime+';charset=utf-8'}));x.click();setTimeout(()=>URL.revokeObjectURL(x.href),1000)};
  const mutate=async(op,b,confirmText)=>{
    if(confirmText&&!confirm(confirmText))return;
    const result=await api(op,b);
    if(result.logout||op==='erase'){warn(result.pending?'访问已撤销，存储服务恢复后会继续清除资料。':'操作已生效，本次登录已结束。');return}
    await load();warn('已更新');
  };
  const visible=k=>state.settings?.grants.includes(k);
  const refresh=()=>load().catch(e=>warn(e.message));
  async function load(){state=await api('overview');$('gate').hidden=true;$('app').hidden=false;render()}
  function render(){
    if(!state)return;
    $('account').textContent=state.paused?'服务已暂停':state.settings.name+' · 个人助手';
    const names={chat:'对话',records:'记忆与资料',jobs:'后台任务',circle:'我的社交圈',settings:'个人设置'};
    if(state.paused)tab='settings';
    $('title').textContent=names[tab];
    for(const n of document.querySelectorAll('[data-tab]')){
      n.disabled=state.paused&&n.dataset.tab!=='settings';n.classList.toggle('selected',tab===n.dataset.tab);
    }
    root.replaceChildren();
    ({chat,records,jobs,circle,settings})[tab]();
  }
  function usage(){
    const model=el('b','count',(state.usage.model||0)+' / '+state.cap),tools=el('b','count',(state.usage.tools||0)+' / '+state.tools);
    return card('今日用量',box('inset',el('small','','模型调用'),model,el('small','','工具调用'),tools),p('北京时间每日零点刷新。一个任务可能需要多次模型调用。'),el('small','','授权至 '+new Date(state.expires).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai'})));
  }
  function chat(){
    const log=box('chat');log.setAttribute('aria-live','polite');
    const draw=()=>{
      log.replaceChildren();
      for(const item of messages)log.append(el('p',item.cls,item.text));
      log.hidden=!messages.length;
      if(messages.length)log.scrollTop=log.scrollHeight;
    };
    const intro=box('intro'),img=el('img');img.src='/whale.svg';img.alt='';intro.append(img,h('你好，我是'+state.settings.name),p('可以在这里管理记忆、询问已经分享的圈内活动，或交给我一个任务。'));
    intro.hidden=messages.length>0;
    const q=input('发给自己的助手','',true);q.maxLength=3500;q.setAttribute('aria-label','聊天内容');
    const send=button('发送',async()=>{
      if(!q.value.trim()||busy)return;
      busy=true;const text=q.value.trim();q.value='';messages.push({cls:'you',text});intro.hidden=true;draw();send.textContent='等待回复…';
      try{
        const answer=await api('turn',{text});if(!state)return;
        messages.push({cls:'',text:answer.text||'已完成。'});if(messages.length>40)messages.splice(0,2);
        draw();q.focus();
        const next=await api('overview');if(state){state=next;if($('usageSlot'))$('usageSlot').replaceChildren(usage())}
      }catch(e){if(state){messages.push({cls:'problem',text:e.message});draw()}}
      finally{busy=false;send.textContent='发送'}
    },'primary');
    const side=box('stack',usage());side.id='usageSlot';
    q.onkeydown=e=>{if(e.key==='Enter'&&(e.ctrlKey||e.metaKey)){e.preventDefault();send.click()}};
    root.append(box('columns',card('和助手聊聊',intro,log,q,actions(send,el('small','','Ctrl + Enter 发送'))),
      box('stack',side,card('当前可用',p(state.choices.filter(x=>visible(x.name)).map(x=>x.label).join('、')||'暂无已启用插件'),button('管理你的插件',()=>{tab='settings';render()},'quiet')))));
    draw();
  }
  function records(){
    const s=state.settings,left=box('stack'),right=box('stack');
    if(visible('memory')){
      const fact=input('例如，我习惯早上处理邮件');fact.maxLength=180;
      const list=card('长期记忆',actions(fact,button('记住',()=>mutate('memory',{action:'add',text:fact.value}),'primary')));
      if(!s.facts.length)list.append(p('没有个人记忆。'));
      for(const f of s.facts){
        const active=f.state==='active';
        list.append(row(f.txt,active?'生效中':f.state==='pending'?'等待确认':'已归档',
          button(active?'归档':'确认生效',()=>mutate('memory',{action:active?'archived':'active',id:f.id})),
          button('删除',()=>mutate('memory',{action:'drop',id:f.id},'删除这条记忆？'),'danger')));
      }
      left.append(list);
    }
    if(visible('memory')||visible('notes')){
      const allowed=[...(visible('memory')?[['person','人物与关系']]:[]),...(visible('notes')?[['note','笔记'],['task','待办']]:[])];
      const kind=select(allowed),title=input('人物称呼或事项标题'),details=input('习惯、细节或正文','',true),relation=input('和你的关系');
      const rel=field('关系',relation);kind.onchange=()=>rel.hidden=kind.value!=='person';kind.onchange();
      const form=card('添加资料',field('类别',kind),field('标题',title),rel,field('内容',details),
        actions(button('保存资料',()=>mutate('record',{kind:kind.value,action:'add',title:title.value,body:details.value,relation:relation.value}),'primary')));
      right.append(form);
      const items=card('人物、待办与笔记');
      if(!s.items.length)items.append(p('暂时没有记录。'));
      for(const r of s.items){
        const controls=[];
        if(r.kind==='task'&&r.state==='active')controls.push(button('完成',()=>mutate('record',{action:'done',id:r.id})));
        if(r.state==='pending')controls.push(button('确认',()=>mutate('record',{action:'accept',id:r.id})));
        items.append(row(r.title,[r.state==='done'?'已完成':r.state==='pending'?'待确认':'',r.relation,r.body].filter(Boolean).join(' · '),...controls,
          button('删除',()=>mutate('record',{action:'drop',id:r.id},'删除这条资料？'),'danger')));
      }
      left.append(items);
    }
    if(visible('notes')){
      const title=input('文件名'),body=input('Markdown 正文','',true);
      const docs=card('私人文档',field('标题',title),field('正文',body),actions(button('保存文档',()=>mutate('document',{action:'add',title:title.value,body:body.value}))));
      for(const f of s.files)docs.append(row(f.title,f.bytes+' 字节',button('下载',async()=>{const x=await api('document',{action:'read',id:f.id});save(x.name,x.body,'text/markdown')}),
        button('删除',()=>mutate('document',{action:'drop',id:f.id},'永久删除此文档？'),'danger')));
      right.append(docs);
    }
    root.append(left.children.length?box('columns',left,right):card('暂无开启的资料插件',p('在个人设置中检查可用插件。')));
  }
  function jobs(){
    const prompt=input('仅描述本次任务。无需提供账号、密码或主机信息。','',true);prompt.maxLength=1600;
    const list=card('任务记录',p('任务和结果保留 7 天，仅在这个私人空间内可见。'));
    for(const j of state.settings.jobs){
      const controls=[];
      if(!['已完成','未完成','已取消','已中断'].includes(j.state))controls.push(button('取消',()=>mutate('cancel',{id:j.id},'取消这项任务？')));
      list.append(row(j.prompt,'#'+j.id+' · '+j.state,...controls));
      if(j.output)list.append(el('pre','inset',j.output));
    }
    root.append(box('columns',box('stack',visible('jobs')?card('新建任务',prompt,actions(button('提交到后台',()=>mutate('submit',{prompt:prompt.value}),'primary'))):card('后台任务未开启',p('需要同时开通独立模型对话和后台任务。')),list),usage()));
  }
  function circle(){
    const left=box('stack'),right=box('stack'),visibleList=card('圈内已发布资料');
    for(const r of state.visible)visibleList.append(row(r.社交圈+' · '+r.类别,r.公开条目));
    if(!state.visible.length)visibleList.append(p('暂时没有可以查看的资料。'));
    left.append(visibleList);
    if(state.circles.length){
      const sel=select(state.circles.map(c=>[c.id,c.label])),topic=select([['偏好','个人偏好'],['称呼','我的称呼']]),text=input('只写可以给圈内成员看到的内容。','',true),ttl=input('有效天数','30');ttl.type='number';text.maxLength=280;
      const preview=box('');
      const form=card('分享给当前成员',field('社交圈',sel),field('类型',topic),field('有效天数',ttl),field('独立公开条目',text),
        actions(button('预览',async()=>{
          const draft=await api('preview',{circle:sel.value,topic:topic.value,days:+ttl.value,body:text.value,members:true});
          preview.replaceChildren(box('inset',h(draft.label+' · '+draft.people+' 位成员'),p(draft.body),p(draft.warning),
            actions(button('确认分享',()=>mutate('publish',{token:draft.token}),'primary'))));
        })),preview);
      form.addEventListener('input',()=>preview.replaceChildren());right.append(form);
    }else right.append(card('分享范围',p('开通圈内资料并加入社交圈后，可以向现有成员分享经过确认的个人称呼或偏好。')));
    const own=card('我的分享');
    if(!state.publications.length)own.append(p('你还没有主动分享过资料。'));
    for(const f of state.publications)own.append(row(f.body,f.topic+' · '+f.people+' 人',button('撤回',()=>mutate('withdraw',{id:f.id},'从圈内撤回此条目？'),'danger')));
    right.append(own);root.append(box('columns',left,right));
  }
  function settings(){
    const s=state.settings,options=box('stack'),manage=box('stack',usage());
    if(!state.paused){
      const name=input('助手名称',s.name),preset=select(s.presets.map(x=>[x.id,x.title])),style=input('可补充希望的表达习惯',s.character.voice||'',true);
      if(s.presets.some(x=>x.id===s.character.id))preset.value=s.character.id;
      preset.onchange=()=>{style.value=''};style.maxLength=450;name.maxLength=24;
      const auto=check('自动记录我明确表达的偏好',s.automatic);
      options.append(card('给助手一个名字',field('名称',name),field('人格模板',preset),field('表达习惯',style),visible('memory')?auto.body:null,
        actions(button('保存人设',()=>mutate('role',{name:name.value,preset:preset.value,style:style.value,automatic:auto.node.checked}),'primary'))));
      const enabled=state.choices.map(x=>({...check(x.label,visible(x.name)),name:x.name}));
      options.append(card('我的插件',p('只能选择已经获准的插件。更改后会退出当前会话，并取消未完成工作。'),...enabled.map(x=>x.body),
        actions(button('更新插件选择',()=>mutate('preferences',{enabled:enabled.filter(x=>x.node.checked).map(x=>x.name)},'变更服务权限并退出当前会话？')))));
    }else options.append(card('服务已暂停',p('仍可导出或删除现有资料。如需恢复服务，请联系开通者。')));
    const confirmText=input('输入“删除我的助手”');
    manage.append(card('资料与授权',p('导出包括你的记忆、任务、文档和已发布资料。下载后请自行妥善保管。'),
      actions(button('导出我的资料',async()=>save('xiaojing-personal.json',JSON.stringify(await api('export'),null,2),'application/json')),
        state.paused?null:button('暂停服务',()=>mutate('pause',{},'暂停服务后需要重新申请恢复。是否继续？'))),
      field('永久删除个人空间',confirmText),p('会删除私人资料、工作文档和待处理任务，并撤回你的分享。无法删除已接收的微信消息。'),
      actions(button('删除我的助手',()=>mutate('erase',{confirm:confirmText.value},'此操作无法撤销。确认清除整个个人空间？'),'danger'))));
    root.append(box('columns',options,manage));
  }
  for(const b of document.querySelectorAll('[data-tab]'))b.onclick=()=>{clearTimeout(timer);$('notice').hidden=true;tab=b.dataset.tab;refresh()};
  $('login').onsubmit=async e=>{
    e.preventDefault();const submit=e.submitter;submit.disabled=true;$('loginError').textContent='';
    try{await api('login',{code:$('code').value.trim()});$('code').value='';tab='chat';await load()}
    catch(e){$('loginError').textContent=e.message}
    finally{submit.disabled=false}
  };
  $('logout').onclick=async()=>{try{await api('logout')}catch{lock()}};
  $('refresh').onclick=refresh;
  window.addEventListener('pageshow',e=>{if(e.persisted)location.reload()});
  load().catch(lock);
})();
