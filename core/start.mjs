import {model} from '../fish/gateway.mjs';
import {createKernel} from './kernel.mjs';
import {serveControl} from './control.mjs';
import {listen} from './rpc.mjs';
import {acquireLease} from '../social/store.mjs';
process.umask(0o077);
// Only one owner for private polling, the Rust event cursor and scheduled work.
const release=acquireLease('/data/consumer.lock.sqlite');
const runtime=createKernel({generate:model});
const {social}=runtime;
const closeLease=await listen('/authorize/lease.sock',async(op,b)=>{
  if(op!=='check')throw Error('invalid');
  return {ok:await social.direct.lease(b)};
});
await social.eraseRestored();
const closePortal=await listen('/portal/portal.sock',(op,b)=>social.portal(op,b));
const panel=await serveControl(runtime);
runtime.start();console.log('Control plane ready');
let stopping=false;
async function close(){
  if(stopping)return;stopping=true;
  const timer=setTimeout(()=>process.exit(1),16000);timer.unref();
  await Promise.allSettled([panel.close(),closeLease(),closePortal()]);
  await runtime.close();release();process.exit(0);
}
for(const sig of ['SIGTERM','SIGINT'])process.on(sig,()=>void close());
