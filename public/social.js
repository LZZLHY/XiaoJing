'use strict';
window.PondUI=(()=>{
  const el=(tag,cls='',text)=>{const x=document.createElement(tag);if(cls)x.className=cls;if(text!==undefined)x.textContent=text;return x};
  const into=(el,...nodes)=>{el.append(...nodes.filter(n=>n!=null));return el};
  const box=(cls,...nodes)=>into(el('div',cls),...nodes);
  const h=t=>el('h3','',t),p=t=>el('p','',t),small=t=>el('small','',t);
  const note=(v,c='')=>el('div','sNote '+c,v);
  const button=(name,fn,cls='button')=>{
    const b=el('button',cls,name);b.type='button';
    b.onclick=async e=>{e.preventDefault();if(b.disabled)return;b.disabled=true;try{await fn(b)}catch(err){toast(err.message)}finally{b.disabled=false}};
    return b;
  };
  const action=(...rows)=>box('sActions',...rows);
  const select=(options,value)=>{
    const node=el('select');
    for(const pair of options){const [id,title]=typeof pair==='string'?[pair,pair]:pair;node.add(new Option(title,id))}
    if(value!==undefined)node.value=value;return node;
  };
  const input=(value='',placeholder='',type='text')=>{const n=el(type==='textarea'?'textarea':'input');if(type!=='textarea')n.type=type;else n.rows=3;n.value=value;n.placeholder=placeholder;return n};
  const field=(name,n)=>into(el('label'),name,n);
  const check=(title,checked=false)=>{
    const node=input('','','checkbox');node.checked=!!checked;return {node,label:into(el('label','sCheck'),node,title)};
  };
  const flag=(title,style)=>el('span','sFlag '+(style===true?'ok':style===false?'off':''),title);
  const section=(title,...rows)=>box('sSection',h(title),...rows);
  const article=(title,...rows)=>into(el('article'),title?el('h2','',title):null,...rows);
  const empty=title=>el('p','sEmpty',title);
  const record=(title,hint,...actions)=>box('sRecord',box('',h(title),typeof hint==='string'?small(hint):hint),action(...actions));
  const choice=(title,hint,extra,fn,chosen=false)=>{const b=button('',fn,'sItem'+(chosen?' active':''));b.append(into(el('span'),title,small(hint)),extra);return b};
  const download=(name,obj)=>{const x=el('a');x.download=name;x.href=URL.createObjectURL(new Blob([JSON.stringify(obj,null,2)],{type:'application/json'}));x.click();setTimeout(()=>URL.revokeObjectURL(x.href),1000)};
  const stamp=n=>new Date(n).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hour12:false});
  return {el,into,box,h,p,small,note,button,action,select,input,field,check,flag,section,article,empty,record,choice,download,stamp};
})();
(()=>{
  const {el,into,box,h,p,small,note,button,action,select,input,field,check,flag,section,article,empty,record,choice,download,stamp}=PondUI;
  const main=$('socialBody'),call=(op,b)=>api('social/'+op,b);
  const labels={active:'已开通',invited:'待本人同意',revoked:'已撤销',public:'公开分身',paused:'已暂停'};
  const states={installed:'已安装',enabled:'运行中',suspended:'已暂停',removed:'已卸载'};
  const modes={silent:'普通聊天静默',wake:'称呼名字时回复',clone:'公开分身代答'};
  let data,tab='friends',peer,people=null,page=0,query='',circle,plugin;
  const named=(kind,id)=>id===data.ownerTarget?'我 · 号主专属私聊':((kind==='person'?data.access.find(x=>x.peer===id):data.rooms.find(x=>x.id===id))?.label||'未同步')+' · '+id.slice(0,6);
  const groupOpts=()=>data.rooms.map(r=>[r.id,named('room',r.id)]);
  const ask=async(op,b,msg)=>{if(msg&&!confirm(msg))return false;await call(op,b);await load();return true};
  const intro=(title,caption)=>{const img=el('img');img.alt='';img.src='/pond/whale.svg';return box('sIntro',img,h(title),p(caption))};
  async function load(){
    try{
      data=await call('state');render();
    }catch(e){main.replaceChildren(note(e.message,'warm'));throw e}
  }
  const open=()=>load().catch(e=>toast(e.message));window.socialOpen=open;$('socialRefresh').onclick=open;
  for(const b of document.querySelectorAll('[data-social]'))b.onclick=()=>{tab=b.dataset.social;if(data)render();else open()};
  function render(){
    for(const b of document.querySelectorAll('[data-social]')){b.classList.toggle('chosen',tab===b.dataset.social);b.setAttribute('aria-pressed',String(tab===b.dataset.social))}
    main.replaceChildren();
    if(!data.online)main.append(note('微信小号未连接。到「微信群」登录后可同步好友和群聊。号主专属私聊独立运行。','warm'));
    if(tab==='friends')friends();else if(tab==='circles')circles();else if(tab==='plugins')plugins();else games();
  }
  function friends(){
    const on=data.service,model=data.provider?.connected;
    const toggle=button(on?'暂停全部好友':'开启好友服务',()=>ask('switch',{enabled:!on},on?'暂停全部好友回复、任务及工作台访问？不会影响群和号主私聊。':'只允许已单独授权的好友通过微信使用服务。不会发送邀请或开放任何群。确认开启？'),on?'button danger':'main');
    toggle.disabled=!data.online;
    main.append(box('serviceHead'+(on?'':' stopped'),box('',el('strong','',on?'好友服务已开启':'好友服务已关闭'),
      p(data.active+' 位已同意开通 · '+data.authorized+' 位接入中 · 独立 DSH '+(model?'已连接':'未登录')),p('关闭时所有普通好友保持静默。开通个人助手需要好友本人同意。')),toggle));
    const left=article('好友授权'),right=article('');
    const search=input(query,'输入好友昵称或备注','search');search.setAttribute('aria-label','搜索微信好友');
    const fetch=async(offset=0)=>{
      query=search.value.trim();page=offset;people=await call('friends',{search:query,offset:page});render();
    };
    search.onkeydown=e=>{if(e.key==='Enter')fetch().catch(e=>toast(e.message))};
    const sync=button(people?'查找':'同步好友',()=>fetch());sync.disabled=!data.online;
    left.append(p('点击同步后才读取微信好友目录。不会向好友发送通知。'),action(search,sync));
    const saved=el('div','sList');
    const rows=people?people.items:data.access.map(x=>({id:x.peer,label:x.label}));
    if(!rows.length)saved.append(empty(people?'没有匹配的普通微信好友。':'暂无已授权好友'));
    for(const v of rows){
      const row=data.access.find(x=>x.peer===v.id);
      saved.append(choice(v.label,'编号 '+v.id.slice(0,6),flag(row?labels[row.state]:'未开通',row?.state==='active'?true:undefined),()=>{peer=v;render()},peer?.id===v.id));
    }
    left.append(saved);
    if(people){
      const pager=action(button('只看授权',()=>{people=null;query='';render()},'link'));
      if(page>0)pager.append(button('上一页',()=>fetch(Math.max(0,page-80)),'link'));
      if(page+rows.length<people.total)pager.append(button('下一页',()=>fetch(page+80),'link'));
      left.append(pager);
    }
    if(data.requests.length)left.append(section('待处理的插件申请',...data.requests.map(x=>record(named('person',x.peer),data.plugins.find(p=>p.name===x.plugin)?.label,button('核对',()=>{peer={id:x.peer,label:data.access.find(r=>r.peer===x.peer).label};render()},'link')))));
    if(!peer)right.append(intro('选择一位微信好友','从左侧同步好友并选中具体的人。昵称相同也会分开授权，默认不会读取号主资料。'),
      section('开通需要两步',p('你先设定普通私聊方式、额度和允许的插件。好友再发「助手说明」，按提示同意后发送「进入我的助手」。'),
      note('号主仍可能通过原生微信看到发给小号的内容。好友空间不会继承号主私聊、DSH 登录或系统权限。')));
    else editFriend(right,peer);
    main.append(box('serviceGrid',box('serviceStack',left,article('独立模型',p(model?'已连接 '+data.provider.model+'。按好友单独计量。':'好友助手只使用独立授权的服务账号。登录前固定指令仍能使用。'))),right));
  }
  function editFriend(target,person){
    const v=data.access.find(x=>x.peer===person.id)||{},mode=select(Object.entries(modes),v.mode||'silent');
    const invite=check('允许本人申请独立个人助手',v.invite!==false),name=input(v.name||'小鲸'),preset=select(data.roles.map(x=>[x.id,x.title]),v.preset||'harbor');
    const style=input(v.style||'','只填允许对外使用的语气和对话示例','textarea');style.maxLength=650;
    const cap=input(v.cap||25,'','number'),tools=input(v.tools||15,'','number'),days=input(v.days||30,'','number');
    const checks=new Map(),grid=el('div','sChecks');
    for(const item of data.plugins.filter(t=>t.roles.includes('person'))){
      const c=check(item.label,(v.grants||['chat','memory','common','notes']).includes(item.name));
      if(item.state!=='enabled'){c.node.disabled=true;c.node.checked=false;c.label.title='请先在插件管理里启用'}
      grid.append(c.label);checks.set(item.name,c.node);
    }
    const desc=note('普通好友使用公开分身。独立助手需本人确认，静置 30 分钟后退出。','tint');
    const change=()=>{
      for(const [key,x] of checks)if(key!=='chat')x.disabled=!invite.node.checked||data.plugins.find(p=>p.name===key)?.state!=='enabled';
      desc.textContent=invite.node.checked?'好友在私聊发「助手说明」后自行开通。静置 30 分钟后退出私人模式。':'仅提供公开分身对话，不建立私人助手。';
    };
    invite.node.onchange=change;change();
    target.append(box('between',el('h2','',person.label),flag(labels[v.state]||'未开通',v.state==='active'?true:undefined)),
      p('编号 '+person.id.slice(0,6)+(v.expires?' · 有效至 '+stamp(v.expires):'')),
      v.takeover?note('本人已接管，自动回复暂停 15 分钟。','warm'):box(''),
      box('sFields',field('普通聊天',mode),field('公开分身称呼',name)),field('公开表达风格',preset),field('公开语气示例',style),
      section('个人助手',invite.label,desc,grid,small('后台任务依赖模型对话，沙箱计算依赖后台任务。外部图库需要同时启用本地表情。')),
      section('使用额度',box('sFields three',field('每天模型次数',cap),field('每天工具次数',tools),field('有效天数',days)),
        p('今日已用 '+(v.usage?.model||0)+' 次模型，'+(v.usage?.tools||0)+' 次工具。')));
    const controls=action(button('保存授权',async()=>{
      const grants=[...checks].filter(([,x])=>!x.disabled&&x.checked).map(([k])=>k);
      if(await ask('save',{peer:person.id,mode:mode.value,name:name.value,preset:preset.value,style:style.value,invite:invite.node.checked,
        days:+days.value,cap:+cap.value,tools:+tools.value,confirm:true,grants},'将授权保存给「'+person.label+' · '+person.id.slice(0,6)+'」？不会主动发消息。变更权限可能需要好友重新确认。'))toast('授权已保存');
    },'main'));
    if(v.state&&v.state!=='revoked'){
      controls.append(v.state==='paused'?button('恢复服务',()=>ask('resume',{peer:person.id},'恢复该好友现有授权？')):button('暂停',()=>ask('pause',{peer:person.id},'暂停该好友的服务并取消未完成工作？')),
        button('撤销资格',()=>ask('revoke',{peer:person.id},'撤销资格并移出社交圈，未交付结果也会取消。确认继续？'),'link danger'));
    }
    target.append(controls);
  }
  function circles(){
    const label=input('','例如，周末读书会');label.maxLength=40;
    const create=button('新建',async()=>{
      const result=await call('circle',{label:label.value});circle=result.circles.at(-1)?.id;await load();
    },'main');
    const sync=button('刷新群列表',async()=>{await api('groups/list');await load()},'link');
    const left=article('我的圈子',action(label,create),p('选择「我 · 号主专属私聊」可在本人私聊检索共享资料。加入圈子不会公开任何私人记忆。'));
    if(!data.circles.some(x=>x.id===circle))circle=data.circles[0]?.id;
    for(const c of data.circles){
      const n=c.bindings.filter(x=>x.kind==='person').length;
      left.append(choice(c.label,n+' 人 · '+(c.bindings.length-n)+' 个群',small('→'),()=>{circle=c.id;render()},circle===c.id));
    }
    const c=data.circles.find(x=>x.id===circle),right=box('serviceStack');
    if(!c)right.append(article('',intro('先创建一个社交圈','可以用一个圈子组织几位好友和多个微信群。每次发布都要单独确认哪些人或群可以使用这条资料。')));
    else{
      const people=data.access.filter(x=>['active','invited'].includes(x.state));
      if(data.ownerTarget)people.unshift({peer:data.ownerTarget});
      const card=article(c.label,p('移出成员会立即撤回其访问权限。再次加入后，过去仅对原成员发布的内容仍不可见。'));
      for(const kind of ['person','room']){
        const opts=kind==='person'?people.map(x=>[x.peer,named(kind,x.peer)]):groupOpts();
        const current=c.bindings.filter(x=>x.kind===kind);
        const open=opts.filter(([id])=>!current.some(x=>x.target===id));
        const picker=select(open.length?open:[['',kind==='person'?'暂无可添加的已授权好友':'请先同步群列表']]);
        picker.setAttribute('aria-label',kind==='person'?'可添加的好友':'可关联的群');
        const add=button(kind==='person'?'添加成员':'关联群',()=>ask('binding',{id:c.id,kind,target:picker.value,join:true}));
        add.disabled=!open.length;
        const sec=section(kind==='person'?'圈内成员':'相关微信群',action(picker,add));
        if(kind==='room')sec.append(sync);
        for(const x of current)sec.append(record(named(x.kind,x.target),x.kind==='person'?'个人助手内可用':'仅接收明确允许整群查看的条目',
          button('移除',()=>ask('binding',{id:c.id,kind:x.kind,target:x.target,join:false},'撤回这个对象对本圈资料的访问权限？'),'link danger')));
        card.append(sec);
      }
      card.append(action(button('解散社交圈',()=>ask('circle-drop',{id:c.id,confirm:true},'此操作会撤回本圈全部条目并移除成员。确认解散「'+c.label+'」？'),'link danger')));
      const body=input('','写下可公开的完整内容，不要粘贴私聊原文。','textarea');body.maxLength=280;
      const topic=select(['活动','约定','称呼','偏好','规则','公告']),days=input('30','','number');
      const members=check('当前圈内成员可在自己的助手中使用'),future=check('允许以后加入的成员查看');
      future.node.disabled=true;members.node.onchange=()=>{future.node.disabled=!members.node.checked;if(!members.node.checked)future.node.checked=false};
      const rooms=c.bindings.filter(x=>x.kind==='room').map(r=>({id:r.target,...check('整群可见 · '+named('room',r.target))}));
      const preview=el('div');
      const form=article('发布圈内资料',box('sFields',field('类型',topic),field('有效天数',days)),field('条目正文',body),
        section('选择受众',members.label,future.label,...rooms.map(x=>x.label)),
        action(button('核对发布范围',async()=>{
          const chosen=rooms.filter(r=>r.node.checked).map(r=>r.id);
          const draft=await call('preview',{circle:c.id,body:body.value,topic:topic.value,days:+days.value,members:members.node.checked,future:future.node.checked,groups:chosen});
          preview.replaceChildren(box('sPanel',h('待发布 · '+draft.label),p(draft.topic+' · '+draft.body),
            p('当前成员 '+draft.people+' 人'+(draft.future?'，含以后加入的成员':'')+' · '+(draft.groups.map(x=>named('room',x)).join('、')||'不在群内使用')),
            p('到期时间 '+stamp(draft.expires)),note(draft.warning,'warm'),
            action(button('确认发布',async()=>{await ask('publish',{token:draft.token});toast('已发布到指定范围，不会主动发消息')},'main'),
              button('返回修改',()=>preview.replaceChildren(),'link'))));
        },'main')),preview);
      form.addEventListener('input',()=>preview.replaceChildren());
      const facts=data.facts.filter(x=>x.circle===c.id),history=article('已发布的资料');
      if(!facts.length)history.append(empty('还没有生效的条目。'));
      for(const f of facts)history.append(record(f.topic+' · '+f.body,'成员 '+f.people+' 人，群 '+f.groups+' 个 · '+stamp(f.expires)+' 到期',
        button('撤回',()=>ask('withdraw',{id:f.id},'立即撤回这份圈内资料？微信已接收的历史消息不会自动收回。'),'link danger')));
      right.append(card,form,history);
    }
    main.append(box('serviceGrid',box('serviceStack',left,article('分享边界',p('只发布你手动核对的新条目。号主笔记、好友私聊、成员印象和其他群的历史不会随之公开。'))),right));
  }
  function plugins(){
    if(!data.plugins.some(x=>x.name===plugin))plugin='gallery';
    const left=article('扩展目录',p('插件在安装、启用后，还需要按具体的人或群分配。'));
    for(const o of data.plugins)left.append(choice(o.label,o.roles.map(k=>({room:'群',person:'好友',owner:'号主'})[k]).join(' · ')+' / '+o.version,
      flag(states[o.state],o.state==='enabled'?true:undefined),()=>{plugin=o.name;render()},plugin===o.name));
    const m=data.plugins.find(x=>x.name===plugin);
    const card=article('',box('between',el('h2','',m.label),flag(states[m.state],m.state==='enabled')),p('当前已分配 '+m.granted+' 处 · 版本 '+m.version),
      note('处理内容 · '+m.data+'\n'+(m.network.length?'外部连接 · '+m.network.join('、'):'无需外部网站')),
      p('依赖 · '+(m.dependencies.map(k=>data.plugins.find(p=>p.name===k).label).join('、')||'无')),
      el('div','sMono',[...m.required,...m.optional].join('  /  ')));
    const manage=(key,label,msg)=>button(label,()=>ask('plugin',{name:m.name,action:key,confirm:true},msg),key==='enable'?'main':key==='uninstall'?'link danger':'button');
    const bar=action();
    if(m.state==='removed')bar.append(manage('install','安装','安装此内置插件？安装后仍需手动启用。'));
    else{
      bar.append(m.state==='enabled'?manage('suspend','暂停插件','将撤销现有分配，并取消依赖它的待处理结果。是否继续？'):manage('enable','启用插件','只启用插件，不会给任何好友或群自动开通。'));
      bar.append(manage('uninstall','卸载并保留数据','卸载此插件并取消所有分配？已有数据会保留。'));
      if(m.name==='turns')bar.append(button('卸载并清除存档',()=>ask('plugin',{name:m.name,action:'uninstall',confirm:true,erase:true},'永久清除当前微信账号的报数存档、积分与申诉记录？'),'link danger'));
    }
    card.append(bar);
    if(m.name==='gallery'&&m.state!=='removed'){
      const url=input(m.options.endpoint||'','https://你的图库网站/接口','url');
      const result=el('div');
      card.append(section('图库提供方',field('公开 HTTPS 接口',url),p('只向网站提供固定表情标签。限同域 PNG，需要来源、许可和校验信息。网络异常时回退到本地表情。'),
        action(button('保存地址',()=>ask('plugin',{name:m.name,action:'configure',options:{endpoint:url.value},confirm:true},'保存新地址后需重新启用和分配，原有授权会撤销。')),
          button('试取一张',async()=>{const r=await call('provider-test',{});result.replaceChildren(note(r.ok?'验证通过 · '+r.license+' · '+r.source:'未取得可用图片，默认使用本地表情。',r.ok?'tint':'warm'))},'link')),result));
    }
    if(m.state==='enabled'&&m.roles.includes('room')){
      const options=groupOpts();
      if(m.roles.includes('owner'))options.unshift(['owner','号主专属私聊']);
      const sel=select(options.length?options:[['','请先同步群聊']]);sel.setAttribute('aria-label','授权会话');
      const grant=button('分配插件',()=>ask('grant',{name:m.name,kind:sel.value==='owner'?'owner':'room',target:sel.value,enabled:true},'把「'+m.label+'」分配给所选会话？群聊回复和表情开关仍独立生效。'));
      grant.disabled=!options.length;
      const targets=section('分配给具体会话',action(sel,grant),button('同步群列表',async()=>{await api('groups/list');await load()},'link'));
      for(const v of data.grants.filter(g=>g.name===m.name&&g.kind!=='person')){
        targets.append(record(v.kind==='owner'?'号主专属私聊':named('room',v.target),'已分配',
          button('撤销',()=>ask('grant',{name:m.name,kind:v.kind,target:v.target,enabled:false},'立即撤销此分配？'),'link danger')));
      }
      card.append(targets);
    }
    if(m.roles.includes('person'))card.append(section('好友授权',p('为每位好友单独选择插件和用量上限。需要新增权限时，好友会重新确认。'),
      button('管理好友',()=>{tab='friends';render()},'link')));
    main.append(box('serviceGrid',left,box('serviceStack',card,article('号主私人工具',p('已有 '+data.tools.length+' 组私人工具，拥有独立的资料访问和调用权限。'),
      button('打开工具管理',()=>document.querySelector('[data-view="tools"]').click(),'link')))));
  }
  function games(){
    const info=article('二十一点报数',p('群友 @ 小鲸后发「报数 开局」，其他人发「报数 加入」。发起人发「报数 开始」后依次前进 1 到 3 格，每人有一次加速机会。先到 21 加 1 分。'),
      note('默认每个群独立计分。跨群联赛需要逐群授权，只允许已核验身份的圈内成员参加。'),
      button('管理游戏插件',()=>{tab='plugins';plugin='turns';render()},'link'));
    const list=data.grants.filter(x=>x.name==='turns'&&x.kind==='room');
    for(const v of list){
      const circles=data.circles.filter(c=>c.bindings.some(x=>x.kind==='room'&&x.target===v.target));
      const picker=select([['','仅限本群'],...circles.map(x=>[x.id,x.label+' · 圈内联赛'])],data.game.bindings.find(x=>x.room===v.target)?.circle||'');
      info.append(section(named('room',v.target),action(picker,button('应用',()=>ask('league',{room:v.target,circle:picker.value},'变更联赛会结束进行中的本局。确认切换？')))));
    }
    const rounds=article('对局与申诉');
    if(!data.game.rounds.length)rounds.append(empty('暂无对局。只有启用群回复并为该群分配游戏后才会开局。'));
    const phases={playing:'对局中',joining:'等待加入',finished:'已结算',timeout:'已超时',cancelled:'已取消'};
    for(const g of data.game.rounds)rounds.append(record(named('room',g.room),g.count+' 人 · 已到 '+g.total+(g.winner?' · '+g.winner+' 号获胜':''),flag(phases[g.state]||g.state)));
    for(const v of data.game.appeals)rounds.append(record('申诉 · '+named('room',v.room),stamp(v.stamp),v.status==='open'?button('确认已复核',()=>ask('appeal',{id:v.id},'只记录完成复核，不改变积分。'),'link'):flag('已复核',true)));
    rounds.append(action(button('导出对局摘要',async()=>download('game-summary.json',await call('game-export',{})),'link')));
    const records=article('最近的服务记录',p('仅记录操作类型、时间和状态。'));
    const titles={takeover:'本人接管',publication:'圈内条目',plugin:'插件',service:'好友服务',gallery:'图库'};
    const result={...labels,configure:'更新配置',verified:'已核验',fallback:'回退本地',withdrawn:'已撤回',enable:'启用',uninstall:'卸载',install:'安装',suspend:'已暂停'};
    for(const entry of data.audit.slice(0,10))records.append(record(titles[entry.kind]||'变更',stamp(entry.at)+' · '+entry.subject,flag(result[entry.state]||entry.state)));
    if(!data.audit.length)records.append(empty('暂无服务变更。'));
    main.append(box('serviceGrid',info,box('serviceStack',rounds,records)));
  }
})();
