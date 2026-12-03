import {PGlite} from '@electric-sql/pglite';
import {readFileSync} from 'node:fs';
import {beforeAll,beforeEach,afterAll,describe,it,expect} from 'vitest';
import {emptyWorkspace,blankDocument} from '../domain/model';

const owner='11111111-1111-4111-8111-111111111111',staff='22222222-2222-4222-8222-222222222222';
const names=['20261119100000_finbase_review_destinations.sql','20261119110000_finbase_review_preparations.sql','20261203100000_finbase_owner_review_approval.sql','20261203110000_invoice_issuance_records.sql','20261203120000_cloud_records_backups.sql'];
const sql=(name:string)=>readFileSync(new URL('../../../database/'+name,import.meta.url),'utf8');
let source:PGlite,recoverySeed:Blob,bid:string,prep:string;
async function init(db:PGlite){
 await db.exec(`create role anon;create role authenticated;create role service_role;create schema auth;create table auth.users(id uuid primary key,email text);
  create function auth.uid() returns uuid language sql stable as $$select coalesce(nullif(current_setting('request.jwt.claim.sub',true),''),nullif(current_setting('request.jwt.claims',true),'')::jsonb->>'sub')::uuid$$;`);
 await db.exec(sql('restore.sql'));
 for(const name of names)await db.exec(sql('migrations/'+name));
 await db.query('insert into auth.users values($1,$2),($3,$4)',[owner,'records-owner@example.invalid',staff,'records-staff@example.invalid']);
}
async function user(id=owner,role='authenticated'){await source.exec('reset role');await source.query("select set_config('request.jwt.claim.sub',$1,false)",[id]);await source.exec('set role '+role);}
async function call(action:string,id:string|null=null,request:string|null=null,business=bid){return (await source.query<{result:any}>('select public.liyanna_records_backup($1,$2,$3,$4) result',[business,action,id,request])).rows[0].result;}
async function archive(){const saved=await call('create',null,crypto.randomUUID());return call('read',saved.metadata.id);}
async function target(){const db=new PGlite({database:'liyanna_recovery_tests',loadDataDir:recoverySeed});await init(db);await db.exec("set timezone='UTC'");return db;}
async function restore(db:PGlite,a:any){return (await db.query<{result:any}>('select public.liyanna_restore_records_isolated($1,$2) result',[a.canonical,a.metadata.sha256])).rows[0].result;}
async function hash(text:string){return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(text))),v=>v.toString(16).padStart(2,'0')).join('');}

