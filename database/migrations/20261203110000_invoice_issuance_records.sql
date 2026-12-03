-- Application issuance history only. Does not deliver an invoice or post accounting.
create table public.liyanna_invoice_issuances (
 id uuid primary key default gen_random_uuid(),
 business_id uuid not null references public.liyanna_businesses(id),
 document_id uuid not null,
 document_number text not null,
 preparation_id uuid not null unique references public.liyanna_finbase_review_preparations(id),
 approval_id uuid not null references public.liyanna_finbase_review_approvals(id),
 document_revision integer not null,
 source_canonical text not null check (octet_length(source_canonical)<=5000000 and jsonb_typeof(source_canonical::jsonb)='object'),
 source_sha256 text not null check (source_sha256 ~ '^[0-9a-f]{64}$'),
 customer_snapshot jsonb not null,
 destination_revision bigint not null,
 destination_config jsonb not null,
 event jsonb not null,
 issued_by uuid not null,
 issued_at timestamptz not null default clock_timestamp(),
 posting_authorized boolean not null default false check (posting_authorized=false),
 unique(business_id,document_id),
 unique(business_id,document_number),
 check (source_sha256=encode(sha256(convert_to(source_canonical,'UTF8')),'hex'))
);
create table public.liyanna_invoice_voids (
 id uuid primary key default gen_random_uuid(),
 business_id uuid not null references public.liyanna_businesses(id),
 issuance_id uuid not null unique references public.liyanna_invoice_issuances(id),
 reason text not null check (length(btrim(reason)) between 3 and 500),
 voided_by uuid not null,
 voided_at timestamptz not null default clock_timestamp()
);
alter table public.liyanna_invoice_issuances enable row level security;
alter table public.liyanna_invoice_voids enable row level security;
create policy issuance_owner_read on public.liyanna_invoice_issuances for select to authenticated
 using (liyanna_private.scope(business_id)='owner');
create policy void_owner_read on public.liyanna_invoice_voids for select to authenticated
 using (liyanna_private.scope(business_id)='owner');
revoke all on public.liyanna_invoice_issuances,public.liyanna_invoice_voids from public,anon,authenticated;
grant select on public.liyanna_invoice_issuances,public.liyanna_invoice_voids to authenticated;

