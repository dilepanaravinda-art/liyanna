import {describe,it,expect,vi,beforeEach} from 'vitest';
import {rpc} from './client';
import {invoiceIssuance,issuanceError,issuanceHistory} from './invoice-issuance';
vi.mock('./client',()=>({rpc:vi.fn()}));
const businessId='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',preparationId='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',documentId='cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const input={businessId,preparationId,documentId,action:'read' as const};
const date='2026-12-03T00:00:00Z';
async function fixture(){
 const sourceCanonical=JSON.stringify({id:documentId,businessId,business:{id:businessId},type:'invoice',revision:1,number:'INV-1',currency:'LKR',issueDate:'2026-12-03'});
 const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(sourceCanonical));
 return {businessId,preparationId,documentId,status:'issued',postingAuthorized:false,customerDeliveryVerified:false,record:{id:crypto.randomUUID(),preparationId,approvalId:crypto.randomUUID(),documentId,documentRevision:1,documentNumber:'INV-1',sourceCanonical,sourceSha256:Array.from(new Uint8Array(digest),v=>v.toString(16).padStart(2,'0')).join(''),event:{schemaVersion:'1.0',eventId:preparationId,occurredAt:date,tenantId:businessId,businessId,source:'liyanna',documentId,documentNumber:'INV-1',customerRef:crypto.randomUUID(),currency:'LKR',issuedOn:'2026-12-03',dueOn:null,total:'100.00',taxTotal:'0.00',revision:1},destinationRevision:1,destination:{companyId:'company',companyLabel:'Company',currency:'LKR',revenueCategory:'services'},issuedBy:crypto.randomUUID(),issuedAt:date,void:null as null|{id:string;reason:string;voidedBy:string;voidedAt:string}}};
}
beforeEach(()=>vi.mocked(rpc).mockReset());
describe('invoice issuance RPC and snapshot integrity',()=>{
 it('requires separate confirmation and a bounded void reason before mutation',async()=>{
  await expect(invoiceIssuance({...input,action:'issue'})).rejects.toThrow(/confirmation_required/);
  await expect(invoiceIssuance({...input,action:'void',confirmed:true,issuanceId:crypto.randomUUID(),reason:'ab'})).rejects.toThrow();
  expect(rpc).not.toHaveBeenCalled();
 });
 it('validates an immutable issued source hash and requests exact scope',async()=>{
  const result=await fixture();vi.mocked(rpc).mockResolvedValue(result);
  expect(await invoiceIssuance(input)).toEqual(result);
  expect(rpc).toHaveBeenCalledWith('liyanna_invoice_issuance',{p_business:businessId,p_preparation:preparationId,p_action:'read',p_confirmed:false,p_issuance:null,p_reason:null});
 });
 it('rejects changed source bytes without a matching checksum',async()=>{
  const result=await fixture();result.record.sourceCanonical+=' ';vi.mocked(rpc).mockResolvedValue(result);
  await expect(invoiceIssuance(input)).rejects.toThrow(/integrity_failed/);
 });
 it('rejects foreign business, preparation or document responses',async()=>{
  for(const key of ['businessId','preparationId','documentId']){
   vi.mocked(rpc).mockResolvedValue({...await fixture(),[key]:crypto.randomUUID()});
   await expect(invoiceIssuance(input)).rejects.toThrow(/scope_mismatch/);
  }
 });
 it('rejects internally mismatched event and destination scopes',async()=>{
  for(const change of ['tenant','revision','currency']){
   const result=await fixture();
   if(change==='tenant')result.record.event.tenantId=crypto.randomUUID();
   if(change==='revision')result.record.documentRevision=2;
   if(change==='currency')result.record.destination.currency='USD';
   vi.mocked(rpc).mockResolvedValue(result);await expect(invoiceIssuance(input)).rejects.toThrow(/scope_mismatch/);
  }
 });
 it('rejects inconsistent status, missing records and any posting/delivery claims',async()=>{
  const result=await fixture();
  for(const bad of [{...result,status:'voided'},{...result,record:null},{...result,status:'not_issued'},{...result,postingAuthorized:true},{...result,customerDeliveryVerified:true}]){
   vi.mocked(rpc).mockResolvedValue(bad);await expect(invoiceIssuance(input)).rejects.toThrow();
  }
 });
 it('reads an earlier issued revision from a different preparation of the same document',async()=>{
  const result=await fixture();const next=crypto.randomUUID();result.preparationId=next;
  vi.mocked(rpc).mockResolvedValue(result);expect((await invoiceIssuance({...input,preparationId:next})).record!.preparationId).toBe(preparationId);
  await expect(invoiceIssuance({...input,preparationId:next,action:'issue',confirmed:true})).rejects.toThrow(/invalid_issuance_state/);
 });
 it('voids only the requested issuance with the confirmed reason',async()=>{
  const result=await fixture();result.status='voided';result.record.void={id:crypto.randomUUID(),reason:'Corrected invoice',voidedBy:result.record.issuedBy,voidedAt:date};
  vi.mocked(rpc).mockResolvedValue(result);
  const request={...input,action:'void' as const,confirmed:true,issuanceId:result.record.id,reason:' Corrected invoice '};
  expect(await invoiceIssuance(request)).toEqual(result);
  expect(rpc).toHaveBeenCalledWith('liyanna_invoice_issuance',expect.objectContaining({p_action:'void',p_confirmed:true,p_reason:'Corrected invoice',p_issuance:result.record.id}));
  await expect(invoiceIssuance({...request,issuanceId:crypto.randomUUID()})).rejects.toThrow(/invalid_issuance_state/);
 });
 it('requests bounded history pages with exact cursor values',async()=>{
  const issued=await fixture(),record=issued.record;
  const summary={id:record.id,preparationId,documentId,documentNumber:'INV-1',documentRevision:1,issuedAt:date,status:'issued'};
  const page={businessId,records:[summary],nextCursor:{issuedAt:date,id:record.id},postingAuthorized:false};
  vi.mocked(rpc).mockResolvedValue(page);expect(await issuanceHistory(businessId)).toEqual(page);
  expect(rpc).toHaveBeenCalledWith('liyanna_invoice_issuance_history',{p_business:businessId,p_before:null,p_before_id:null});
  vi.mocked(rpc).mockResolvedValue({...page,records:[],nextCursor:null});await issuanceHistory(businessId,page.nextCursor);
  expect(rpc).toHaveBeenLastCalledWith('liyanna_invoice_issuance_history',{p_business:businessId,p_before:date,p_before_id:record.id});
 });
 it('rejects foreign history, duplicate IDs and stalled or inconsistent cursors',async()=>{
  const result=await fixture();const record={id:result.record.id,preparationId,documentId,documentNumber:'INV-1',documentRevision:1,issuedAt:date,status:'issued'};
  const page={businessId,records:[record],nextCursor:null,postingAuthorized:false};
  for(const bad of [{...page,businessId:crypto.randomUUID()},{...page,records:[record,record]},{...page,nextCursor:{issuedAt:date,id:crypto.randomUUID()}}]){
   vi.mocked(rpc).mockResolvedValue(bad);await expect(issuanceHistory(businessId)).rejects.toThrow();
  }
  vi.mocked(rpc).mockResolvedValue(page);await expect(issuanceHistory(businessId,{issuedAt:date,id:record.id})).rejects.toThrow(/invalid_history_page/);
 });
 it('hides private errors and treats an uncertain response as unverified',()=>{
  expect(issuanceError(Error('password=private SQL error'))).not.toContain('private');
  expect(issuanceError(Error('network failure'))).toContain('Reload');
  expect(issuanceError(Error('invoice_already_issued'))).toContain('new number');
 });
});
