-- Run only against a separately named recovery database and the synthetic archive
-- returned by cloud-records-capture-drill.sql. All restored fixtures roll back.
create or replace function pg_temp.liyanna_records_restore_drill(p_canonical text,p_sha256 text) returns jsonb language plpgsql set timezone='UTC' as $drill$
declare payload jsonb:=p_canonical::jsonb;result_data jsonb;bid uuid;person uuid;row_values jsonb;name text;blocked boolean;broken jsonb;
 table_names text[]:=array['liyanna_businesses','liyanna_customers','liyanna_documents','liyanna_finbase_destinations','liyanna_finbase_destination_audit','liyanna_finbase_review_preparations','liyanna_finbase_review_approvals','liyanna_invoice_issuances','liyanna_invoice_voids'];
begin
 if current_database()!~'^liyanna_recovery_[a-z0-9_]+$' or payload#>>'{tables,liyanna_businesses,0,profile,name}' is distinct from 'Records recovery fixture' then raise exception 'synthetic_isolated_fixture_required';end if;
 bid:=(payload->>'businessId')::uuid;
 begin
  -- Placeholder UUIDs in this isolated Auth shim, never real sign-in credentials.
  for person in select (value->>'owner_id')::uuid from jsonb_array_elements(payload#>'{tables,liyanna_businesses}') union select (value->>'created_by')::uuid from jsonb_array_elements(payload#>'{tables,liyanna_documents}') where value->>'created_by' is not null loop
   insert into auth.users(id,email) values(person,'recovery-placeholder-'||person||'@example.invalid');
  end loop;
  blocked:=false;begin perform public.liyanna_restore_records_isolated(p_canonical||' ',p_sha256);exception when raise_exception then if sqlerrm<>'backup_integrity_failed' then raise;end if;blocked:=true;end;
  if not blocked then raise exception 'damaged_archive_permitted';end if;
  broken:=jsonb_set(payload,'{tableCounts,liyanna_invoice_voids}','2'::jsonb);
  blocked:=false;begin perform public.liyanna_restore_records_isolated(broken::text,encode(sha256(convert_to(broken::text,'UTF8')),'hex'));exception when raise_exception then if sqlerrm<>'backup_count_mismatch' then raise;end if;blocked:=true;end;
  if not blocked or exists(select 1 from public.liyanna_businesses) then raise exception 'restore_atomicity_failed';end if;
  result_data:=public.liyanna_restore_records_isolated(p_canonical,p_sha256);
  foreach name in array table_names loop
   execute format('select coalesce(jsonb_agg(to_jsonb(t) order by to_jsonb(t)::text),''[]''::jsonb) from public.%I t',name) into row_values;
   if row_values is distinct from payload#>array['tables',name] then raise exception 'restored_rows_mismatch_%',name;end if;
  end loop;
  person:=(payload#>>'{tables,liyanna_businesses,0,owner_id}')::uuid;
  perform set_config('request.jwt.claim.sub',person::text,true);
  if public.liyanna_invoice_issuance(bid,(payload#>>'{tables,liyanna_finbase_review_preparations,0,id}')::uuid)->>'status'<>'voided' then raise exception 'restored_issuance_status_failed';end if;
  result_data:=result_data||jsonb_build_object('verification','passed','exactRowsMatched',true,'damagedArchiveRejected',true,'failedRestoreAtomic',true,'issuedStatus','voided','fixturesRolledBack',true);
  raise exception sqlstate 'PZ001' using message='roll back isolated restored fixtures';
 exception when sqlstate 'PZ001' then null;
 end;
 return result_data;
end $drill$;
