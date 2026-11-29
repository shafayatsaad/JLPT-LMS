begin;

-- Paid periods for one learner must stack after the current effective end.
-- The payment review function calculates this window, but concurrent approvals
-- can otherwise read the same prior end. A user-scoped transaction lock makes
-- each paid entitlement derive its window from the last committed purchase.
create or replace function private.serialize_paid_entitlement_window()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  previous_paid_end timestamptz;
  entitlement_duration interval;
  window_start timestamptz := clock_timestamp();
begin
  if new.status <> 'active' or new.source_payment_submission_id is null then
    return new;
  end if;

  entitlement_duration := new.ends_at - new.starts_at;
  if entitlement_duration <= interval '0 seconds' then
    raise exception 'The paid entitlement duration must be positive';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(new.user_id::text, 70419));

  select max(ue.ends_at) into previous_paid_end
  from public.user_entitlements ue
  where ue.user_id = new.user_id
    and ue.status = 'active'
    and ue.ends_at > clock_timestamp();

  window_start := greatest(window_start, coalesce(previous_paid_end, window_start));
  new.starts_at := window_start;
  new.ends_at := window_start + entitlement_duration;
  return new;
end;
$$;

revoke all on function private.serialize_paid_entitlement_window() from public, anon, authenticated;

drop trigger if exists serialize_paid_entitlement_window on public.user_entitlements;
create trigger serialize_paid_entitlement_window
  before insert on public.user_entitlements
  for each row execute function private.serialize_paid_entitlement_window();

commit;
