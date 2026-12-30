import net from 'node:net';
import fs from 'node:fs';
import {spawn} from 'node:child_process';
import {createInterface} from 'node:readline';
const path='/agent/worker.sock';
process.umask(0o077);
fs.rmSync(path,{force:true});
let busy=0;
const server=net.createServer(socket=>{
  socket.setTimeout(330000,()=>socket.destroy());
  let task,dead=false,timer;
  const close=()=>{
    if(dead)return;dead=true;clearTimeout(timer);
    if(task){busy--;task.kill('SIGKILL');}socket.destroy();
  };
  socket.on('error',close);socket.on('close',close);
  const lines=createInterface({input:socket,crlfDelay:Infinity});
  lines.on('line',s=>{
    if(dead)return;
    if(s==='PING'&&!task){socket.end('PONG\n');return;}
    if(s.length>125000){close();return;}
    if(!task){
      if(busy>=2){socket.end('{"type":"busy"}\n');return;}
      busy++;
      task=spawn(process.execPath,['--max-old-space-size=96','--permission','--allow-fs-read=/app','/app/task.mjs'],
        {cwd:'/app',stdio:['pipe','pipe','ignore'],env:{TZ:'Asia/Shanghai',LANG:'C.UTF-8'}});
      task.on('error',close);task.stdin.on('error',close);task.stdout.on('error',close);
      task.stdout.pipe(socket);task.once('close',()=>socket.end());
      timer=setTimeout(close,330000);
    }
    task.stdin.write(s+'\n');
  });
});
server.listen(path,()=>{fs.chmodSync(path,0o660);console.info('Sandbox agent ready');});
for(const signal of ['SIGTERM','SIGINT'])process.on(signal,()=>{server.close();process.exit(0)});