describe('consistent cloud records snapshots and isolated recovery',()=>{
 beforeAll(async()=>{
  source=new PGlite();await init(source);
  const seed=new PGlite();await seed.exec('create database liyanna_recovery_tests');recoverySeed=await seed.dumpDataDir();await seed.close();
 },30000);
 beforeEach(async()=>{
  await user();const ws=emptyWorkspace();bid=ws.business.id;ws.business.name='Recovery test';ws.business.currency='LKR';
  const customer={id:crypto.randomUUID(),businessId:bid,name:'Recovery customer',address:'',email:'',phone:''};ws.customers=[customer];
  const doc=blankDocument(ws.business,'invoice','INV-RECOVERY');doc.customer=customer;doc.items[0].description='සිංහල · தமிழ் service';doc.items[0].rate='100.00';ws.documents=[doc];
  await source.query('select public.liyanna_create_business($1::jsonb)',[JSON.stringify(ws.business)]);
  await source.query('select public.liyanna_sync($1,0,$2::jsonb)',[bid,JSON.stringify(ws)]);
  await source.query('select public.liyanna_finbase_destination($1,$2,0,$3::jsonb,true)',[bid,'save',JSON.stringify({companyId:'sandbox',companyLabel:'Sandbox',currency:'LKR',revenueCategory:'services'})]);
  prep=(await source.query<{r:any}>('select public.liyanna_finbase_review($1,$2,$3,1,1,$4,true) r',[bid,'prepare',doc.id,customer.id])).rows[0].r.receipt.id;
  await source.query('select public.liyanna_finbase_review_approval($1,$2,$3,true)',[bid,prep,'approve']);
  const issuance=(await source.query<{r:any}>('select public.liyanna_invoice_issuance($1,$2,$3,true) r',[bid,prep,'issue'])).rows[0].r;
  await source.query('select public.liyanna_invoice_issuance($1,$2,$3,true,$4,$5)',[bid,prep,'void',issuance.record.id,'Recovery drill fixture']);
 });
 afterAll(async()=>{await source.close();});
 it('captures all nine tables with Unicode hashes and idempotent requests',async()=>{
  const request=crypto.randomUUID(),saved=await call('create',null,request);expect(saved.canonical).toBeNull();
  expect(await call('create',null,request)).toEqual(saved);
  const read=await call('read',saved.metadata.id),payload=JSON.parse(read.canonical);
  expect(await hash(read.canonical)).toBe(read.metadata.sha256);expect(payload.tables.liyanna_invoice_voids).toHaveLength(1);
  expect(payload.tables.liyanna_finbase_review_approvals).toHaveLength(1);expect(payload.tables.liyanna_invoice_issuances).toHaveLength(1);
  expect(Object.keys(payload.tables)).toHaveLength(9);expect(payload.dispatchArchive.installed).toBe(false);
  expect((await call('list')).backups.map((b:any)=>b.id)).toEqual([saved.metadata.id]);
  await source.exec('reset role');await source.query("update public.liyanna_documents set payload=payload||$2::jsonb where business_id=$1",[bid,JSON.stringify({notes:'changed after backup'})]);await user();
  expect(await call('read',saved.metadata.id)).toEqual(read);
 });
 it('restores the complete archive into a separate empty database with exact table records',async()=>{
  const a=await archive(),payload=JSON.parse(a.canonical),db=await target();
  try{
   const result=await restore(db,a);expect(result).toMatchObject({businessId:bid,tableCounts:payload.tableCounts,postingAuthorized:false,dispatchRestored:false,credentialsRestored:false});
   for(const name of Object.keys(payload.tables)){
    const rows=(await db.query<{data:any}>(`select to_jsonb(t) data from public.${name} t order by to_jsonb(t)::text`)).rows.map(r=>r.data);
    expect(rows).toEqual(payload.tables[name]);
   }
   await db.query("select set_config('request.jwt.claim.sub',$1,false)",[owner]);await db.exec('set role authenticated');
   const issued=(await db.query<{r:any}>('select public.liyanna_invoice_issuance($1,$2) r',[bid,prep])).rows[0].r;
   expect(issued.status).toBe('voided');expect(issued.record.void.reason).toBe('Recovery drill fixture');
  }finally{await db.close();}
 },30000);
 it('rejects restore in a normal database and denies browser restore execution',async()=>{
  const a=await archive();await source.exec('reset role');await expect(restore(source,a)).rejects.toThrow(/isolated_recovery_database_required/);
  await user();await expect(restore(source,a)).rejects.toThrow(/permission denied/);
 });
 it('rejects altered checksums, cross-business records and count conflicts atomically',async()=>{
  const a=await archive(),db=await target();
  try{
   await expect(restore(db,{...a,canonical:a.canonical+' '})).rejects.toThrow(/integrity_failed/);
   const wrongScope=JSON.parse(a.canonical);wrongScope.tables.liyanna_invoice_voids[0].business_id=crypto.randomUUID();
   const text=JSON.stringify(wrongScope);await expect(restore(db,{canonical:text,metadata:{sha256:await hash(text)}})).rejects.toThrow(/scope_mismatch/);
   const wrongSchema=JSON.parse(a.canonical);wrongSchema.tables.liyanna_invoice_voids[0].unrecognized_field=true;
   const schemaText=JSON.stringify(wrongSchema);await expect(restore(db,{canonical:schemaText,metadata:{sha256:await hash(schemaText)}})).rejects.toThrow(/schema_mismatch/);
   const wrongCount=JSON.parse(a.canonical);wrongCount.tableCounts.liyanna_invoice_voids=2;
   const counted=JSON.stringify(wrongCount);await expect(restore(db,{canonical:counted,metadata:{sha256:await hash(counted)}})).rejects.toThrow(/count_mismatch/);
   expect((await db.query('select * from public.liyanna_businesses')).rows).toHaveLength(0);
   await restore(db,a);await expect(restore(db,a)).rejects.toThrow(/empty_recovery_database_required/);
  }finally{await db.close();}
 },30000);
 it('denies staff, foreign owners, anonymous access and direct backup table reads/writes',async()=>{
  const a=await archive();await source.exec('reset role');const foreign=crypto.randomUUID();
  await source.query('insert into public.liyanna_businesses(id,owner_id,profile) values($1,$2,$3::jsonb)',[foreign,staff,JSON.stringify({id:foreign})]);
  await user(staff);await expect(call('read',a.metadata.id)).rejects.toThrow(/owner_required/);
  await expect(call('read',a.metadata.id,null,foreign)).rejects.toThrow(/records_backup_required/);
  for(const query of ['select * from public.liyanna_records_backups','insert into public.liyanna_records_backups default values','update public.liyanna_records_backups set canonical=canonical','delete from public.liyanna_records_backups'])await expect(source.exec(query)).rejects.toThrow(/permission denied/);
  await user('','anon');await expect(call('list')).rejects.toThrow(/permission denied/);
 });
 it('caps stored snapshots at ten while allowing exact retries at the cap',async()=>{
  const request=crypto.randomUUID();await call('create',null,request);
  for(let i=1;i<10;i++)await call('create',null,crypto.randomUUID());
  await expect(call('create',null,crypto.randomUUID())).rejects.toThrow(/records_backup_limit/);
  expect((await call('create',null,request)).canonical).toBeNull();expect((await call('list')).backups).toHaveLength(10);
 });
 it('archives dispatch history without live leases and never restores delivery state',async()=>{
  await source.exec('reset role');await source.exec(sql('migrations/20261120090000_finbase_dispatch_ledger.sql'));
  await source.exec('set role liyanna_review_dispatcher');
  const claim=(await source.query<{r:any}>('select public.liyanna_claim_review_dispatch($1,$2) r',[bid,prep])).rows[0].r;
  await user();const a=await archive(),payload=JSON.parse(a.canonical);
  expect(payload.dispatchArchive.installed).toBe(true);expect(payload.dispatchArchive.dispatches).toHaveLength(1);
  expect(a.canonical).not.toContain(claim.leaseToken);expect(a.canonical).not.toContain('lease_token');
  const db=await target();try{await restore(db,a);expect((await db.query<{name:string|null}>("select to_regclass('public.liyanna_review_dispatches')::text as name")).rows[0].name).toBeNull();}finally{await db.close();}
 },30000);
});
