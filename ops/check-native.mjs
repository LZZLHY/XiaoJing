// Offline compatibility check. Supply the released interfaces/http/openapi.json.
// No network, bearer token, Docker connection or profile is used here.
import fs from 'node:fs';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {operations} from '../native/catalog.mjs';
import {nativeRequest} from '../native/operations.mjs';
import {sampleValues,context} from '../tests/native-fixture.mjs';
const bytes=fs.readFileSync(process.argv[2]);
assert.equal(createHash('sha256').update(bytes).digest('hex'),'c9e0f29e32425e24f5cb081800fbf8ebb15c270713bf8c5064eb75c7c90d48a6');
const doc=JSON.parse(bytes),schemas=doc.components.schemas;
const valid=(node,v)=>{
  if(!node)return false;
  if(node.$ref)return valid(schemas[node.$ref.split('/').at(-1)],v);
  if(node.oneOf||node.anyOf)return (node.oneOf||node.anyOf).some(x=>valid(x,v));
  if('const' in node)return v===node.const;
  const kind=(v===null?'null':Array.isArray(v)?'array':typeof v),types=[node.type].flat();
  if(node.type&&!types.includes(kind)&&!(Number.isInteger(v)&&types.includes('integer')))return false;
  if(v===null)return true;
  if(kind==='object'){
    if((node.required||[]).some(k=>!Object.hasOwn(v,k)))return false;
    return Object.entries(v).every(([k,x])=>node.properties?.[k]?valid(node.properties[k],x):node.additionalProperties!==false);
  }
  if(kind==='array')return v.every(x=>valid(node.items,x));
  if(kind==='number')return (node.minimum==null||v>=node.minimum)&&(node.maximum==null||v<=node.maximum);
  return true;
};
const report=[];
for(const o of operations){
  for(const flag of o.fields.includes('flag')?[true,false]:[true]){
    const spec=nativeRequest(o.id,{...sampleValues(o),flag},context),path='/v1/accounts/fish'+spec.path.split('?')[0];
    const pattern=Object.keys(doc.paths).filter(k=>doc.paths[k][spec.method.toLowerCase()]&&new RegExp('^'+k.replace(/\{[^}]+\}/g,'[^/]+')+'$').test(path))
      .sort((x,y)=>x.split('{').length-y.split('{').length)[0];
    assert.ok(pattern,o.id+' endpoint missing');
    const op=doc.paths[pattern][spec.method.toLowerCase()],code=Object.keys(op.responses)[0];
    assert.equal(code==='202',!!spec.track,o.id+' tracking mismatch '+code);
    assert.equal(!!(op.parameters||[]).find(p=>p.name==='Idempotency-Key'),spec.key,o.id+' key mismatch');
    const schema=op.requestBody?.content?.['application/json']?.schema;
    if(spec.raw)assert.ok(op.requestBody.content['image/*'],o.id);
    else if(spec.body!==undefined)assert.ok(valid(schema,spec.body),o.id+' payload');
    else assert.ok(!op.requestBody?.required,o.id+' requires body');
    report.push([o.id,spec.method,pattern,code,spec.track||'direct']);
  }
}
if(process.argv[3])fs.writeFileSync(process.argv[3],JSON.stringify(report,null,2)+'\n');
console.log(JSON.stringify({release:'4.18.0',operations:new Set(report.map(x=>x[0])).size,variants:report.length,async:report.filter(x=>x[3]==='202').length,verified:true}));
