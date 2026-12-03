import {PGlite} from '@electric-sql/pglite';
import {readFileSync} from 'node:fs';
import {beforeAll,beforeEach,afterAll,describe,it,expect} from 'vitest';
import {emptyWorkspace,blankDocument,type Document} from '../../domain/model';
import {calculate} from '../../domain/money';
import {invoiceIssuedV1} from './contracts';
const owner='11111111-1111-4111-8111-111111111111',staff='22222222-2222-4222-8222-222222222222';
let db:PGlite,bid:string,cid:string,doc:Document;
const config={companyId:'sandbox-company',companyLabel:'Sandbox',currency:'LKR',revenueCategory:'services'};
async function user(id:string,role='authenticated'){await db.exec('reset role');await db.query("select set_config('request.jwt.claim.sub',$1,false)",[id]);await db.exec('set role '+role);}
async function prepare(revision=1,destination=1,customer=cid,confirmed=true){return (await db.query<{result:any}>('select public.liyanna_finbase_review($1,$2,$3,$4,$5,$6,$7) result',[bid,'prepare',doc.id,revision,destination,customer,confirmed])).rows[0].result;}
async function mutate(change:(d:Document)=>void){await db.exec('reset role');change(doc);await db.query('update public.liyanna_documents set payload=$1::jsonb where business_id=$2 and id=$3',[JSON.stringify(doc),bid,doc.id]);await user(owner);}
describe('persisted draft-contract review preparations',()=>{
 beforeAll(async()=>{
  db=new PGlite();await db.exec(`create role authenticated;create role anon;create schema auth;create schema liyanna_private;
   create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
   create table public.liyanna_businesses(id uuid primary key,owner_id uuid not null);
   create table public.liyanna_documents(business_id uuid,id uuid,kind text,payload jsonb,primary key(business_id,id));
   create table public.liyanna_customers(business_id uuid,id uuid,payload jsonb,primary key(business_id,id));
   create function liyanna_private.scope(b uuid) returns text language sql stable security definer set search_path='' as $$select case when owner_id=auth.uid() then 'owner' else 'all' end from public.liyanna_businesses where id=b and auth.uid() is not null$$;
   grant usage on schema liyanna_private to authenticated;grant execute on function liyanna_private.scope(uuid) to authenticated;`);
  for(const name of ['20261119100000_finbase_review_destinations.sql','20261119110000_finbase_review_preparations.sql','20261120090000_finbase_dispatch_ledger.sql','20261203100000_finbase_owner_review_approval.sql','20261203110000_invoice_issuance_records.sql'])await db.exec(readFileSync(new URL('../../../../database/migrations/'+name,import.meta.url),'utf8'));
 },30000);
 beforeEach(async()=>{
  await db.exec('reset role');const ws=emptyWorkspace();bid=ws.business.id;cid=crypto.randomUUID();ws.business.currency='LKR';ws.business.name='Review business';
  doc=blankDocument(ws.business,'invoice','INV-REVIEW');doc.revision=1;doc.customer={name:'Review customer',email:'review@example.invalid',phone:'',address:''};
  doc.items[0].description='Review service';doc.items[0].quantity='2';doc.items[0].rate='125.50';doc.discount='10';doc.discountKind='percent';doc.tax='18';
  await db.query('insert into public.liyanna_businesses values($1,$2)',[bid,owner]);
  await db.query('insert into public.liyanna_documents values($1,$2,$3,$4::jsonb)',[bid,doc.id,'invoice',JSON.stringify(doc)]);
  await db.query('insert into public.liyanna_customers values($1,$2,$3::jsonb)',[bid,cid,JSON.stringify({id:cid,businessId:bid,...doc.customer})]);
  await user(owner);await db.query('select public.liyanna_finbase_destination($1,$2,0,$3::jsonb,true)',[bid,'save',JSON.stringify(config)]);
 });
 afterAll(async()=>{await db.close();});
 it('builds the agreed strict draft event from cloud source and exact rounded totals',async()=>{
  const result=await prepare(),event=invoiceIssuedV1.parse(result.receipt.event),totals=calculate(doc);
  expect(event).toMatchObject({businessId:bid,tenantId:bid,customerRef:cid,documentId:doc.id,revision:1,total:totals.total,taxTotal:totals.tax});
  expect(event.total).toBe('266.56');expect(result.postingAuthorized).toBe(false);expect(result.duplicate).toBe(false);
 });
 it('preserves event ID, timestamp and payload on exact retries and reload',async()=>{
  const first=await prepare(),retry=await prepare();expect(retry.duplicate).toBe(true);expect(retry.receipt).toEqual(first.receipt);
  const read=(await db.query<{result:any}>('select public.liyanna_finbase_review($1,$2) result',[bid,'read'])).rows[0].result;
  expect(read.receipts).toEqual([first.receipt]);
 });
 it('requires explicit confirmation, current source and current destination revisions',async()=>{
  await expect(prepare(1,1,cid,false)).rejects.toThrow(/confirmation/);
  await expect(prepare(0)).rejects.toThrow(/document_revision_conflict/);
  await expect(prepare(1,0)).rejects.toThrow(/destination_revision_conflict/);
 });
 it('requires a customer record belonging to this business and matching the invoice',async()=>{
  await expect(prepare(1,1,crypto.randomUUID())).rejects.toThrow(/matching_cloud_customer/);
  await mutate(d=>{d.customer.name='Other customer';});await expect(prepare()).rejects.toThrow(/matching_cloud_customer/);
 });
 it('rejects changed payloads and mappings for an already prepared document revision',async()=>{
  await prepare();await mutate(d=>{d.items[0].rate='999';});await expect(prepare()).rejects.toThrow(/preparation_conflict/);
  await mutate(d=>{d.items[0].rate='125.50';});
  await db.query('select public.liyanna_finbase_destination($1,$2,1,$3::jsonb,true)',[bid,'save',JSON.stringify(config)]);
  await expect(prepare(1,2)).rejects.toThrow(/preparation_conflict/);
 });
 it('blocks new preparation after revocation while retaining immutable history',async()=>{
  await prepare();await db.query('select public.liyanna_finbase_destination($1,$2,1)',[bid,'revoke']);await expect(prepare()).rejects.toThrow(/destination_required/);
  expect((await db.query('select * from public.liyanna_finbase_review_preparations where business_id=$1',[bid])).rows).toHaveLength(1);
  await expect(db.exec('update public.liyanna_finbase_review_preparations set event=\'{}\'')).rejects.toThrow(/permission denied/);
  await expect(db.exec('delete from public.liyanna_finbase_review_preparations')).rejects.toThrow(/permission denied/);
 });
 it('denies staff, outsiders and anonymous users even with valid document IDs',async()=>{
  await prepare();for(const id of [staff,crypto.randomUUID()]){await user(id);await expect(prepare()).rejects.toThrow(/owner_required/);expect((await db.query('select * from public.liyanna_finbase_review_preparations')).rows).toHaveLength(0);}
  await user('','anon');await expect(prepare()).rejects.toThrow(/permission denied/);
 });
 it('matches application rounding for fractional lines, percentage discount and fixed tax',async()=>{
  await mutate(d=>{d.items[0].quantity='1';d.items[0].rate='0.005';d.items.push({id:crypto.randomUUID(),description:'Extra',quantity:'3',rate:'12.345'});d.taxKind='fixed';d.tax='5';});
  const event=(await prepare()).receipt.event;expect(event.total).toBe(calculate(doc).total);expect(event.taxTotal).toBe(calculate(doc).tax);
 });
 it('rejects unsupported/mismatched currencies and invalid source dates/amounts',async()=>{
  await mutate(d=>{d.currency='JPY';});await expect(prepare()).rejects.toThrow(/currency_required/);
  await mutate(d=>{d.currency='LKR';d.issueDate='2026-02-30';});await expect(prepare()).rejects.toThrow();
  await mutate(d=>{d.issueDate='2026-11-19';d.items[0].quantity='0';});await expect(prepare()).rejects.toThrow(/amount/);
 });
 it('restricts dispatcher calls to its isolated role and preserves completed receipts',async()=>{
  const prepared=await prepare(),id=prepared.receipt.id;
  await expect(db.query('select public.liyanna_claim_review_dispatch($1,$2)',[bid,id])).rejects.toThrow(/permission denied/);
  await db.exec('reset role;set role liyanna_review_dispatcher');
  const claim=async()=> (await db.query<{result:any}>('select public.liyanna_claim_review_dispatch($1,$2) result',[bid,id])).rows[0].result;
  const first=await claim();expect(first.status).toBe('claimed');expect((await db.query<{allowed:boolean}>('select public.liyanna_authorize_review_dispatch($1,$2,$3) allowed',[bid,id,first.leaseToken])).rows[0].allowed).toBe(true);expect((await claim()).status).toBe('busy');
  const outcome={status:'staged',receiptId:crypto.randomUUID(),duplicate:false,payloadHash:'a'.repeat(64),postingAuthorized:false};
  const finish=()=>db.query('select public.liyanna_finish_review_dispatch($1,$2,$3::jsonb)',[id,first.leaseToken,JSON.stringify(outcome)]);
  await finish();await finish();expect((await claim()).status).toBe('staged');
  await expect(db.exec('delete from public.liyanna_review_dispatch_attempts')).rejects.toThrow(/permission denied/);
 });
 it('rejects expired worker completions and changed destinations before another claim',async()=>{
  const id=(await prepare()).receipt.id;await db.exec('reset role;set role liyanna_review_dispatcher');
  const first=(await db.query<{result:any}>('select public.liyanna_claim_review_dispatch($1,$2) result',[bid,id])).rows[0].result;
  await db.exec('reset role');await db.query("update public.liyanna_review_dispatches set lease_until=clock_timestamp()-interval '1 second' where preparation_id=$1",[id]);
  await db.exec('set role liyanna_review_dispatcher');
  expect((await db.query<{allowed:boolean}>('select public.liyanna_authorize_review_dispatch($1,$2,$3) allowed',[bid,id,first.leaseToken])).rows[0].allowed).toBe(false);
  await expect(db.query('select public.liyanna_finish_review_dispatch($1,$2,$3::jsonb)',[id,first.leaseToken,JSON.stringify({status:'retry',code:'NETWORK_OR_TIMEOUT',postingAuthorized:false})])).rejects.toThrow(/stale_dispatch_lease/);
  await user(owner);await db.query('select public.liyanna_finbase_destination($1,$2,1)',[bid,'revoke']);await db.exec('reset role;set role liyanna_review_dispatcher');
  const blocked=(await db.query<{result:any}>('select public.liyanna_claim_review_dispatch($1,$2) result',[bid,id])).rows[0].result;expect(blocked.code).toBe('DESTINATION_CHANGED');
 });

 it('persists retry backoff and rejects raw details or conflicting acknowledgements',async()=>{
  const id=(await prepare()).receipt.id;await db.exec('reset role;set role liyanna_review_dispatcher');
  const claim=async()=> (await db.query<{result:any}>('select public.liyanna_claim_review_dispatch($1,$2) result',[bid,id])).rows[0].result;
  const first=await claim();
  const finish=(r:unknown)=>db.query('select public.liyanna_finish_review_dispatch($1,$2,$3::jsonb)',[id,first.leaseToken,JSON.stringify(r)]);
  await expect(finish({status:'retry',code:'raw-secret',postingAuthorized:false})).rejects.toThrow(/invalid_dispatch_result/);
  await expect(finish({status:'retry',code:'NETWORK_OR_TIMEOUT',postingAuthorized:false,token:'secret'})).rejects.toThrow(/invalid_dispatch_result/);
  await finish({status:'retry',code:'NETWORK_OR_TIMEOUT',postingAuthorized:false});
  expect((await claim()).status).toBe('waiting');
  await expect(finish({status:'blocked',code:'CREDENTIAL_REQUIRED',postingAuthorized:false})).rejects.toThrow(/dispatch_result_conflict/);
 });

 describe('owner approval of exact review snapshots',()=>{
  async function approval(id:string,action='read',confirmed=true,business=bid){return (await db.query<{result:any}>('select public.liyanna_finbase_review_approval($1,$2,$3,$4) result',[business,id,action,confirmed])).rows[0].result;}
  it('requires confirmation and retains one approval on exact retries',async()=>{
   const id=(await prepare()).receipt.id;
   expect((await approval(id)).status).toBe('unapproved');
   await expect(approval(id,'approve',false)).rejects.toThrow(/confirmation_required/);
   const saved=await approval(id,'approve');
   expect(saved).toMatchObject({businessId:bid,preparationId:id,status:'approved',postingAuthorized:false,issuanceVerified:false});
   expect(saved.history).toHaveLength(1);expect(saved.history[0].actorId).toBe(owner);
   expect(await approval(id,'approve')).toEqual(saved);expect(await approval(id)).toEqual(saved);
  });
  it('blocks approval after document payload changes without a revision increment',async()=>{
   const id=(await prepare()).receipt.id;await approval(id,'approve');
   await mutate(d=>{d.items[0].rate='999';});
   expect((await approval(id)).status).toBe('stale');
   await expect(approval(id,'approve')).rejects.toThrow(/approval_stale/);
   expect((await approval(id)).history).toHaveLength(1);
  });
  it('invalidates approval after customer changes even outside matched name/email/phone',async()=>{
   const id=(await prepare()).receipt.id;await approval(id,'approve');
   await db.exec('reset role');await db.query("update public.liyanna_customers set payload=payload||$3::jsonb where business_id=$1 and id=$2",[bid,cid,JSON.stringify({notes:"changed"})]);await user(owner);
   expect((await approval(id)).status).toBe('stale');await expect(approval(id,'approve')).rejects.toThrow(/approval_stale/);
  });
  it('requires a matching address before the first approval',async()=>{
   const id=(await prepare()).receipt.id;
   await db.exec('reset role');await db.query("update public.liyanna_customers set payload=payload||$3::jsonb where business_id=$1 and id=$2",[bid,cid,JSON.stringify({address:"Other address"})]);await user(owner);
   await expect(approval(id,'approve')).rejects.toThrow(/approval_stale/);
  });
  it('invalidates approval after destination revision or revocation changes',async()=>{
   const id=(await prepare()).receipt.id;await approval(id,'approve');
   await db.query('select public.liyanna_finbase_destination($1,$2,1,$3::jsonb,true)',[bid,'save',JSON.stringify(config)]);
   expect((await approval(id)).status).toBe('stale');
   await db.query('select public.liyanna_finbase_destination($1,$2,2)',[bid,'revoke']);
   await expect(approval(id,'approve')).rejects.toThrow(/approval_stale/);
  });
  it('retains permanent revocation, including retries and stale source',async()=>{
   const id=(await prepare()).receipt.id;await approval(id,'approve');await mutate(d=>{d.items[0].rate='999';});
   await expect(approval(id,'revoke',false)).rejects.toThrow(/confirmation_required/);
   const revoked=await approval(id,'revoke');expect(revoked.status).toBe('revoked');expect(revoked.history.map((h:any)=>h.action)).toEqual(['approved','revoked']);
   expect(await approval(id,'revoke')).toEqual(revoked);
   await expect(approval(id,'approve')).rejects.toThrow(/approval_revoked/);
  });
  it('denies staff, other owners, foreign preparation IDs and anonymous access',async()=>{
   const id=(await prepare()).receipt.id;await approval(id,'approve');
   await db.exec('reset role');const otherBusiness=crypto.randomUUID();await db.query('insert into public.liyanna_businesses values($1,$2)',[otherBusiness,staff]);
   await user(staff);await expect(approval(id)).rejects.toThrow(/owner_required/);
   await expect(approval(id,'read',true,otherBusiness)).rejects.toThrow(/preparation_required/);
   expect((await db.query('select * from public.liyanna_finbase_review_approvals')).rows).toHaveLength(0);
   await user('','anon');await expect(approval(id)).rejects.toThrow(/permission denied/);
  });
  it('denies direct insert/update/delete to authenticated and worker identities',async()=>{
   const id=(await prepare()).receipt.id;await approval(id,'approve');
   for(const role of ['authenticated','liyanna_review_dispatcher']){
    await db.exec('reset role;set role '+role);
    await expect(db.query("insert into public.liyanna_finbase_review_approvals(business_id,preparation_id,action,actor_id) values($1,$2,'revoked',$3)",[bid,id,owner])).rejects.toThrow(/permission denied/);
    await expect(db.exec("update public.liyanna_finbase_review_approvals set actor_id=gen_random_uuid()")).rejects.toThrow(/permission denied/);
    await expect(db.exec('delete from public.liyanna_finbase_review_approvals')).rejects.toThrow(/permission denied/);
   }
  });
  it('invalidates a prior owner approval after business ownership changes',async()=>{
   const id=(await prepare()).receipt.id;await approval(id,'approve');
   await db.exec('reset role');await db.query('update public.liyanna_businesses set owner_id=$1 where id=$2',[staff,bid]);await user(staff);
   expect((await approval(id)).status).toBe('stale');await expect(approval(id,'approve')).rejects.toThrow(/approval_stale/);
   expect((await approval(id,'revoke')).status).toBe('revoked');
  });
  it('rejects malformed action, unknown preparations and revocation before approval',async()=>{
   const id=(await prepare()).receipt.id;
   await expect(approval(id,'post')).rejects.toThrow(/invalid_approval_action/);
   await expect(approval(crypto.randomUUID())).rejects.toThrow(/preparation_required/);
   await expect(approval(id,'revoke')).rejects.toThrow(/approval_required/);
  });
 });

 describe('immutable application invoice issuance',()=>{
  async function consent(id:string,action='approve'){return (await db.query<{result:any}>('select public.liyanna_finbase_review_approval($1,$2,$3,true) result',[bid,id,action])).rows[0].result;}
  async function issuance(id:string,action='read',confirmed=true,issued:string|null=null,reason:string|null=null,business=bid){return (await db.query<{result:any}>('select public.liyanna_invoice_issuance($1,$2,$3,$4,$5,$6) result',[business,id,action,confirmed,issued,reason])).rows[0].result;}
  it('requires an explicit issuance confirmation and a current owner approval',async()=>{
   const id=(await prepare()).receipt.id;
   expect((await issuance(id)).status).toBe('not_issued');
   await expect(issuance(id,'issue',false)).rejects.toThrow(/confirmation_required/);
   await expect(issuance(id,'issue')).rejects.toThrow(/current_owner_approval_required/);
   await consent(id);await consent(id,'revoke');await expect(issuance(id,'issue')).rejects.toThrow(/current_owner_approval_required/);
  });
  it('records exact source and totals with one identity across issue retries',async()=>{
   await mutate(d=>{d.notes='සිංහල · தமிழ்';});
   const id=(await prepare()).receipt.id;await consent(id);const first=await issuance(id,'issue');
   expect(first).toMatchObject({status:'issued',postingAuthorized:false,customerDeliveryVerified:false});
   expect(first.record).toMatchObject({preparationId:id,documentId:doc.id,documentRevision:1,documentNumber:doc.number,issuedBy:owner,void:null});
   expect(JSON.parse(first.record.sourceCanonical)).toEqual(doc);expect(first.record.event.total).toBe('266.56');
   const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(first.record.sourceCanonical));
   expect(Array.from(new Uint8Array(digest),v=>v.toString(16).padStart(2,'0')).join('')).toBe(first.record.sourceSha256);
   expect(await issuance(id,'issue')).toEqual(first);expect(await issuance(id)).toEqual(first);
  });
  it('retains the immutable issued record after source edits, consent revocation and deletion',async()=>{
   const id=(await prepare()).receipt.id;await consent(id);const first=await issuance(id,'issue');
   await mutate(d=>{d.items[0].rate='999';});await consent(id,'revoke');
   expect(await issuance(id)).toEqual(first);expect(await issuance(id,'issue')).toEqual(first);
   await db.exec('reset role');await db.query('delete from public.liyanna_documents where business_id=$1 and id=$2',[bid,doc.id]);await user(owner);
   expect(await issuance(id)).toEqual(first);
  });
  it('rejects stale source approval and incomplete invoice descriptions',async()=>{
   const id=(await prepare()).receipt.id;await consent(id);await mutate(d=>{d.items[0].rate='999';});
   await expect(issuance(id,'issue')).rejects.toThrow(/current_owner_approval_required/);
   await mutate(d=>{d.revision=2;d.items[0].description='';});const next=(await prepare(2)).receipt.id;await consent(next);
   await expect(issuance(next,'issue')).rejects.toThrow(/invalid_issuance_source/);
  });
  it('blocks a second issued revision of the same invoice, including after voiding',async()=>{
   const id=(await prepare()).receipt.id;await consent(id);const first=await issuance(id,'issue');
   await issuance(id,'void',true,first.record.id,'Corrected by a new invoice');
   await mutate(d=>{d.revision=2;d.items[0].rate='999';});const next=(await prepare(2)).receipt.id;await consent(next);
   expect((await issuance(next)).record.id).toBe(first.record.id);
   await expect(issuance(next,'issue')).rejects.toThrow(/invoice_already_issued/);
  });
  it('reserves issued invoice numbers even when a different document ID reuses one',async()=>{
   const id=(await prepare()).receipt.id;await consent(id);await issuance(id,'issue');
   await db.exec('reset role');doc={...doc,id:crypto.randomUUID()};await db.query('insert into public.liyanna_documents values($1,$2,$3,$4::jsonb)',[bid,doc.id,'invoice',JSON.stringify(doc)]);await user(owner);
   const next=(await prepare()).receipt.id;await consent(next);
   await expect(issuance(next,'issue')).rejects.toThrow(/invoice_number_already_issued/);
  });
  it('requires the exact issuance ID, a reason and a separate confirmation for voiding',async()=>{
   const id=(await prepare()).receipt.id;await consent(id);const issued=(await issuance(id,'issue')).record.id;
   await expect(issuance(id,'void',false,issued,'Corrected')).rejects.toThrow(/confirmation_required/);
   await expect(issuance(id,'void',true,crypto.randomUUID(),'Corrected')).rejects.toThrow(/issued_invoice_required/);
   for(const reason of [null,'','ab','x'.repeat(501)])await expect(issuance(id,'void',true,issued,reason)).rejects.toThrow(/void_reason_required/);
   const result=await issuance(id,'void',true,issued,' Corrected invoice ');
   expect(result.status).toBe('voided');expect(result.record.void.reason).toBe('Corrected invoice');
   expect(await issuance(id,'void',true,issued,'Corrected invoice')).toEqual(result);
   expect(await issuance(id,'issue')).toEqual(result);
   await expect(issuance(id,'void',true,issued,'Another reason')).rejects.toThrow(/void_reason_conflict/);
  });
  it('denies staff, foreign owners, anonymous callers and direct history mutations',async()=>{
   const id=(await prepare()).receipt.id;await consent(id);await issuance(id,'issue');
   await user(staff);await expect(issuance(id)).rejects.toThrow(/owner_required/);
   expect((await db.query('select * from public.liyanna_invoice_issuances')).rows).toHaveLength(0);
   await db.exec('reset role');const other=crypto.randomUUID();await db.query('insert into public.liyanna_businesses values($1,$2)',[other,staff]);await user(staff);
   await expect(issuance(id,'read',true,null,null,other)).rejects.toThrow(/preparation_required/);
   for(const role of ['authenticated','liyanna_review_dispatcher']){
    await db.exec('reset role;set role '+role);
    for(const table of ['liyanna_invoice_issuances','liyanna_invoice_voids']){
     await expect(db.exec('insert into public.'+table+' default values')).rejects.toThrow(/permission denied/);
     await expect(db.exec('update public.'+table+' set business_id=gen_random_uuid()')).rejects.toThrow(/permission denied/);
     await expect(db.exec('delete from public.'+table)).rejects.toThrow(/permission denied/);
    }
   }
   await user('','anon');await expect(issuance(id)).rejects.toThrow(/permission denied/);
  });
  it('permits a new owner to void historical issuance without altering its original actor',async()=>{
   const id=(await prepare()).receipt.id;await consent(id);const first=await issuance(id,'issue');
   await db.exec('reset role');await db.query('update public.liyanna_businesses set owner_id=$1 where id=$2',[staff,bid]);await user(staff);
   const result=await issuance(id,'void',true,first.record.id,'Owner correction');
   expect(result.record.issuedBy).toBe(owner);expect(result.record.void.voidedBy).toBe(staff);
  });
  it('pages all issuance history without source bodies, including after source removal',async()=>{
   for(let i=0;i<22;i++){
    await db.exec('reset role');doc={...doc,id:crypto.randomUUID(),number:'INV-HISTORY-'+i};
    await db.query('insert into public.liyanna_documents values($1,$2,$3,$4::jsonb)',[bid,doc.id,'invoice',JSON.stringify(doc)]);await user(owner);
    const id=(await prepare()).receipt.id;await consent(id);await issuance(id,'issue');
   }
   await db.exec('reset role');await db.query('delete from public.liyanna_documents where business_id=$1',[bid]);await user(owner);
   const page=async(before:string|null=null,id:string|null=null)=>(await db.query<{result:any}>('select public.liyanna_invoice_issuance_history($1,$2,$3) result',[bid,before,id])).rows[0].result;
   const first=await page();expect(first.records).toHaveLength(20);expect(first.postingAuthorized).toBe(false);
   expect(JSON.stringify(first)).not.toContain('sourceCanonical');expect(JSON.stringify(first)).not.toContain('sourceSha256');
   const next=await page(first.nextCursor.issuedAt,first.nextCursor.id);expect(next.records).toHaveLength(2);expect(next.nextCursor).toBeNull();
   expect(new Set([...first.records,...next.records].map((r:any)=>r.id)).size).toBe(22);
   await expect(page(first.nextCursor.issuedAt,null)).rejects.toThrow(/invalid_history_cursor/);
   await user(staff);await expect(page()).rejects.toThrow(/owner_required/);
   await user('','anon');await expect(page()).rejects.toThrow(/permission denied/);
  });
  it('rejects unknown preparations, unsupported actions and unexpected arguments',async()=>{
   const id=(await prepare()).receipt.id;
   await expect(issuance(crypto.randomUUID())).rejects.toThrow(/preparation_required/);
   await expect(issuance(id,'post')).rejects.toThrow(/invalid_issuance_action/);
   await expect(issuance(id,'read',true,null,'unexpected')).rejects.toThrow(/invalid_issuance_action/);
   await expect(issuance(id,'void',true,crypto.randomUUID(),'Reason')).rejects.toThrow(/issued_invoice_required/);
  });
 });

});
