'use strict';
(()=>{
  const {el,into,box,h,p,small,note,button,action,select,input,field,check,flag,section,article,empty,choice,stamp}=PondUI;
  const root=$('wxBody'),call=(op,b)=>api('wx/'+op,b);
  let data,chosen='avatar',category='个人资料',query='',reload;
  const fileData=file=>new Promise((resolve,reject)=>{
    const r=new FileReader();r.onload=()=>resolve(r.result);r.onerror=()=>reject(Error('无法读取本地图片'));r.readAsDataURL(file);
  });
  const parents=(k,id)=>k==='member'||k==='members'&&id==='member_remove'||k==='pin'?'room':k==='message'?(id==='group_pin'?'room':'thread'):k==='comment'?'moment':k==='button'?'official':'';
  async function load(onlyHistory=false){
    clearTimeout(reload);data=await call('state');
    if(onlyHistory&&$('wxHistory'))$('wxHistory').replaceWith(history());else render();
    if(data.history.some(x=>['pending','verifying','submitted'].includes(x.status)))reload=setTimeout(()=>{if(!$('wxadmin').hidden&&authenticated)load(true).catch(()=>{})},12000);
  }
  window.wechatOpen=()=>load().catch(e=>{root.replaceChildren(note(e.message,'warm'))});
  $('wxRefresh').onclick=()=>load(true).catch(e=>toast(e.message));
  function render(){
    const head=box('serviceHead stopped',box('',el('strong','','微信小号 · '+data.operations.length+' 项日常操作'),
      p('这里可以准备申请。微信收到你的专属私聊确认后才会修改，后台不会自动重试结果不明的操作。')),flag('仅本人可批准',true));
    const cats=box('wxChoice'),list=el('div','sList'),details=box('serviceStack');
    const search=input(query,'搜索操作，例如群昵称','search');search.setAttribute('aria-label','搜索微信操作');
    const draw=()=>{
      list.replaceChildren();
      const rows=data.operations.filter(x=>query?x.label.includes(query)||x.id.includes(query.toLowerCase()):x.category===category);
      for(const o of rows)list.append(choice(o.label,'',small('→'),()=>{chosen=o.id;draw();drawForm()},chosen===o.id));
      if(!rows.length)list.append(empty('没有匹配的操作。'));
    };
    for(const c of data.sections)cats.append(button(c,()=>{category=c;chosen=data.operations.find(x=>x.category===c).id;query='';render()},c===category?'chosen':''));
    search.oninput=()=>{query=search.value.trim();draw()};
    const drawForm=()=>{details.replaceChildren(formFor(data.operations.find(o=>o.id===chosen)),history())};
    draw();drawForm();
    root.replaceChildren(head,box('serviceGrid',article('操作目录',cats,search,list),details));
  }
  function targets(o,key,selected,reset){
    const title=data.fieldNames[key],multi=data.multiFields.includes(key);
    const parent=parents(key,o.id);
    const hint=small(multi?'可选择多个对象':'尚未选择');
    const panel=box('wxTarget',el('strong','',title),hint),options=box('sList');
    const search=input('','按名称筛选','search');search.setAttribute('aria-label','筛选'+title);
    const map=new Map();let generation=0;
    const change=()=>{
      selected[key]=multi?[...map.keys()]:[...map.keys()][0]||'';
      hint.textContent=map.size?[...map.values()].join('、'):key==='after'?'放在首位':multi?'没有选中对象':'尚未选择';
      reset(key);
    };
    const fetch=async(offset=0)=>{
      if(parent&&!selected[parent])throw Error('请先选择'+data.fieldNames[parent]);
      const n=++generation;
      const rows=await call('targets',{operation:o.id,field:key,selected:{...selected},search:search.value.trim(),offset});
      if(generation!==n)return;
      options.replaceChildren();
      for(const x of rows.items){
        if(multi){
          const c=check(x.label,map.has(x.ref));
          c.node.onchange=()=>{if(c.node.checked)map.set(x.ref,x.label);else map.delete(x.ref);change()};options.append(c.label);
        }else options.append(button(x.label,()=>{map.clear();map.set(x.ref,x.label);change();options.replaceChildren()},'sItem'));
      }
      if(!rows.items.length)options.append(empty('没有可以操作的对象。'));
      const nav=action();
      if(offset>0)nav.append(button('上一页',()=>fetch(offset-100),'link'));
      if(offset+rows.items.length<rows.total)nav.append(button('下一页',()=>fetch(offset+100),'link'));
      options.append(nav);
    };
    const clear=()=>{generation++;map.clear();options.replaceChildren();change()};
    const bar=action(search,button('选择'+title,()=>fetch()),button('清除',clear,'link'));
    panel.append(bar,options);change();
    return {panel,clear};
  }
  function formFor(o){
    const fields=box('wxForm'),selected={},controls={},readers={};
    const card=article(o.label,p('本次范围 · '+o.risk),note('对象通过微信网关核验。只有点击选择时，才会读取对应的候选列表。','tint'),fields);
    const reset=k=>{
      for(const key of o.fields)if(parents(key,o.id)===k)controls[key]?.clear();
    };
    for(const k of o.fields){
      const title=data.fieldNames[k];
      if(data.targetFields.includes(k)){
        const c=targets(o,k,selected,reset);controls[k]=c;fields.append(c.panel);
        readers[k]=()=>selected[k];continue;
      }
      if(k==='image'){
        const choose=input('','','file');choose.accept='image/jpeg,image/png,image/webp,image/gif';
        const preview=el('img','wxPreview');preview.alt='本次申请的候选图片';preview.hidden=true;
        let bytes,version=0;choose.onchange=async()=>{
          const current=++version;bytes=null;preview.hidden=true;preview.removeAttribute('src');
          const file=choose.files[0];
          if(!file||file.size>10*1024*1024||!/^image\/(png|webp|gif|jpeg)$/.test(file.type)){toast('请使用 10 MiB 以内的 PNG、JPEG、WebP 或 GIF 图片。');return}
          try{const url=await fileData(file);if(version!==current)return;bytes=url.split(',')[1];preview.src=url;preview.hidden=false}catch(e){toast(e.message)}
        };
        fields.append(field('图片 · 最大 10 MiB',choose),preview);
        readers[k]=()=>{if(!bytes)throw Error('请先选择要提交的图片。');return bytes};continue;
      }
      if(data.boolFields.includes(k)){
        const option=select([['','请选择'],['on','开启'],['off','关闭']],k==='replace'?'off':'');
        fields.append(field(title,option));readers[k]=()=>{if(!option.value)throw Error('请明确设置'+title);return option.value==='on'};continue;
      }
      let node;
      if(k==='visibility')node=select([['only_me','仅自己可见'],['visible_to','仅指定好友'],['hidden_from','对指定好友隐藏'],['everyone','允许查看的全部联系人']]);
      else if(k==='gender')node=select([['','请选择'],['male','男'],['female','女']]);
      else if(k==='when')node=input('','','datetime-local');
      else if(k==='size'||k==='offset'){node=input(k==='offset'?'0':'5','','number');node.step=k==='offset'?'0.1':'1'}
      else node=input(k==='language'?'zh':'',k==='value'&&data.blank.includes(o.id)?'留空将清除或不填写此字段':'请输入'+title,k==='value'?'textarea':'text');
      fields.append(field(title,node));
      readers[k]=()=>{
        if(k==='when'&&node.value)return new Date(node.value).toISOString();
        if(k==='size'||k==='offset')return +node.value;
        if(!node.value&&!data.blank.includes(o.id))throw Error('请填写'+title);
        return node.value;
      };
    }
    if(o.fields.includes('visibility'))fields.append(note('选「仅自己」或「全部联系人」时请清空指定联系人。发布后无法保证收回。','warm'));
    if(o.id==='avatar')fields.append(note('这是整个微信账号的头像。所有会话都可能展示新头像。','warm'));
    const result=el('div');
    card.append(section('向号主发送核对申请',p('只发送到已经绑定的本人私聊。核对有效期 10 分钟，面板中无法直接批准。'),
      action(button('发送到本人私聊核对',async()=>{
        const values=Object.fromEntries(Object.entries(readers).map(([k,read])=>[k,read()]));
        if(!confirm('将「'+o.label+'」核对申请发到号主专属私聊？现在不会执行微信修改。'))return;
        const r=await call('submit',{operation:o.id,values,confirm:true});
        result.replaceChildren(note(r.delivered?'已发送申请 #'+r.id+'。请在绑定私聊核对详情。':'微信未确认收到预览。发「查看微信申请 '+r.id+'」可重新核对，尚未执行修改。',r.delivered?'tint':'warm'));
        await load(true);
      },'main')),result));
    return card;
  }
  function history(){
    const list=article('申请与回执');list.id='wxHistory';
    if(!data.history.length)list.append(empty('尚无操作申请。微信接受消息不代表对方已读。'));
    for(const r of data.history){
      const row=el('details','wxTicket'),meta=into(el('span'),el('b','',r.label),small('#'+r.id+' · '+(r.origin==='group'?'群申请':'本人申请')+' · '+stamp(r.stamp)));
      row.append(into(el('summary'),meta,flag(r.statusLabel,['needs_review','failed','stale'].includes(r.status)?false:['accepted','verified'].includes(r.status)?true:undefined)));
      if(r.detail)row.append(el('pre','',[r.scope,r.before?'当前 · '+r.before:'',r.detail].filter(Boolean).join('\n')));
      row.append(p('回执标识 '+r.short+' · 最后更新 '+stamp(r.updated)));
      if(r.status==='pending')row.append(action(button('取消申请',async()=>{if(confirm('作废这条微信申请？')){await call('cancel',{id:r.id});await load(true)}},'link danger')));
      list.append(row);
    }
    return list;
  }
})();
