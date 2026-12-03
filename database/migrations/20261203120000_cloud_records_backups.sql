-- Consistent owner-only record snapshots. No browser restore or delivery activation.
create table public.liyanna_records_backups (
 id uuid primary key default gen_random_uuid(),
 business_id uuid not null references public.liyanna_businesses(id),
 request_id uuid not null,
 created_by uuid not null,
 created_at timestamptz not null default clock_timestamp(),
 source_revision bigint not null,
 canonical text not null check (octet_length(canonical)<=50000000),
 sha256 text not null check (sha256=encode(sha256(convert_to(canonical,'UTF8')),'hex')),
 table_counts jsonb not null,
 unique(business_id,request_id)
);
alter table public.liyanna_records_backups enable row level security;
revoke all on public.liyanna_records_backups from public,anon,authenticated;
-- Payloads are accessed only through the scoped RPC, never table-wide browser reads.
create function public.liyanna_records_backup(p_business uuid,p_action text default 'list',p_id uuid default null,p_request uuid default null)
 returns jsonb language plpgsql security definer set search_path='' set timezone='UTC' as $$
declare
 b public.liyanna_businesses;s public.liyanna_records_backups;name text;rows_data jsonb;tables_data jsonb:='{}';counts jsonb:='{}';
 dispatch_data jsonb;payload jsonb;canonical_data text;table_names text[]:=array['liyanna_businesses','liyanna_customers','liyanna_documents','liyanna_finbase_destinations','liyanna_finbase_destination_audit','liyanna_finbase_review_preparations','liyanna_finbase_review_approvals','liyanna_invoice_issuances','liyanna_invoice_voids'];
begin
 select * into b from public.liyanna_businesses where id=p_business for update;
 if auth.uid() is null or liyanna_private.scope(p_business) is distinct from 'owner' then raise exception 'owner_required' using errcode='42501';end if;
 if p_action is null or p_action not in ('list','create','read') then raise exception 'invalid_backup_action';end if;
 if p_action='list' then
  return jsonb_build_object('businessId',p_business,'backups',coalesce((select jsonb_agg(jsonb_build_object('id',id,'createdAt',created_at,'createdBy',created_by,'sourceRevision',source_revision,'sha256',sha256,'bytes',octet_length(canonical),'tableCounts',table_counts) order by created_at desc,id) from public.liyanna_records_backups where business_id=p_business),'[]'::jsonb),'postingAuthorized',false);
 end if;
 if p_action='read' then
  select * into s from public.liyanna_records_backups where business_id=p_business and id=p_id;
  if s.id is null then raise exception 'records_backup_required';end if;
 else
  if p_request is null then raise exception 'backup_request_required';end if;
  select * into s from public.liyanna_records_backups where business_id=p_business and request_id=p_request;
  if s.id is null then
   if (select count(*) from public.liyanna_records_backups where business_id=p_business)>=10 then raise exception 'records_backup_limit';end if;
   foreach name in array table_names loop
    execute format('select coalesce(jsonb_agg(to_jsonb(t) order by to_jsonb(t)::text),''[]''::jsonb) from public.%I t where %I=$1',name,case when name='liyanna_businesses' then 'id' else 'business_id' end) into rows_data using p_business;
    if jsonb_array_length(rows_data)>50000 then raise exception 'records_backup_too_large';end if;
    tables_data:=tables_data||jsonb_build_object(name,rows_data);counts:=counts||jsonb_build_object(name,jsonb_array_length(rows_data));
   end loop;
   dispatch_data:=jsonb_build_object('installed',false,'dispatches','[]'::jsonb,'attempts','[]'::jsonb);
   if (to_regclass('public.liyanna_review_dispatches') is null)<>(to_regclass('public.liyanna_review_dispatch_attempts') is null) then raise exception 'incomplete_dispatch_schema';end if;
   if to_regclass('public.liyanna_review_dispatches') is not null then
    execute $archive$select jsonb_build_object('installed',true,
     'dispatches',coalesce((select jsonb_agg(jsonb_build_object('preparationId',d.preparation_id,'status',d.status,'attemptCount',d.attempt_count,'receiptId',d.receipt_id,'updatedAt',d.updated_at) order by d.preparation_id) from public.liyanna_review_dispatches d join public.liyanna_finbase_review_preparations p on p.id=d.preparation_id where p.business_id=$1),'[]'::jsonb),
     'attempts',coalesce((select jsonb_agg(jsonb_build_object('preparationId',a.preparation_id,'attempt',a.attempt,'startedAt',a.started_at,'finishedAt',a.finished_at,'result',a.result) order by a.preparation_id,a.attempt) from public.liyanna_review_dispatch_attempts a join public.liyanna_finbase_review_preparations p on p.id=a.preparation_id where p.business_id=$1),'[]'::jsonb))$archive$ into dispatch_data using p_business;
   end if;
   payload:=jsonb_build_object('schemaVersion','liyanna.cloud-records.v1','businessId',p_business,'sourceRevision',b.revision,'capturedAt',clock_timestamp(),
    'tables',tables_data,'tableCounts',counts,'dispatchArchive',dispatch_data,'restoreMode','isolated-only','postingAuthorized',false,
    'excluded',jsonb_build_array('authentication','team-grants','storage-files','credentials','delivery-activation','previous-backup-copies'));
   canonical_data:=payload::text;
   if octet_length(canonical_data)>50000000 then raise exception 'records_backup_too_large';end if;
   insert into public.liyanna_records_backups(business_id,request_id,created_by,source_revision,canonical,sha256,table_counts)
    values(p_business,p_request,auth.uid(),b.revision,canonical_data,encode(sha256(convert_to(canonical_data,'UTF8')),'hex'),counts) returning * into s;
  end if;
 end if;
 return jsonb_build_object('businessId',p_business,'metadata',jsonb_build_object('id',s.id,'createdAt',s.created_at,'createdBy',s.created_by,'sourceRevision',s.source_revision,'sha256',s.sha256,'bytes',octet_length(s.canonical),'tableCounts',s.table_counts),
  'canonical',case when p_action='read' then s.canonical else null end,'postingAuthorized',false);
