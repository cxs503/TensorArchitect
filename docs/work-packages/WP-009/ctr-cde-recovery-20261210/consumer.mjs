/** Isolated local queue process. Its claim and results use the same persistent stores as the team API. */
import path from 'node:path';
import {openCdeD1,openFileR2} from '../../../../tests/helpers/cde-storage.mjs';
import {runCdeJob} from '../../../../server/cde-service.js';
const [folder,workspaceId,jobId,mode]=process.argv.slice(2);
const db=openCdeD1(path.join(folder,'team.sqlite'),{migrate:false}),bucket=await openFileR2(path.join(folder,'objects'));
try{
  const options=mode==='hold'?{compute:async()=>{process.send({claimed:true});await new Promise(()=>{});}}:{};
  // Keep the IPC channel referenced while a deliberately interrupted calculation waits.
  if(mode==='hold')process.on('message',()=>{});
  const result=await runCdeJob({workspaceId,jobId},{DB:db,BIM_BUCKET:bucket},options);
  process.send({result});
}finally{db.close();process.disconnect();}
