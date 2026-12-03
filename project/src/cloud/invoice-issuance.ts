import {z} from 'zod';
import {rpc} from './client';
import {invoiceIssuedV1} from '../integrations/finbase/contracts';
import {destinationConfigSchema} from './finbase-destination';

const uuid=z.string().uuid(),timestamp=z.string().datetime({offset:true});
const recordSchema=z.object({
 id:uuid,preparationId:uuid,approvalId:uuid,documentId:uuid,documentRevision:z.number().int().nonnegative(),documentNumber:z.string().min(1).max(80),
 sourceCanonical:z.string().max(5_000_000),sourceSha256:z.string().regex(/^[0-9a-f]{64}$/),event:invoiceIssuedV1,
 destinationRevision:z.number().int().positive(),destination:destinationConfigSchema,issuedBy:uuid,issuedAt:timestamp,
 void:z.object({id:uuid,reason:z.string().trim().min(3).max(500),voidedBy:uuid,voidedAt:timestamp}).strict().nullable(),
}).strict();
const resultSchema=z.object({businessId:uuid,preparationId:uuid,documentId:uuid,status:z.enum(['not_issued','issued','voided']),record:recordSchema.nullable(),postingAuthorized:z.literal(false),customerDeliveryVerified:z.literal(false)}).strict();
export type InvoiceIssuance=z.infer<typeof resultSchema>;
const cursorSchema=z.object({issuedAt:timestamp,id:uuid}).strict();
const summarySchema=z.object({id:uuid,preparationId:uuid,documentId:uuid,documentNumber:z.string().min(1).max(80),documentRevision:z.number().int().nonnegative(),issuedAt:timestamp,status:z.enum(['issued','voided'])}).strict();
export type IssuanceSummary=z.infer<typeof summarySchema>;
export type IssuanceCursor=z.infer<typeof cursorSchema>;
export async function issuanceHistory(businessId:string,cursor:IssuanceCursor|null=null){
 uuid.parse(businessId);if(cursor)cursorSchema.parse(cursor);
 const result=z.object({businessId:uuid,records:z.array(summarySchema).max(20),nextCursor:cursorSchema.nullable(),postingAuthorized:z.literal(false)}).strict().parse(await rpc('liyanna_invoice_issuance_history',{
  p_business:businessId,p_before:cursor?.issuedAt??null,p_before_id:cursor?.id??null,
 }));
 if(result.businessId!==businessId)throw Error('issuance_scope_mismatch');
 if(new Set(result.records.map(r=>r.id)).size!==result.records.length)throw Error('invalid_history_page');
 const last=result.records.at(-1);
 if(result.nextCursor&&(!last||result.nextCursor.id!==last.id||result.nextCursor.issuedAt!==last.issuedAt))throw Error('invalid_history_page');
 if(cursor&&result.records.some(r=>r.id===cursor.id))throw Error('invalid_history_page');
 return result;
}

export async function invoiceIssuance(input:{businessId:string;preparationId:string;documentId:string;action:'read'|'issue'|'void';confirmed?:boolean;issuanceId?:string;reason?:string}){
 uuid.parse(input.businessId);uuid.parse(input.preparationId);uuid.parse(input.documentId);
 z.enum(['read','issue','void']).parse(input.action);
 if(input.action!=='read'&&input.confirmed!==true)throw Error('issuance_confirmation_required');
 if(input.action==='void'){uuid.parse(input.issuanceId);z.string().trim().min(3).max(500).parse(input.reason);}
 const result=resultSchema.parse(await rpc('liyanna_invoice_issuance',{
  p_business:input.businessId,p_preparation:input.preparationId,p_action:input.action,p_confirmed:input.confirmed===true,
  p_issuance:input.action==='void'?input.issuanceId:null,p_reason:input.action==='void'?input.reason!.trim():null,
 }));
 if(result.businessId!==input.businessId||result.preparationId!==input.preparationId||result.documentId!==input.documentId)throw Error('issuance_scope_mismatch');
 const record=result.record;
 if((result.status==='not_issued')!==(record===null)||(record&&((result.status==='voided')!==(record.void!==null))))throw Error('invalid_issuance_state');
 if(input.action==='issue'&&(!record||record.preparationId!==input.preparationId))throw Error('invalid_issuance_state');
 if(input.action==='void'&&(!record||record.id!==input.issuanceId||result.status!=='voided'||record.void?.reason!==input.reason!.trim()))throw Error('invalid_issuance_state');
 if(record){
  const event=record.event;
  if(record.documentId!==input.documentId||event.documentId!==input.documentId||event.eventId!==record.preparationId||event.businessId!==input.businessId||event.tenantId!==input.businessId||event.revision!==record.documentRevision||event.documentNumber!==record.documentNumber||event.currency!==record.destination.currency)throw Error('issuance_scope_mismatch');
  const source=JSON.parse(record.sourceCanonical);
  if(source?.businessId!==input.businessId||source?.id!==input.documentId||source?.business?.id!==input.businessId||source?.type!=='invoice'||source?.revision!==record.documentRevision||source?.number?.trim()!==record.documentNumber||source?.currency!==event.currency||source?.issueDate!==event.issuedOn)throw Error('issuance_scope_mismatch');
  const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(record.sourceCanonical));
  const hash=Array.from(new Uint8Array(digest),v=>v.toString(16).padStart(2,'0')).join('');
  if(hash!==record.sourceSha256)throw Error('issuance_integrity_failed');
 }
 return result;
}

export function issuanceError(error:unknown){
 const message=error instanceof Error?error.message:'';
 if(message.includes('current_owner_approval_required'))return 'A current owner approval of this exact cloud revision is required. Check its review approval first.';
 if(message.includes('already_issued'))return 'This invoice or its number already has an issuance record. Reload it; corrections need a new invoice with a new number.';
 if(message.includes('void_reason_conflict'))return 'This issuance was already voided with a different reason. Reload its retained history.';
 if(message.includes('void_reason_required'))return 'Enter a reason between 3 and 500 characters.';
 if(message.includes('invalid_issuance_source'))return 'Add a business name and item descriptions, then sync and review a new invoice revision.';
 if(message.includes('owner_required'))return 'Only the current cloud business owner can issue or void an invoice snapshot.';
 return 'The issuance result could not be verified. Reload its status before trying again. Accounting posting remains disabled.';
}