end $$;
revoke all on function public.liyanna_records_backup(uuid,text,uuid,uuid) from public,anon,authenticated;
grant execute on function public.liyanna_records_backup(uuid,text,uuid,uuid) to authenticated;

-- Administrator-only recovery drill into a separately named, EMPTY database.
-- Does not provision Auth identities, memberships, transport state or credentials.
create function public.liyanna_restore_records_isolated(p_canonical text,p_sha256 text)
 returns jsonb language plpgsql security invoker set search_path='' set timezone='UTC' as $$
declare payload jsonb;bid uuid;name text;row_data jsonb;counts jsonb:='{}';n bigint;expected_columns text[];actual_columns text[];
 table_names text[]:=array['liyanna_businesses','liyanna_customers','liyanna_documents','liyanna_finbase_destinations','liyanna_finbase_destination_audit','liyanna_finbase_review_preparations','liyanna_finbase_review_approvals','liyanna_invoice_issuances','liyanna_invoice_voids'];
begin
 if current_database()!~'^liyanna_recovery_[a-z0-9_]+$' then raise exception 'isolated_recovery_database_required';end if;
 if exists(select 1 from public.liyanna_businesses) then raise exception 'empty_recovery_database_required';end if;
 if p_canonical is null or octet_length(p_canonical)>50000000 or p_sha256 is null or p_sha256!~'^[0-9a-f]{64}$' or encode(sha256(convert_to(p_canonical,'UTF8')),'hex')<>p_sha256 then raise exception 'backup_integrity_failed';end if;
 payload:=p_canonical::jsonb;
 if payload->>'schemaVersion' is distinct from 'liyanna.cloud-records.v1' or payload->>'restoreMode' is distinct from 'isolated-only' or payload->'postingAuthorized' is distinct from 'false'::jsonb
  or jsonb_typeof(payload->'tables') is distinct from 'object' or ((payload->'tables')-table_names)<>'{}'::jsonb
  or jsonb_typeof(payload->'tableCounts') is distinct from 'object' or ((payload->'tableCounts')-table_names)<>'{}'::jsonb then raise exception 'invalid_records_backup';end if;
 bid:=(payload->>'businessId')::uuid;if bid is null then raise exception 'invalid_records_backup';end if;
 foreach name in array table_names loop
  if jsonb_typeof(payload#>array['tables',name]) is distinct from 'array' then raise exception 'invalid_records_backup';end if;
  if jsonb_array_length(payload#>array['tables',name])>50000 then raise exception 'invalid_records_backup';end if;
  if name='liyanna_businesses' and jsonb_array_length(payload#>array['tables',name])<>1 then raise exception 'invalid_records_backup';end if;
  select array_agg(attname::text order by attname::text) into expected_columns from pg_attribute where attrelid=to_regclass(format('public.%I',name)) and attnum>0 and not attisdropped;
  for row_data in select value from jsonb_array_elements(payload#>array['tables',name]) loop
   select array_agg(k order by k) into actual_columns from jsonb_object_keys(row_data) k;
   if actual_columns is distinct from expected_columns then raise exception 'backup_schema_mismatch';end if;
   if row_data->>(case when name='liyanna_businesses' then 'id' else 'business_id' end) is distinct from bid::text then raise exception 'backup_scope_mismatch';end if;
   if name in ('liyanna_documents','liyanna_customers') and row_data#>>'{payload,businessId}' is distinct from bid::text then raise exception 'backup_scope_mismatch';end if;
   if name in ('liyanna_finbase_review_preparations','liyanna_invoice_issuances') and (row_data#>>'{event,businessId}' is distinct from bid::text or row_data#>>'{event,tenantId}' is distinct from bid::text) then raise exception 'backup_scope_mismatch';end if;
   if name='liyanna_invoice_issuances' and (row_data->>'source_canonical')::jsonb->>'businessId' is distinct from bid::text then raise exception 'backup_scope_mismatch';end if;
  end loop;
  -- Identifiers come exclusively from the fixed allowlist; row data is parameterized.
  execute format('insert into public.%I select * from jsonb_populate_recordset(null::public.%I,$1)',name,name) using payload#>array['tables',name];
  get diagnostics n=row_count;
  if to_jsonb(n) is distinct from payload#>array['tableCounts',name] then raise exception 'backup_count_mismatch';end if;
  counts:=counts||jsonb_build_object(name,n);
 end loop;
 return jsonb_build_object('businessId',bid,'tableCounts',counts,'dispatchRestored',false,'credentialsRestored',false,'postingAuthorized',false);
end $$;
revoke all on function public.liyanna_restore_records_isolated(text,text) from public,anon,authenticated;
