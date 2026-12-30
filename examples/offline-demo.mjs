// A complete in-memory conversation. No network, account, real credentials,
// previous database, or WeChat process is needed. No consent codes are printed.
import assert from 'node:assert/strict';
import {system,personA,personB,roomA,roomB,roomKey,personKey} from '../tests/social-fixture.mjs';
const app=await system(null);
const {host,social,save,enable,accept,configure,say,groups}=app;
try{
  assert.equal(await say(personA,'你好'),undefined);
  console.log('1  默认静默。未授权的好友没有收到回复。');
  await save(personA);
  await save(personB);
  await enable();
  await accept(personA);
  await accept(personB);
  assert.equal(host.enabledIds.size,0);
  const name='青柠茶';
  await say(personA,'记住 我喜欢'+name);
  const memory=await say(personA,'查看记忆');
  assert.ok(memory.includes(name));
  assert.ok(!(await say(personB,'查看记忆')).includes(name));
  console.log('2  群全部关闭时，两位同名好友仍能各用各的助手。甲的偏好只对甲可见。');
  await configure(roomA);await configure(roomB);
  const k=host.key,c=social.links.create(k,'春日读书会');
  social.links.change(k,c,'person',personKey(personA),true);
  for(const room of [roomA,roomB])social.links.change(k,c,'room',roomKey(room),true);
  const draft=social.links.preview(k,'owner',{circle:c,topic:'活动',members:true,
    groups:[roomKey(roomA)],days:7,body:'周六十点，在图书馆一楼集合。'});
  const item=social.links.publish(k,'owner',draft.token);
  const visible=await say(personA,'圈内资料');
  assert.match(visible,/图书馆/);assert.doesNotMatch(await say(personB,'圈内资料'),/图书馆/);
  await say(roomA,'我们在哪集合？');await say(roomB,'我们在哪集合？');
  assert.match(groups[0].text,/图书馆/);assert.doesNotMatch(groups[1].text,/图书馆/);
  assert.ok(!JSON.stringify(groups).includes(name));
  console.log('3  同一社交圈的两个群，只有明确选中的群可以使用活动信息。');
  social.links.withdraw(k,'owner',item);
  assert.doesNotMatch(await say(personA,'圈内资料'),/图书馆/);
  await say(roomA,'再看一下活动地点');assert.doesNotMatch(groups.at(-1).text,/图书馆/);
  console.log('4  发布者撤回条目后，私聊与群聊都不再检索该资料。');
  const result=await say(personA,'计算 (12+8)*4');assert.match(result,/80/);
  console.log('5  独立计算指令可用。全程没有向微信或模型服务发送请求。');
}finally{app.close()}