create function public.liyanna_invoice_issuance(
 p_business uuid,p_preparation uuid,p_action text default 'read',p_confirmed boolean default false,
 p_issuance uuid default null,p_reason text default null
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
 r public.liyanna_finbase_review_preparations;a public.liyanna_finbase_review_approvals;
 issued public.liyanna_invoice_issuances;v public.liyanna_invoice_voids;consent jsonb;record_data jsonb;
begin
 perform 1 from public.liyanna_businesses where id=p_business for update;
 if auth.uid() is null or liyanna_private.scope(p_business) is distinct from 'owner' then
  raise exception 'owner_required' using errcode='42501';
 end if;
 if p_action is null or p_action not in ('read','issue','void') then raise exception 'invalid_issuance_action';end if;
 if p_action<>'void' and (p_issuance is not null or p_reason is not null) then raise exception 'invalid_issuance_action';end if;
 select * into r from public.liyanna_finbase_review_preparations where business_id=p_business and id=p_preparation;
 if r.id is null then raise exception 'review_preparation_required';end if;
 select * into issued from public.liyanna_invoice_issuances where business_id=p_business and document_id=r.document_id;
 if p_action<>'read' and p_confirmed is distinct from true then raise exception 'issuance_confirmation_required';end if;
 if p_action='issue' then
  if issued.id is not null then
   if issued.preparation_id<>r.id then raise exception 'invoice_already_issued';end if;
   -- Replays return the historical fact even after consent/source changes or voiding.
  else
   consent:=public.liyanna_finbase_review_approval(p_business,r.id,'read');
   if consent->>'status' is distinct from 'approved' then raise exception 'current_owner_approval_required';end if;
   select * into a from public.liyanna_finbase_review_approvals where business_id=p_business and preparation_id=r.id and action='approved';
   if a.id is null or a.actor_id<>auth.uid() then raise exception 'current_owner_approval_required';end if;
   if octet_length(r.source_document::text)>5000000
    or r.source_document->>'type' is distinct from 'invoice'
    or r.source_document#>>'{business,id}' is distinct from p_business::text
    or coalesce(btrim(r.source_document#>>'{business,name}'),'')=''
    or length(r.event->>'documentNumber') not between 1 and 80
    or exists(select 1 from jsonb_array_elements(r.source_document->'items') item where coalesce(btrim(item->>'description'),'')='')
   then raise exception 'invalid_issuance_source';end if;
   if exists(select 1 from public.liyanna_invoice_issuances where business_id=p_business and document_number=r.event->>'documentNumber') then raise exception 'invoice_number_already_issued';end if;
   insert into public.liyanna_invoice_issuances(business_id,document_id,document_number,preparation_id,approval_id,document_revision,
    source_canonical,source_sha256,customer_snapshot,destination_revision,destination_config,event,issued_by)
   values(p_business,r.document_id,r.event->>'documentNumber',r.id,a.id,r.document_revision,r.source_document::text,
    encode(sha256(convert_to(r.source_document::text,'UTF8')),'hex'),a.customer_snapshot,r.destination_revision,r.destination_config,r.event,auth.uid()) returning * into issued;
  end if;
 elsif p_action='void' then
  if issued.id is null or p_issuance is distinct from issued.id then raise exception 'issued_invoice_required';end if;
  if p_reason is null or length(btrim(p_reason)) not between 3 and 500 then raise exception 'void_reason_required';end if;
  select * into v from public.liyanna_invoice_voids where business_id=p_business and issuance_id=issued.id;
  if v.id is not null and v.reason<>btrim(p_reason) then raise exception 'void_reason_conflict' using errcode='40001';end if;
  if v.id is null then
   insert into public.liyanna_invoice_voids(business_id,issuance_id,reason,voided_by)
   values(p_business,issued.id,btrim(p_reason),auth.uid());
  end if;
 end if;
 if issued.id is not null then
  select * into v from public.liyanna_invoice_voids where business_id=p_business and issuance_id=issued.id;
  record_data:=jsonb_build_object('id',issued.id,'preparationId',issued.preparation_id,'approvalId',issued.approval_id,
   'documentId',issued.document_id,'documentRevision',issued.document_revision,'documentNumber',issued.document_number,
   'sourceCanonical',issued.source_canonical,'sourceSha256',issued.source_sha256,'event',issued.event,
   'destinationRevision',issued.destination_revision,'destination',issued.destination_config,
   'issuedBy',issued.issued_by,'issuedAt',issued.issued_at,
   'void',case when v.id is null then null else jsonb_build_object('id',v.id,'reason',v.reason,'voidedBy',v.voided_by,'voidedAt',v.voided_at) end);
 end if;
 return jsonb_build_object('businessId',p_business,'preparationId',r.id,'documentId',r.document_id,
  'status',case when issued.id is null then 'not_issued' when v.id is null then 'issued' else 'voided' end,
  'record',record_data,'postingAuthorized',false,'customerDeliveryVerified',false);
end $$;
revoke all on function public.liyanna_invoice_issuance(uuid,uuid,text,boolean,uuid,text) from public,anon,authenticated;
grant execute on function public.liyanna_invoice_issuance(uuid,uuid,text,boolean,uuid,text) to authenticated;

-- Summary pages keep source snapshots out of list responses; records remain accessible
-- even after the source document is deleted or the review inbox's 30-row window moves.
create index invoice_issuance_history_page on public.liyanna_invoice_issuances(business_id,issued_at desc,id desc);
create function public.liyanna_invoice_issuance_history(p_business uuid,p_before timestamptz default null,p_before_id uuid default null)
 returns jsonb language plpgsql security definer set search_path='' as $$
declare r record;items jsonb:='[]'::jsonb;cursor_data jsonb;counted integer:=0;more boolean:=false;
begin
 perform 1 from public.liyanna_businesses where id=p_business for share;
 if auth.uid() is null or liyanna_private.scope(p_business) is distinct from 'owner' then raise exception 'owner_required' using errcode='42501';end if;
 if (p_before is null)<>(p_before_id is null) then raise exception 'invalid_history_cursor';end if;
 for r in select i.id,i.preparation_id,i.document_id,i.document_number,i.document_revision,i.issued_at,v.id as void_id
  from public.liyanna_invoice_issuances i left join public.liyanna_invoice_voids v on v.issuance_id=i.id and v.business_id=p_business
  where i.business_id=p_business and (p_before is null or (i.issued_at,i.id)<(p_before,p_before_id))
  order by i.issued_at desc,i.id desc limit 21 loop
  counted:=counted+1;if counted>20 then more:=true;exit;end if;
  items:=items||jsonb_build_array(jsonb_build_object('id',r.id,'preparationId',r.preparation_id,'documentId',r.document_id,
   'documentNumber',r.document_number,'documentRevision',r.document_revision,'issuedAt',r.issued_at,'status',case when r.void_id is null then 'issued' else 'voided' end));
  cursor_data:=jsonb_build_object('issuedAt',r.issued_at,'id',r.id);
 end loop;
 return jsonb_build_object('businessId',p_business,'records',items,'nextCursor',case when more then cursor_data else null end,'postingAuthorized',false);
end $$;
revoke all on function public.liyanna_invoice_issuance_history(uuid,timestamptz,uuid) from public,anon,authenticated;
grant execute on function public.liyanna_invoice_issuance_history(uuid,timestamptz,uuid) to authenticated;
