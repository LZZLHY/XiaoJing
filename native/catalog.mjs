// Declarative, closed set of business operations. Neither an LLM nor an HTTP
// caller supplies an HTTP method, a native path, account ID, or bearer token.
export const sections=['个人资料','群管理','会话','联系人','朋友圈','收藏','公众号','表情','消息'];
const catalog=[];
const add=(category,id,label,fields,scope='owner',risk='普通修改')=>catalog.push(Object.freeze({
  category,id,label,scope,risk,fields:fields?fields.split(' '):[]
}));
const mine=(id,title,f='',scope='owner',risk)=>add('个人资料',id,title,f,scope,risk);
mine('avatar','更换微信头像','image','avatar','所有联系人和群都可能看到');
mine('nickname','更改微信昵称','value');mine('signature','修改个性签名','value');mine('pat','修改拍一拍后缀','value');
mine('region','修改个人地区','country province city');mine('gender','修改个人性别','gender','owner','设置后无法回到未设置');
mine('cover','更换朋友圈封面','image offset');mine('status','发布微信状态','icon value visibility audience','owner','有效期 24 小时');
mine('end_status','结束微信状态');mine('reset_qr','重置个人二维码','','owner','旧个人二维码将失效');
mine('download_limit','调整自动下载上限','size','owner','仅修改这个客户端，单位 MiB');
const room=(id,title,f='',risk)=>add('群管理',id,title,'room'+(f?' '+f:''),'room',risk||'仅作用于所选群');
room('room_alias','修改我在群里的昵称','value','修改小号在本群的群昵称');
room('room_title','修改群名','value','全群可见');room('room_remark','设置群备注','value','仅小号自己可见');
room('room_save','保存到通讯录','flag');room('announcement','发布群公告','value','全群可见，可能通知成员');
room('clear_announcement','清除群公告','','清除本群公告');
room('join_approval','设置进群审批','flag','需要微信侧群管理权限');
room('admin_add','设为群管理员','member','授予指定成员管理权限，通常要求群主');
room('admin_remove','取消群管理员','member','取消指定成员管理权限');
room('member_add','邀请加入本群','members','成员可能收到入群邀请');
room('member_remove','移出群成员','members','移除选中的群成员，无法自动撤销');
room('group_pin','置顶群消息','message replace','置顶对全群可见，默认不替换旧置顶');
room('group_unpin','取消群消息置顶','pin');
room('leave','退出本群','','小号将离开此群，可能需要重新邀请');
room('group_refresh','刷新群资料和成员');room('members_refresh','刷新群成员');
add('群管理','create_group','创建新群','members value','owner','创建新群，至少选择两位联系人');
add('群管理','sync_groups','同步群列表','');
for(const [id,title,field] of [['mute','消息免打扰','flag'],['pin_chat','置顶聊天','flag'],['fold','折叠群聊','flag'],['read','标记已读',''],['unread','标记未读','']])
  add('会话',id,title,'thread'+(field?' '+field:''),'thread','对小号的当前会话生效');
