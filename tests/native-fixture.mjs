import {targetFields,boolFields,multiFields} from '../native/catalog.mjs';
import {stickerFile} from '../fish/faces.mjs';
export const context={privacyVersion:'v1',readStateVersion:'read-version',serverId:'33',recipientRef:'recipient',version:'one',upload:'upload-id',buttonKey:'menu-key',preparation:'preparation-id'};
export function sampleValues(o){
  const values={visibility:'only_me',gender:'male',value:'样例',when:'2090-05-23T15:00:00+08:00',language:'en',size:15,offset:0,
    target:'wx_fixture',region:'CN',flag:true,labels:[1],audience:[],button:4,members:['wx_m1','wx_m2'],room:'1324@chatroom',thread:'wx_peer',destination:'wx_other'};
  return Object.fromEntries(o.fields.map(k=>[k,k==='image'?stickerFile('wink').bytes.toString('base64'):values[k]??(boolFields.includes(k)?true:multiFields.includes(k)?[]:targetFields.includes(k)?'opaque-'+k:'示例')]));
}
