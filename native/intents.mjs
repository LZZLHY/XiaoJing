import {intentPrompt} from './intent-prompt.mjs';
import {actionById,operations,groupEligible,targetFields,multiFields,boolFields} from './catalog.mjs';
import {faces} from '../fish/faces.mjs';
import {privateText} from '../fish/journal.mjs';
const negative=/^(?:如果|假如|不要|不用|请勿|别|不准|禁止|测试|假设|为什么|能否介绍|如何|怎样|怎么|帮我解释)/;
const hint=/改(?:一下|个|下|成|为|掉|你的|一改)?|更换|换(?:一下|个|下|成|为|掉|你的)?|修改|设置|变更|发布|删除|发(?:个|一条)?朋友圈|转发|撤回|取消|移出|踢出|邀请|设为|设成|置顶|退出|发群公告|清空|重置|标记|拉黑|屏蔽|打开|关闭|开启|贴个|加为|加个|收藏|关注|同步|刷新/;
const target=/群名|群.*昵称|群公告|本群|这个群|你的昵称|群聊|群内|群管理|管理员|入群|进群|群成员|头像|朋友圈|联系人|公众号|私聊|私信|微信号|微信昵称|微信签名|微信状态|好友|给.*发消息|收藏|群备注|拍一拍|个性签名|群权限|群里的名字|加人|微信资料|置顶消息|黑名单/;
export const looksLikeChange=(s,group=false)=>!negative.test(s)&&
  (/^(?:微信操作|微信申请|申请微信|申请修改)/.test(s)||hint.test(s)&&target.test(s)&&(group||/微信|头像|朋友圈|公众号|群|好友|个性签名|拍一拍|联系人/.test(s)));
const exactPatterns=[
  ['room_alias',/(?:群里(?:面)?的?(?:昵称|名字)|群昵称|在(?:本群|这个群)的(?:名字|昵称)|本群昵称|群名片)(?:修改|更改|设置|改|换|叫|变|设)?(?:一下|成|为|叫|到|是|[：:\s])+\s*(.+)$/u],
  ['room_title',/(?:群名(?!片)(?:称)?|群的名字)(?:修改|更改|设置|改|换|叫|变|设)?(?:一下|成|为|叫|到|是|[：:\s])+\s*(.+)$/u],
  ['announcement',/(?:发布|设置|修改|改|发)(?:一下|个|一条|这个群的)?群公告(?:为|成|[：:\s])+\s*(.+)$/u],
  ['nickname',/(?:微信昵称|微信名)(?:修改|更改|设置|改|换|叫|变|设)?(?:一下|成|为|叫|到|是|[：:\s])+\s*(.+)$/u],
  ['signature',/(?:微信签名|个性签名)(?:修改|更改|设置|改|换|叫|变|设)?(?:一下|成|为|叫|到|是|[：:\s])+\s*(.+)$/u]
];
export async function intent(text,group,generate){
  if(!looksLikeChange(text,group))return null;
  if(privateText(text)||text.length>1400)throw Error('申请内容过长或含隐私凭据。');
  if(group&&/其他群|别的群|另一个群|朋友圈|公众号|私信|好友|联系人|微信昵称|个性签名|二维码|微信号|收藏|私聊|群发/.test(text))throw Error('群里只接受本群相关操作或小号头像申请。');
  if(/头像/.test(text)&&!/(同时|并且|以及|还要|然后)/.test(text)){
    const face=faces.find(f=>text.includes(f.id)||f.match.test(text)||text.includes(f.label));
    if(!face&&!group)throw Error('请在「微信操作」选择头像图片，或指定一个本地表情名称。');
    return {operation:'avatar',values:{},...(face?{face:face.id}:{quotedImage:true})};
  }
  for(const [id,re] of exactPatterns){
    const m=text.match(re);if(!m||!group&&id.startsWith('room_')||!group&&id==='announcement')continue;
    const value=m[1].trim().replace(/^[「“"]|[」”"。]$/g,'');
    if(value&&(!group||groupEligible(id)))return {operation:id,values:{value}};
  }
  if(group&&/(?:开启|打开|关闭)(?:本群|群)?(?:进群|入群)审批/.test(text))return {operation:'join_approval',values:{flag:!/关闭/.test(text)}};
  if(group&&/(?:清空|清除|撤下|删除)群公告/.test(text))return {operation:'clear_announcement',values:{}};
  if(group&&/(?:取消置顶|置顶)(?:这条|该条|引用的)?(?:消息|群消息)/.test(text))return /取消/.test(text)?{operation:'group_unpin',values:{}}:{operation:'group_pin',values:{replace:false}};
  if(group&&/(?:退出|离开)(?:这个群|本群)/.test(text))return {operation:'leave',values:{}};
  const parsed=text.match(/^微信操作\s+([a-z_]+)(?:\s+(\{[\s\S]*\}))?$/i);
  if(parsed&&!group){
    const spec=actionById.get(parsed[1]);if(!spec)throw Error('操作不在授权目录中。');
    return {operation:spec.id,values:parsed[2]?JSON.parse(parsed[2]):{}};
  }
  const choices=operations.filter(o=>!group||groupEligible(o.id)).filter(o=>!o.fields.includes('image'));
  const input={action:'native-intent',intent:text,group:!!group};
  let value;
  try{
    const reply=await generate({action:'chat',agent:input,...intentPrompt(input)});
    value=JSON.parse(reply.reply.trim().replace(/^\x60\x60\x60(?:json)?\s*|\s*\x60\x60\x60$/gi,''));
  }catch{throw Error('没有识别到唯一操作，请明确动作和对象，或使用私有面板。')}
  const spec=choices.find(o=>o.id===value?.operation);
  if(!spec||typeof value?.fields!=='object'||!value.fields)throw Error('没有可以提交的明确操作。');
  const values={},names={};
  for(const k of spec.fields){
    if(group&&['room','thread','pin','message'].includes(k))continue;
    const v=value.fields[k];
    if(targetFields.includes(k)){
      if(multiFields.includes(k)&&Array.isArray(v)&&v.length===0){values[k]=[];continue}
      if(typeof v!=='string'||!v.trim()||!text.includes(v))throw Error('请选择确切的对象，不能推断联系人或目标群。');
      names[k]=v;continue;
    }
    if(typeof v==='string'&&!text.includes(v)&&!['visibility','gender'].includes(k))throw Error('申请内容必须明确来自你的原话。');
    if(boolFields.includes(k)&&typeof v!=='boolean'||k==='visibility'&&v!=='only_me'&&!/公开|可见|不给|不给谁看|隐藏/.test(text))throw Error('请明确确认所需的开关和可见范围。');
    values[k]=v;
  }
  return {operation:spec.id,values,names};
}
