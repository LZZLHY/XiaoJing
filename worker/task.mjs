import {createInterface} from 'node:readline';
import {perform} from './engine.mjs';
const lines=createInterface({input:process.stdin,crlfDelay:Infinity})[Symbol.asyncIterator]();
const get=async()=>{const item=await lines.next();if(item.done||item.value.length>125000)throw Error('closed');return JSON.parse(item.value)};
const emit=obj=>process.stdout.write(JSON.stringify(obj)+'\n');
try{
  const task=await get();
  const final=await perform(task,async q=>{emit(q);return get()});
  emit({type:'done',answer:final});
}catch{emit({type:'failed'});}
finally{process.stdin.destroy();}
