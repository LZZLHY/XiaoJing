import test from 'node:test';
import assert from 'node:assert/strict';
import {openStore} from '../fish/pond.mjs';
import {SocialStore,hash} from '../social/store.mjs';
import {Circles} from '../social/circles.mjs';
import {Registry,manifests} from '../extensions/registry.mjs';
import {Turns} from '../extensions/turns.mjs';
import {Gallery} from '../extensions/gallery.mjs';
import {sha,sanitizedPng,safeMedia} from '../native/media.mjs';
import {stickerFile} from '../fish/faces.mjs';
const account=hash('agent'),room=hash('one'),other=hash('two'),p=hash('player'),b=hash('bob');
function setup(t){
  const st=openStore(':memory:');let now=Date.now();
  const s=new SocialStore(st,{clock:()=>now}),r=new Registry(s),g=new Turns(r),links=new Circles(s);
  r.onStop=(name,scope)=>{if(name==='turns')g.cancel(scope)};
  t.after(()=>{s.close();st.close()});
  const add=id=>r.assign('turns',account,'room',id,true);
  const play=(actor,cmd,id=Math.random(),dest=room)=>g.event(account,{room:dest,actor,member:hash([dest,actor]),id:hash(id)},'报数 '+cmd);
  const gallery=()=>{r.configure('gallery','configure',{endpoint:'https://gallery.example.org/find'});r.configure('gallery','enable');r.assign('gallery',account,'room',room,true)};
  return {s,r,g,links,add,play,gallery,advance:t=>now+=t};
}
test('plugin installation, assignment, enablement, retraction and manifest change are separate decisions',t=>{
  const {s,r,add}=setup(t);
  assert.throws(()=>add(room));r.configure('turns','enable');
  const token=()=>r.token('turns',account,'room',room);
  assert.equal(token(),null);add(room);const first=token();assert.ok(first);
  assert.throws(()=>r.assign('turns',account,'person',p,true));
  assert.throws(()=>r.replacePerson(account,p,['jobs']));
  r.replacePerson(account,p,['chat','jobs','compute']);assert.ok(r.token('compute',account,'person',p));
  r.configure('chat','suspend');assert.equal(r.token('compute',account,'person',p),null);
  r.configure('turns','suspend');r.configure('turns','enable');assert.equal(token(),null);add(room);assert.notEqual(token(),first);
  new Registry(s,manifests.map(m=>m.name==='turns'?{...m,version:'2.0',required:[...m.required,'network']} : m));
  assert.equal(token(),null);
  r.configure('turns','uninstall');assert.throws(()=>r.configure('turns','enable'));r.configure('turns','install');
  assert.equal(r.row('turns').state,'installed');
});
test('deterministic turns replay without extra points, survive a restart, and isolate parallel rooms',t=>{
  const {r,g,add,play,s,advance}=setup(t);
  r.configure('turns','enable');add(room);add(other);
  play(p,'开局');play(b,'加入');play(p,'开始');play(p,'开局',101,other);
  assert.match(play(b,'3'),/没轮到/);assert.match(play(p,'3',1),/已到 3/);
  assert.equal(play(p,'3',1),play(p,'3',1));
  for(let i=1;i<6;i++)play(i%2===0?p:b,'3');
  const result=play(p,'3',23);assert.match(result,/获得 1/);
  assert.equal(new Turns(r).event(account,{room,member:hash([room,p]),actor:p,id:hash(23)},'报数 3'),result);
  assert.match(play(p,'积分'),/为 1/);assert.match(play(p,'积分',22,other),/为 0/);
  assert.equal(s.one('SELECT COUNT(*) AS n FROM turn_scores').n,1);
  assert.match(play(b,'申诉'),/已登记/);const appeal=g.dashboard(account).appeals[0];
  g.resolve(account,appeal.id);assert.equal(g.dashboard(account).appeals[0].status,'reviewed');
  advance(700000);g.expire();assert.match(play(p,'进度',26,other),/没有进行中/);
});
test('league requires explicit grants for each room and verified circle membership',t=>{
  const {s,r,g,links,add,play}=setup(t);
  const c=links.create(account,'报数会');r.configure('turns','enable');
  for(const x of [p,b]){s.person(account,x,'同名');links.change(account,c,'person',x,true)}
  for(const x of [room,other]){add(x);links.change(account,c,'room',x,true);g.bind(account,x,c)}
  play(p,'开局');assert.match(play(hash('guest'),'加入'),/只接受/);
  assert.match(play(b,'加入',88,other),/2 号/);
  play(p,'开始');play(p,'加速');assert.match(play(b,'1',31,other),/已到 5/);
  r.assign('turns',account,'room',room,false);assert.match(play(b,'进度',32,other),/没有进行中/);
});
test('gallery sends only one tag, validates image, license and provenance, removes ancillary data and suppresses a duplicate',async t=>{
  const {r,gallery,advance}=setup(t);gallery();
  const data=stickerFile('wink').bytes,seen=[];
  const fetch=async url=>{
    seen.push(url);
    return url.includes('/find')?JSON.stringify({items:[{tag:'wink',source:'https://gallery.example.org/about',license:'CC0-1.0',media:'/pic.png',sha256:sha(data)}]}):data;
  };
  const img=new Gallery(r,fetch),scope={account,kind:'room',target:room,text:'不能外传'};
  const pick=await img.resolve(scope,'wink');assert.deepEqual(seen,['https://gallery.example.org/find?tag=wink','https://gallery.example.org/pic.png']);
  assert.deepEqual(safeMedia(pick.asset).bytes,sanitizedPng(data));assert.ok(pick.valid());
  advance(30000);assert.equal(await img.resolve(scope,'wink'),null);
  r.configure('gallery','configure',{endpoint:'https://images.example.org/find'});assert.equal(pick.valid(),false);
  assert.throws(()=>r.configure('gallery','configure',{endpoint:'https://127.0.0.1/api'}));
  assert.throws(()=>safeMedia({...pick.asset,digest:'not-a-digest'}));
});
test('gallery rejects redirects, tampered bytes, unrelated domains and permission loss during a request',async t=>{
  const {r,gallery}=setup(t);gallery();
  const data=stickerFile('wink').bytes;
  const scope={account,kind:'room',target:room};
  for(const mode of ['different','corrupt','unlicensed','revoke']){
    let calls=0;
    const img=new Gallery(r,async(url,opts)=>{
      calls++;assert.equal(opts.redirects,0);
      if(calls===1)return JSON.stringify({items:[{tag:'wink',source:'https://gallery.example.org/source',license:mode==='unlicensed'?'restricted':'owned',
        media:mode==='different'?'https://other.example.org/image.png':'/same.png',sha256:sha(data)}]});
      if(mode==='revoke')r.assign('gallery',account,'room',room,false);
      return mode==='corrupt'?Buffer.from('not an image'):data;
    });
    assert.equal(await img.resolve(scope,'wink'),null);
    if(['different','unlicensed'].includes(mode))assert.equal(calls,1);
  }
});
