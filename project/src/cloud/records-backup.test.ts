import {describe,it,expect,vi,beforeEach} from 'vitest';
import {rpc} from './client';
import {recordTables,listRecordsBackups,createRecordsBackup,downloadRecordsBackup,recordsBackupError} from './records-backup';
vi.mock('./client',()=>({rpc:vi.fn()}));
const businessId='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',id='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',actor='cccccccc-cccc-4ccc-8ccc-cccccccccccc';
async function fixture(){
 const tables=Object.fromEntries(recordTables.map(t=>[t,t==='liyanna_businesses'?[{id:businessId}]:[]]));
 const tableCounts=Object.fromEntries(recordTables.map(t=>[t,tables[t].length]));
 const canonical=JSON.stringify({schemaVersion:'liyanna.cloud-records.v1',businessId,sourceRevision:1,capturedAt:'2026-12-03T00:00:00Z',restoreMode:'isolated-only',postingAuthorized:false,tables,tableCounts,dispatchArchive:{installed:false,dispatches:[],attempts:[]},excluded:['authentication']});
 const bytes=new TextEncoder().encode(canonical),sha256=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),v=>v.toString(16).padStart(2,'0')).join('');
 return {businessId,metadata:{id,createdAt:'2026-12-03T00:00:00Z',createdBy:actor,sourceRevision:1,sha256,bytes:bytes.length,tableCounts},canonical,postingAuthorized:false};
}
beforeEach(()=>vi.mocked(rpc).mockReset());
describe('cloud record backup boundaries',()=>{
 it('validates IDs before making a request and binds creation to a retry identity',async()=>{
  await expect(createRecordsBackup('invalid',id)).rejects.toThrow();expect(rpc).not.toHaveBeenCalled();
  const a=await fixture();vi.mocked(rpc).mockResolvedValue({...a,canonical:null});expect(await createRecordsBackup(businessId,id)).toEqual(a.metadata);
  expect(rpc).toHaveBeenCalledWith('liyanna_records_backup',{p_business:businessId,p_action:'create',p_request:id});
 });
 it('lists metadata without requiring or exposing source payloads',async()=>{
  const a=await fixture();vi.mocked(rpc).mockResolvedValue({businessId,backups:[a.metadata],postingAuthorized:false});
  expect(await listRecordsBackups(businessId)).toEqual([a.metadata]);
 });
 it('checks exact bytes and SHA-256 before exporting',async()=>{
  const a=await fixture();vi.mocked(rpc).mockResolvedValue(a);
  expect(await downloadRecordsBackup(businessId,id)).toEqual({schemaVersion:'liyanna.cloud-records-export.v1',...a});
  vi.mocked(rpc).mockResolvedValue({...a,canonical:a.canonical+' '});await expect(downloadRecordsBackup(businessId,id)).rejects.toThrow(/integrity_failed/);
  vi.mocked(rpc).mockResolvedValue({...a,metadata:{...a.metadata,sha256:'0'.repeat(64)}});await expect(downloadRecordsBackup(businessId,id)).rejects.toThrow(/integrity_failed/);
 });
 it('rejects foreign scope, wrong backup identity and posting authorization',async()=>{
  const a=await fixture();for(const bad of [{...a,businessId:crypto.randomUUID()},{...a,metadata:{...a.metadata,id:crypto.randomUUID()}},{...a,postingAuthorized:true}]){
   vi.mocked(rpc).mockResolvedValue(bad);await expect(downloadRecordsBackup(businessId,id)).rejects.toThrow();
  }
 });
 it('rejects internal scope and count mismatches even with a recomputed checksum',async()=>{
  const a=await fixture(),payload=JSON.parse(a.canonical);payload.tables.liyanna_customers=[{business_id:crypto.randomUUID()}];payload.tableCounts.liyanna_customers=1;
  const canonical=JSON.stringify(payload),bytes=new TextEncoder().encode(canonical),sha256=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),v=>v.toString(16).padStart(2,'0')).join('');
  vi.mocked(rpc).mockResolvedValue({...a,canonical,metadata:{...a.metadata,sha256,bytes:bytes.length,tableCounts:payload.tableCounts}});
  await expect(downloadRecordsBackup(businessId,id)).rejects.toThrow(/scope_mismatch/);
 });
 it('limits metadata and sanitizes private provider errors',async()=>{
  const a=await fixture();vi.mocked(rpc).mockResolvedValue({businessId,backups:Array(11).fill(a.metadata),postingAuthorized:false});await expect(listRecordsBackups(businessId)).rejects.toThrow();
  expect(recordsBackupError(Error('private SQL password=secret'))).not.toContain('secret');
  expect(recordsBackupError(Error('records_backup_limit'))).toContain('Ten');
 });
});
