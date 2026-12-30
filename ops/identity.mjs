// Offline one-time migration or rollback. Run only with core and old fish stopped.
import fs from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {credentials,projection,saveVault} from '../native/private.mjs';
process.umask(0o077);
const file=process.env.FISH_MIGRATION_ROOT||'/identity/binding.json';
const db=new DatabaseSync(process.env.FISH_MIGRATION_DB||'/data/fish.sqlite');
const read=k=>JSON.parse(db.prepare('SELECT v FROM kv WHERE k=?').get(k)?.v||'null');
const set=(k,v)=>db.prepare('INSERT OR REPLACE INTO kv(k,v) VALUES(?,?)').run(k,JSON.stringify(v));
const mode=process.argv[2],acc=read('account'),owner=read('owner');
if(!['migrate','rollback','check'].includes(mode))throw Error('specify mode');
db.exec('PRAGMA secure_delete=ON; BEGIN IMMEDIATE');
try{
  const stored=fs.existsSync(file)?JSON.parse(fs.readFileSync(file,'utf8')):{};
  if(acc?.isolated&&(!stored.account||stored.handle!==acc.handle||stored.owner!==owner))throw Error('binding mismatch');
  if(acc&&!acc.isolated&&mode==='migrate'){
    const v=credentials(acc,read('cursor'),read('context'));
    if(!owner||v.owner!==owner||stored.owner&&stored.owner!==owner)throw Error('identity mismatch');
    saveVault(file,v);set('account',projection(v));set('cursor',v.cursor);set('context',v.contextRef);
  }else if(acc?.isolated&&mode==='rollback'){
    set('account',stored.account);set('cursor',stored.history[read('cursor')]??stored.history[stored.cursor]);set('context',stored.context);
  }else if(!acc&&owner&&mode==='migrate')saveVault(file,{owner});
  db.exec('COMMIT; PRAGMA wal_checkpoint(TRUNCATE);');
  if(mode!=='check')db.exec('VACUUM; PRAGMA wal_checkpoint(TRUNCATE)');
  if(db.prepare('PRAGMA integrity_check').get().integrity_check!=='ok')throw Error('integrity');
  console.log(JSON.stringify({isolated:!!read('account')?.isolated,bound:!!read('account'),integrity:'ok'}));
}finally{db.close()}
