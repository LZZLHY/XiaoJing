import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import fs from 'node:fs';
import net from 'node:net';
process.umask(0o077);
const link = '/web/';
fs.rmSync('/link/model.sock',{force:true});
for (const filename of ['web.sock','entry']) fs.rmSync(link+filename,{force:true});
const server = net.createServer(client=>{
  const upstream=net.createConnection(18327,'127.0.0.1');
  const close=()=>{client.destroy();upstream.destroy();};
  client.on('error',close);upstream.on('error',close);
  client.pipe(upstream).pipe(client);
});
server.listen(link+'web.sock');
const args=['/app/node_modules/@deepseek-ai/dsh/lib/bin.js','web','--patch','/app/dsh/patch.yml',
  '--no-open','--host','127.0.0.1','--port','18327'];
const child=spawn(process.execPath,args,{cwd:'/home/fish',stdio:['ignore','pipe','pipe']});
for(const stream of [child.stdout,child.stderr]) {
  createInterface({input:stream}).on('line',raw=>{
    const line=raw.replace(/\x1b\[[0-9;]*m/g,'');
    const m=line.match(/http:\/\/(?:127\.0\.0\.1|localhost):18327\/\?token=([A-Za-z0-9._~-]+)/);
    if(m){
      fs.writeFileSync(link+'entry',m[1],{mode:0o600}); console.log('DSH Web ready (private)');
    } else if(line.includes('[fish] model service mounted')) console.log('DSH model service ready');
    else if(!fs.existsSync(link+'entry') && /error|failed|invalid|Cannot |not found|startup report|exception|warning/i.test(line) &&
      !/token|cookie|secret|password|credential|https?:|authorization|api[_-]?key/i.test(line)) console.warn(line.slice(0,350));
  });
}
for (const sig of ['SIGINT','SIGTERM']) process.on(sig,()=>child.kill('SIGTERM'));
child.on('exit',code=>{server.close();process.exit(code??1);});
