-- Review consent only: never marks an invoice issued or authorizes posting.
create table public.liyanna_finbase_review_approvals (
 id uuid primary key default gen_random_uuid(),
 business_id uuid not null references public.liyanna_businesses(id) on delete cascade,
 preparation_id uuid not null references public.liyanna_finbase_review_preparations(id),
 action text not null check (action in ('approved','revoked')),
 actor_id uuid not null,
 customer_snapshot jsonb,
 recorded_at timestamptz not null default clock_timestamp(),
 posting_authorized boolean not null default false check (posting_authorized=false),
 unique(preparation_id,action),
 check ((action='approved' and customer_snapshot is not null) or (action='revoked' and customer_snapshot is null))
);
alter table public.liyanna_finbase_review_approvals enable row level security;
create policy approval_owner_read on public.liyanna_finbase_review_approvals for select to authenticated
 using (liyanna_private.scope(business_id)='owner');
revoke all on public.liyanna_finbase_review_approvals from public,anon,authenticated;
grant select on public.liyanna_finbase_review_approvals to authenticated;

create function public.liyanna_finbase_review_approval(
 p_business uuid,p_preparation uuid,p_action text default 'read',p_confirmed boolean default false
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
 r public.liyanna_finbase_review_preparations;
 a public.liyanna_finbase_review_approvals;
 destination public.liyanna_finbase_destinations;
 d jsonb;c jsonb;current_source boolean;revoked boolean;state text;history jsonb;
begin
 perform 1 from public.liyanna_businesses where id=p_business for update;
 if auth.uid() is null or liyanna_private.scope(p_business) is distinct from 'owner' then
  raise exception 'owner_required' using errcode='42501';
 end if;
 if p_action is null or p_action not in ('read','approve','revoke') then raise exception 'invalid_approval_action';end if;
 select * into r from public.liyanna_finbase_review_preparations where business_id=p_business and id=p_preparation;
 if r.id is null then raise exception 'review_preparation_required';end if;
 select * into a from public.liyanna_finbase_review_approvals where business_id=p_business and preparation_id=r.id and action='approved';
 select exists(select 1 from public.liyanna_finbase_review_approvals where business_id=p_business and preparation_id=r.id and action='revoked') into revoked;
 select payload into d from public.liyanna_documents where business_id=p_business and id=r.document_id and kind='invoice' for share;
 select payload into c from public.liyanna_customers where business_id=p_business and id=r.customer_id for share;
 select * into destination from public.liyanna_finbase_destinations where business_id=p_business for share;
 current_source:=coalesce(d=r.source_document and destination.status='draft'
  and destination.revision=r.destination_revision and destination.config=r.destination_config
  and c is not null and c->>'name'=d#>>'{customer,name}'
  and coalesce(c->>'email','')=coalesce(d#>>'{customer,email}','')
  and coalesce(c->>'phone','')=coalesce(d#>>'{customer,phone}','')
  and coalesce(c->>'address','')=coalesce(d#>>'{customer,address}','')
  and (a.id is null or (c=a.customer_snapshot and a.actor_id=auth.uid())),false);
 if p_action<>'read' and p_confirmed is distinct from true then raise exception 'approval_confirmation_required';end if;
 if p_action='approve' then
  if revoked then raise exception 'review_approval_revoked';end if;
  if not current_source then raise exception 'review_approval_stale' using errcode='40001';end if;
  if a.id is null then
   insert into public.liyanna_finbase_review_approvals(business_id,preparation_id,action,actor_id,customer_snapshot)
   values(p_business,r.id,'approved',auth.uid(),c) returning * into a;
  end if;
 elsif p_action='revoke' then
  if a.id is null then raise exception 'review_approval_required';end if;
  insert into public.liyanna_finbase_review_approvals(business_id,preparation_id,action,actor_id)
  values(p_business,r.id,'revoked',auth.uid()) on conflict(preparation_id,action) do nothing;
  revoked:=true;
 end if;
 state:=case when revoked then 'revoked' when not current_source then 'stale' when a.id is null then 'unapproved' else 'approved' end;
 select coalesce(jsonb_agg(jsonb_build_object('id',id,'action',action,'actorId',actor_id,'recordedAt',recorded_at) order by recorded_at,id),'[]'::jsonb)
 into history from public.liyanna_finbase_review_approvals where business_id=p_business and preparation_id=r.id;
 return jsonb_build_object('businessId',p_business,'preparationId',r.id,'status',state,'history',history,
  'postingAuthorized',false,'issuanceVerified',false);
end $$;
revoke all on function public.liyanna_finbase_review_approval(uuid,uuid,text,boolean) from public,anon,authenticated;
grant execute on function public.liyanna_finbase_review_approval(uuid,uuid,text,boolean) to authenticated;
