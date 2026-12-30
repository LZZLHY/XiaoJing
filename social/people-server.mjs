import {TenantService} from './tenants.mjs';
import {serviceModel} from '../fish/gateway.mjs';
import {listen,requireLease} from '../core/rpc.mjs';
process.umask(0o077);
const host=new TenantService({root:'/spaces',model:serviceModel,permit:requireLease});
const close=await listen('/people/agents.sock',(op,b)=>host.dispatch(op,b));
setInterval(()=>host.sweep(),60000).unref();
for(const sig of ['SIGINT','SIGTERM'])process.on(sig,async()=>{await close();host.close();process.exit(0)});
