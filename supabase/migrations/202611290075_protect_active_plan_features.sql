begin;

-- Entitlements consult the plan's feature map during exam start. Keep that
-- map stable while a learner has a live or pending purchase tied to the plan;
-- price, label and future duration edits remain available. A capability
-- change must use a new plan code so existing buyers keep what they bought.
alter function public.save_admin_payment_plan(text, text, text, numeric, integer, jsonb, boolean)
  rename to save_admin_payment_plan_before_feature_guard;
revoke all on function public.save_admin_payment_plan_before_feature_guard(text, text, text, numeric, integer, jsonb, boolean)
  from public, anon, authenticated;

create or replace function public.save_admin_payment_plan(
  p_code text,
  p_name text,
  p_name_bn text,
  p_price numeric,
  p_duration_days integer,
  p_features jsonb,
  p_is_active boolean
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor_id uuid := (select auth.uid());
  code_value text := lower(trim(coalesce(p_code, '')));
  existing_plan public.plans%rowtype;
begin
  if actor_id is null or not (select private.has_any_role(array['admin'::public.app_role])) then
    raise exception 'Administrator access is required';
  end if;

  select * into existing_plan from public.plans where code = code_value for update;
  if found
    and existing_plan.features is distinct from p_features
    and (
      exists (
        select 1 from public.user_entitlements ue
        where ue.plan_id = existing_plan.id
          and ue.status = 'active'
          and ue.ends_at > clock_timestamp()
      )
      or exists (
        select 1 from public.payment_submissions ps
        where ps.plan_id = existing_plan.id
          and ps.cancelled_at is null
          and ps.status in ('pending', 'needs_review')
      )
    ) then
    raise exception 'Create a new plan code to change features while a purchase is active or pending';
  end if;

  return public.save_admin_payment_plan_before_feature_guard(
    p_code, p_name, p_name_bn, p_price, p_duration_days, p_features, p_is_active
  );
end;
$$;

revoke all on function public.save_admin_payment_plan(text, text, text, numeric, integer, jsonb, boolean) from public, anon;
grant execute on function public.save_admin_payment_plan(text, text, text, numeric, integer, jsonb, boolean) to authenticated;

commit;
