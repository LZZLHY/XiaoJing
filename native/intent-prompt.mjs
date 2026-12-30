import {operations,groupEligible,fieldNames} from './catalog.mjs';
export function intentPrompt({intent:text,group}){
  if(typeof text!=='string'||text.length>1400||typeof group!=='boolean')throw Error('input');
  const choices=operations.filter(o=>(!group||groupEligible(o.id))&&!o.fields.includes('image'));
  const schema=choices.map(o=>[o.id,o.label,o.fields.filter(k=>!group||!['room','thread','message','pin'].includes(k))]);
  return {action:'chat',system:'只做分类，不能执行。仅将用户明确提出的单个微信操作转换为 JSON 对象，格式 {"operation":"操作编号","fields":{"字段":"原文"}}。对象名称、新内容只能逐字取自这条请求。开关用 true 或 false。不得猜测隐含授权或目标。拒绝、假设、含多个动作、信息不足、其他问题一律输出 {}。不允许任何命令或解释。'+
    (group?'本群由网关锁定，禁止指定群、联系人或其他会话。':'')+'\n字段含义 '+JSON.stringify(fieldNames)+'\n操作目录 '+JSON.stringify(schema),
    text:'只作分类的输入\n'+text};
}
