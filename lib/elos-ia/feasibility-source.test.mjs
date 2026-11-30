import test from 'node:test';
import assert from 'node:assert/strict';
import { copyFeasibilitySource } from './attachments.ts';

const args={companyId:'company',projectId:'project',userId:'user',proposalId:'pending',turnId:'new-turn'};
const file={storage_path:'company/user/old-turn/study.pdf',file_name:'study.pdf',mime_type:'application/pdf',file_size:100};
function fixture({direct=false,original=true,proposal=true,copyError=false,source=file}={}){
 const queries=[],copies=[];
 const supabase={from(table){
   const filters={};queries.push({table,filters});
   const result=()=>({error:null,data:table==='ai_action_proposals'?(proposal?{id:'pending',payload:{study:{code:'PAR'}}}:null):table==='commercial_feasibility_studies'?[{id:'study',code:'PAR'}]:table==='commercial_feasibility_imports'?(original?{proposal_id:'original'}:null):table==='ai_action_attachments'?(direct||filters.proposal_id==='original'?[source]:[]):null});
   const q={select:()=>q,eq:(k,v)=>{filters[k]=v;return q;},ilike:(k,v)=>{filters[k]=v;return q;},limit:()=>q,maybeSingle:async()=>result(),then:(resolve)=>Promise.resolve(result()).then(resolve)};
   return q;
  },storage:{from:()=>({copy:async(from,to)=>{copies.push({from,to});return {error:copyError?{message:'missing'}:null};}})}};
 return {supabase,queries,copies};
}
test('re-reading a linked document creates a new audit path, scoped by company, project and uploader',async()=>{
 const f=fixture({direct:true});
 const [copy]=await copyFeasibilitySource({...args,supabase:f.supabase});
 assert.equal(copy.path,'company/user/new-turn/0-study.pdf');
 assert.equal(copy.fileName,'study.pdf');assert.equal(f.copies[0].from,file.storage_path);
 assert.deepEqual(f.queries[1].filters,{company_id:'company',project_id:'project',uploaded_by:'user',proposal_id:'pending'});
 assert.equal(f.queries.length,2);
});
test('a text-only proposal can recover the original imported document of the same code/project/user',async()=>{
 const f=fixture();await copyFeasibilitySource({...args,supabase:f.supabase});
 assert.deepEqual(f.queries.find(q=>q.table==='commercial_feasibility_imports').filters,{company_id:'company',project_id:'project',created_by:'user',study_id:'study'});
 assert.equal(f.queries.at(-1).filters.proposal_id,'original');
 assert.equal(f.copies.length,1);
});
test('unavailable or unscoped originals never fall back to chat-only extraction',async()=>{
 for(const settings of [{proposal:false},{original:false},{source:{...file,storage_path:'other/user/old-turn/study.pdf'}}]){
  const f=fixture(settings);await assert.rejects(copyFeasibilitySource({...args,supabase:f.supabase}));assert.equal(f.copies.length,0);
 }
 const f=fixture({copyError:true});await assert.rejects(copyFeasibilitySource({...args,supabase:f.supabase}),/não pôde ser recuperado/);
});
