import fs from 'node:fs';
export const faces=Object.freeze([
  ['cheer','庆祝','庆祝|开心|耶|过了|庆功|好消息|成了|恭喜|太棒'],
  ['hmm','疑惑','疑惑|思考|不懂|问号|怀疑|仔细看|放大镜'],
  ['hug','抱抱','抱抱|安慰|拥抱|比心|爱心|心心|想你'],
  ['yes','收到','收到|敬礼|遵命|明白|交给我|好的'],
  ['laugh','大笑','大笑|笑死|哈哈哈|笑疯|笑哭|搞笑|爆笑'],
  ['flat','累趴','累趴|摸鱼|不想上班|好累|累死|躺平|下班|趴下'],
  ['night','晚安','晚安|睡觉|困了|睡啦|睡了|做个好梦|好梦'],
  ['wink','会意','眨眼|懂了|懂的|会意|调皮|嘿嘿|悄悄|得意'],
  ['wow','震惊','震惊|惊讶|天哪|惊呆|离谱|吃惊|哇塞']
].map(([id,label,re])=>({id,label,match:new RegExp(re,'u')})));
export const publicFaces=()=>faces.map(({id,label})=>({id,label}));
export const validFace=id=>faces.some(f=>f.id===id);
export function stickerFile(id){
  if(!validFace(id))throw Error('表情不存在');
  return {fileName:'xiaojing-'+id+'.png',bytes:fs.readFileSync(new URL('../stickers/'+id+'.png',import.meta.url))};
}
export const severe=/噩耗|去世|葬礼|死亡|重病|急救|重症|自杀|自残|活不下去|报警|家暴|被骗|挂失|事故|受伤|火灾|账号受限|封号|崩溃|报错|故障|严重|别发图|不要发图|不发表情|别发表情|不要表情/;
export function wantsFace(input){
  return !severe.test(input)&&/^(?:请|想看|给我|给咱|小鲸|帮我|能不能|再|你|来|发|一|个|张|整|配|只|要|想|[，,：:\s]){0,16}[^。！？?\n]{0,18}(?:表情包|表情图|贴纸|鲸鱼图|小鲸表情|发表情|来个表情|发张表情)/.test(input)&&
    !/怎么|为何|为什么|不能|测试是否|(?:别|不要|关闭|禁止|不要再|不用|无法|不许|没有|不会|不想).{0,6}(?:表情|贴纸)|支持|功能|能力|配置|插件|做一套/.test(input);
}
export function matchFace(input){
  const z=faces.find(f=>input.includes(f.id)||f.match.test(input));
  return z?.id||'wink';
}
export function splitFace(reply){
  const raw=String(reply||'');
  const selected=raw.match(/\[\[\s*face\s*:\s*([a-z]+)\s*\]\]\s*$/i)?.[1]?.toLowerCase();
  const text=raw.replace(/\[\[\s*face\s*:[^\]\n]{0,60}\]\]/gi,'').trim();
  return {text,face:validFace(selected)?selected:null};
}
export function allowAutomatic(mode,input,last,now=Date.now()){
  return mode==='auto'&&!severe.test(input)&&!/(?:https?:|排查|问题|命令|服务|原文|代码|算法|资料|文件|多少|公式|计算|搜索|查查|天气|记住|待办|笔记)/.test(input)&&input.length<190&&
    (!last||now-last>25*60000);
}
