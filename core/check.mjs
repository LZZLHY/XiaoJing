import {call} from './rpc.mjs';
const socket={people:'/people/agents.sock',ilink:'/ilink/owner.sock'}[process.argv[2]];
try{
  if(!socket||!(await call(socket,'health',{},3500)).ok)process.exit(1);
}catch{process.exit(1)}