for(const [id,title,f,risk] of [
 ['remark','修改好友备注','contact value'],['description','修改好友描述','contact value'],['star','设置星标朋友','contact flag'],
 ['block','加入或移出黑名单','contact flag','改变好友接收消息的权限'],['privacy','设置朋友权限','contact chatsOnly hideMine hideTheirs','改变聊天或朋友圈可见范围'],
 ['contact_labels','设置好友标签','contact labels','替换此人的全部标签'],['remark_image','设置备注图片','contact image'],['clear_image','删除备注图片','contact'],
 ['contact_remove','删除好友','contact','删除好友，聊天记录仍保留'],['add_friend','发送好友申请','target value','向指定微信号发送一条验证申请'],
 ['accept_friend','接受好友申请','request'],['clear_request','清除申请记录','request','仅删除本地申请记录'],
 ['label_add','创建好友标签','value'],['label_rename','重命名好友标签','label value'],['label_delete','删除好友标签','label','从所有使用此标签的好友中移除'],
 ['contact_refresh','刷新好友资料','contact'],['labels_refresh','刷新好友标签',''],['contacts_sync','同步好友列表','']
])add('联系人',id,title,f,'owner',risk);
for(const [id,title,f,risk] of [
 ['moment_text','发文字朋友圈','value visibility audience','按确认的可见范围发布'],
 ['moment_images','发图片朋友圈','image value visibility audience','发布图片和文字，按确认的可见范围展示'],
 ['moment_delete','删除自己的朋友圈','moment','实际删除自己的这条动态'],
 ['moment_pin','置顶或取消置顶朋友圈','moment flag'],['moment_like','点赞或取消点赞','moment flag'],
 ['moment_comment','评论朋友圈','moment value','作者及共同好友可能看到'],['moment_reply','回复朋友圈评论','moment comment value'],
 ['moment_uncomment','删除自己的评论','moment comment'],['moments_read','标记朋友圈已读',''],['notices_read','标记互动通知已读','']
])add('朋友圈',id,title,f,'owner',risk);
for(const [id,title,f] of [
 ['favorite_text','收藏文字','value'],['favorite_note','新建收藏笔记','value'],['favorite_message','收藏聊天消息','thread message'],
 ['favorite_delete','删除收藏','favorite'],['favorite_star','星标或取消星标收藏','favorite flag'],
 ['favorite_tag_add','给收藏加标签','favorite value'],['favorite_tag_remove','移除收藏标签','favorite value'],
 ['favorite_edit','修改收藏笔记正文','favorite value'],['favorite_rename','重命名收藏标签','tag value'],['favorite_drop_tag','删除收藏标签','tag']
])add('收藏',id,title,f,'owner',/delete|drop_tag/.test(id)?'删除后不能自动恢复':undefined);
for(const [id,title,f] of [
 ['official_add','关注公众号','target'],['official_remove','取消关注公众号','official'],['official_star','设置公众号星标','official flag'],
 ['official_menu','点击公众号菜单','official button'],['official_refresh','刷新公众号资料','official']
])add('公众号',id,title,f,'owner',id==='official_menu'?'向公众号提交菜单事件':undefined);
for(const [id,title,f] of [
 ['sticker_save','添加图片到我的表情','image'],['sticker_drop','移除我的表情','sticker'],['sticker_move','移动我的表情','sticker after'],
 ['pack_add','添加免费表情包','pack'],['pack_remove','移除表情包','pack'],['sticker_sync','同步表情库','']
])add('表情',id,title,f);
for(const [id,title,f] of [
 ['send_text','发送文字消息','thread value'],['send_image','发送图片消息','thread image'],['send_sticker','发送已收藏的表情','thread sticker'],
 ['quote','引用并回复消息','thread message value'],['recall','撤回自己发出的消息','thread message'],['reminder','设置消息提醒','thread message when'],
 ['cancel_reminder','删除消息提醒','reminder'],['translate','翻译消息','thread message language'],['untranslate','移除消息译文','thread message'],
 ['transcript','语音转文字','thread message'],['forward','转发单条消息','thread message destination']
])add('消息',id,title,f,'owner',/send_|quote|forward/.test(id)?'向指定会话真实发送，发送后不能保证可撤回':undefined);
export const operations=Object.freeze(catalog);
export const actionById=new Map(operations.map(x=>[x.id,x]));
export const groupEligible=id=>['room_alias','room_title','announcement','clear_announcement','join_approval','admin_add','admin_remove','member_remove',
  'group_pin','group_unpin','leave','group_refresh','members_refresh','mute','pin_chat','fold','avatar'].includes(id);
export const allowedInGroup=o=>o&&groupEligible(o.id);
export const fieldNames=Object.freeze({
  value:'新内容',image:'图片',flag:'开关',room:'目标群',thread:'目标会话',member:'群成员',members:'成员',pin:'已置顶消息',message:'目标消息',contact:'好友',
  target:'微信号或公众号 ID',request:'好友申请',label:'好友标签',labels:'好友标签列表',favorite:'收藏',tag:'收藏标签',moment:'朋友圈动态',comment:'评论',
  official:'公众号',button:'菜单按钮',sticker:'我的表情',after:'移动到哪张表情后',pack:'表情包',reminder:'消息提醒',destination:'转发到',
  visibility:'谁可以看',audience:'指定联系人',gender:'性别',country:'国家或地区',province:'省份',city:'城市',size:'上限（MiB）',offset:'封面垂直偏移',
  icon:'状态图标',when:'提醒时间',language:'目标语言',replace:'置顶已满时替换最早一条',chatsOnly:'仅聊天',hideMine:'不让对方看我的朋友圈',hideTheirs:'不看对方的朋友圈'
});
export const targetFields=['room','thread','member','members','message','pin','contact','labels','label','request','favorite','tag','moment','comment','official','button','sticker','after','pack','reminder','destination','icon','audience'];
export const boolFields=['flag','replace','chatsOnly','hideMine','hideTheirs'];
export const multiFields=['members','labels','audience'];
export const blankFields=new Set(['signature','pat','region','description','remark','room_remark','room_alias','create_group','moment_images','status']);
export const actionScope=(op,group)=>op&&(!group||allowedInGroup(op));
export const proofPattern=/^(?:确认微信|同意微信|执行微信|批准微信|取消微信|拒绝微信|查看微信申请|微信待确认|微信审批|微信待审批)(?:\s|$)/;
export function validImage(bytes){
  if(!(bytes instanceof Uint8Array)||!bytes.length||bytes.length>10*1024*1024)throw Error('图片上限为 10 MiB');
  const b=Buffer.from(bytes.buffer,bytes.byteOffset,Math.min(bytes.byteLength,16));
  if(b.subarray(0,8).toString('hex')==='89504e470d0a1a0a')return 'image/png';
  if(b[0]===255&&b[1]===216&&b[2]===255)return 'image/jpeg';
  if(['GIF89a','GIF87a'].includes(b.subarray(0,6).toString()))return 'image/gif';
  if(b.subarray(0,4).toString()==='RIFF'&&b.subarray(8,12).toString()==='WEBP')return 'image/webp';
  throw Error('仅支持 PNG、JPEG、GIF、WebP 图片');
}
