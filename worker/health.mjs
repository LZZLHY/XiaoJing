import net from 'node:net';
const s=net.createConnection('/agent/worker.sock',()=>s.write('PING\n'));
s.setTimeout(3000,()=>s.destroy(Error('timeout')));
s.on('error',()=>process.exit(1));s.on('data',d=>process.exit(d.toString().trim()==='PONG'?0:1));
