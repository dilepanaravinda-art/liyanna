-- Synthetic-only acceptance. Returns an archive after rolling back all fixtures.
create or replace function pg_temp.liyanna_records_capture_drill() returns jsonb language plpgsql set timezone='UTC' as $drill$
declare result_data jsonb;saved jsonb;owner_id uuid:=gen_random_uuid();staff_id uuid:=gen_random_uuid();bid uuid:=gen_random_uuid();did uuid:=gen_random_uuid();cid uuid:=gen_random_uuid();request_id uuid:=gen_random_uuid();snapshot jsonb;prep_id uuid;issued_id uuid;blocked boolean;
begin
 begin
  insert into auth.users(id,email) values(owner_id,'records-owner-'||owner_id||'@example.invalid'),(staff_id,'records-staff-'||staff_id||'@example.invalid');
  execute 'set local role authenticated';
  perform set_config('request.jwt.claim.sub',owner_id::text,true);
  perform set_config('request.jwt.claims',jsonb_build_object('sub',owner_id,'role','authenticated')::text,true);
  perform public.liyanna_create_business(jsonb_build_object('id',bid,'name','Records recovery fixture','currency','LKR'));
  snapshot:=public.liyanna_read_workspace(bid)->'snapshot';
  snapshot:=jsonb_set(snapshot,'{customers}',jsonb_build_array(jsonb_build_object('id',cid,'businessId',bid,'name','Recovery customer','email','','phone','','address','')));
  snapshot:=jsonb_set(snapshot,'{documents}',jsonb_build_array(jsonb_build_object('id',did,'businessId',bid,'business',snapshot->'business','type','invoice','number','INV-RECOVERY-001','currency','LKR','issueDate','2026-12-03','dueDate','','discountKind','fixed','discount','0','taxKind','percent','tax','0','customer',jsonb_build_object('name','Recovery customer','email','','phone','','address',''),'items',jsonb_build_array(jsonb_build_object('description','Recovery fixture service','quantity','1','rate','100.00')))));
  perform public.liyanna_sync(bid,0,snapshot);
  perform public.liyanna_finbase_destination(bid,'save',0,'{"companyId":"synthetic-sandbox","companyLabel":"Sandbox","currency":"LKR","revenueCategory":"services"}'::jsonb,true);
  prep_id:=(public.liyanna_finbase_review(bid,'prepare',did,1,1,cid,true)#>>'{receipt,id}')::uuid;
  perform public.liyanna_finbase_review_approval(bid,prep_id,'approve',true);
  issued_id:=(public.liyanna_invoice_issuance(bid,prep_id,'issue',true)#>>'{record,id}')::uuid;
  perform public.liyanna_invoice_issuance(bid,prep_id,'void',true,issued_id,'Synthetic recovery drill');
  saved:=public.liyanna_records_backup(bid,'create',null,request_id);
  if public.liyanna_records_backup(bid,'create',null,request_id) is distinct from saved then raise exception 'backup_retry_failed';end if;
  result_data:=public.liyanna_records_backup(bid,'read',(saved#>>'{metadata,id}')::uuid);
  if encode(sha256(convert_to(result_data->>'canonical','UTF8')),'hex')<>result_data#>>'{metadata,sha256}' then raise exception 'backup_digest_failed';end if;
  if (result_data->>'canonical')::jsonb#>>'{tableCounts,liyanna_invoice_voids}'<>'1' then raise exception 'backup_coverage_failed';end if;
  perform set_config('request.jwt.claim.sub',staff_id::text,true);
  perform set_config('request.jwt.claims',jsonb_build_object('sub',staff_id,'role','authenticated')::text,true);
  blocked:=false;begin perform public.liyanna_records_backup(bid,'list');exception when insufficient_privilege then blocked:=true;end;
  if not blocked then raise exception 'backup_staff_access_permitted';end if;
  blocked:=false;begin perform 1 from public.liyanna_records_backups;exception when insufficient_privilege then blocked:=true;end;
  if not blocked then raise exception 'backup_direct_read_permitted';end if;
  execute 'reset role';
  raise exception sqlstate 'PZ001' using message='roll back synthetic capture fixtures';
 exception when sqlstate 'PZ001' then null;
 end;
 return result_data;
end $drill$;
-- In the same administrator connection: select pg_temp.liyanna_records_capture_drill();
