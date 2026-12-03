import {z} from 'zod';
import {rpc} from './client';
export const recordTables=['liyanna_businesses','liyanna_customers','liyanna_documents','liyanna_finbase_destinations','liyanna_finbase_destination_audit','liyanna_finbase_review_preparations','liyanna_finbase_review_approvals','liyanna_invoice_issuances','liyanna_invoice_voids'] as const;
const uuid=z.string().uuid();
const counts=z.record(z.enum(recordTables),z.number().int().nonnegative());
const metadata=z.object({id:uuid,createdAt:z.string().datetime({offset:true}),createdBy:uuid,sourceRevision:z.number().int().nonnegative(),sha256:z.string().regex(/^[0-9a-f]{64}$/),bytes:z.number().int().positive().max(50_000_000),tableCounts:counts}).strict();
export type RecordsBackupMetadata=z.infer<typeof metadata>;
export async function listRecordsBackups(businessId:string){
 uuid.parse(businessId);
 const result=z.object({businessId:z.literal(businessId),backups:z.array(metadata).max(10),postingAuthorized:z.literal(false)}).strict().parse(await rpc('liyanna_records_backup',{p_business:businessId,p_action:'list'}));
 return result.backups;
}
export async function createRecordsBackup(businessId:string,requestId:string){
 uuid.parse(businessId);uuid.parse(requestId);
 const result=z.object({businessId:z.literal(businessId),metadata,canonical:z.null(),postingAuthorized:z.literal(false)}).strict().parse(await rpc('liyanna_records_backup',{p_business:businessId,p_action:'create',p_request:requestId}));
 return result.metadata;
}
export async function downloadRecordsBackup(businessId:string,id:string){
 uuid.parse(businessId);uuid.parse(id);
 const result=z.object({businessId:z.literal(businessId),metadata,canonical:z.string().max(50_000_000),postingAuthorized:z.literal(false)}).strict().parse(await rpc('liyanna_records_backup',{p_business:businessId,p_action:'read',p_id:id}));
 if(result.metadata.id!==id)throw Error('backup_scope_mismatch');
 const bytes=new TextEncoder().encode(result.canonical);
 if(bytes.length!==result.metadata.bytes||bytes.length>50_000_000)throw Error('backup_integrity_failed');
 const hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),v=>v.toString(16).padStart(2,'0')).join('');
 if(hash!==result.metadata.sha256)throw Error('backup_integrity_failed');
 const payload=z.object({schemaVersion:z.literal('liyanna.cloud-records.v1'),businessId:z.literal(businessId),sourceRevision:z.literal(result.metadata.sourceRevision),
  capturedAt:z.string().datetime({offset:true}),restoreMode:z.literal('isolated-only'),postingAuthorized:z.literal(false),
  tables:z.record(z.enum(recordTables),z.array(z.record(z.string(),z.unknown())).max(50000)),tableCounts:counts,
  dispatchArchive:z.object({installed:z.boolean(),dispatches:z.array(z.record(z.string(),z.unknown())),attempts:z.array(z.record(z.string(),z.unknown()))}).strict(),
  excluded:z.array(z.string()),
 }).strict().parse(JSON.parse(result.canonical));
 for(const table of recordTables){
  const rows=payload.tables[table];
  if(rows.length!==result.metadata.tableCounts[table]||rows.length!==payload.tableCounts[table])throw Error('backup_count_mismatch');
  for(const row of rows)if(row[table==='liyanna_businesses'?'id':'business_id']!==businessId)throw Error('backup_scope_mismatch');
 }
 if(payload.tables.liyanna_businesses.length!==1)throw Error('backup_scope_mismatch');
 return {schemaVersion:'liyanna.cloud-records-export.v1' as const,...result};
}
export function recordsBackupError(error:unknown){
 const message=error instanceof Error?error.message:'';
 if(message.includes('owner_required'))return 'Only the current cloud business owner can create or download these backups.';
 if(message.includes('records_backup_limit'))return 'Ten cloud record snapshots are already stored. Download the needed snapshots and arrange administrator retention before creating more.';
 if(message.includes('records_backup_too_large'))return 'This complete snapshot exceeds the export limits of 50 MB or 50,000 records per category. Arrange an administrator database backup; no partial snapshot was saved.';
 return 'Cloud record backup could not be verified. Reload the saved backups before retrying. Your invoice and audit records have not changed.';
}
