-- Harden auth provisioning, enforce one verified mobile number per account
-- with canonical E.164 normalization, lock down profile security fields,
-- block banned accounts from starting exams/submitting payments, and restore
-- explicit EXECUTE grants on recreated functions.

begin;

alter table public.profiles
  add column if not exists claimed_phone text,
  add column if not exists claimed_phone_at timestamptz,
  add column if not exists verified_phone text,
  add column if not exists phone_verified_at timestamptz;

create unique index if not exists profiles_verified_phone_unique
  on public.profiles (verified_phone)
  where verified_phone is not null;

create index if not exists profiles_claimed_phone_idx
  on public.profiles (claimed_phone, claimed_phone_at desc)
  where claimed_phone is not null;

-- Canonicalize phone strings so variants like +880017..., +880 17..., and 88017...
-- resolve to one canonical E.164 identity (+<country><number>).
create or replace function private.normalize_phone_e164(p_raw text)
returns text
language plpgsql
immutable
set search_path = ''
as $$
declare
  cleaned text := regexp_replace(trim(coalesce(p_raw, '')), '[\s().-]+', '', 'g');
  digits text;
begin
  if cleaned = '' then
    return null;
  end if;

  if left(cleaned, 2) = '00' then
    cleaned := '+' || substr(cleaned, 3);
  elsif left(cleaned, 1) <> '+' then
    if cleaned ~ '^01[3-9][0-9]{8}$' then
      cleaned := '+880' || substr(cleaned, 2);
    else
      cleaned := '+' || cleaned;
    end if;
  end if;

  if cleaned !~ '^\+[1-9][0-9]{7,14}$' then
    return null;
  end if;

  digits := substr(cleaned, 2);

  -- Collapse trunk zero typed after +880 on Bangladesh mobile numbers.
  if digits ~ '^8800(1[3-9][0-9]{8})$' then
    digits := '880' || substr(digits, 5);
  end if;

  if digits !~ '^[1-9][0-9]{7,14}$' then
    return null;
  end if;

  return '+' || digits;
end;
$$;

revoke all on function private.normalize_phone_e164(text) from public, anon, authenticated;

-- Backfill confirmed phones into profiles safely (if duplicates existed in legacy dev DBs,
-- keep the earliest confirmed owner on verified_phone without breaking migration).
with ranked_confirmed as (
  select
    u.id as user_id,
    private.normalize_phone_e164(u.phone) as canonical_phone,
    u.phone_confirmed_at,
    row_number() over (
      partition by private.normalize_phone_e164(u.phone)
      order by u.phone_confirmed_at asc, u.created_at asc, u.id asc
    ) as phone_rank
  from auth.users u
  where u.phone is not null
    and u.phone_confirmed_at is not null
    and private.normalize_phone_e164(u.phone) is not null
)
update public.profiles p
set
  verified_phone = r.canonical_phone,
  phone_verified_at = r.phone_confirmed_at,
  claimed_phone = coalesce(p.claimed_phone, r.canonical_phone),
  claimed_phone_at = coalesce(p.claimed_phone_at, r.phone_confirmed_at),
  updated_at = now()
from ranked_confirmed r
where p.user_id = r.user_id
  and r.phone_rank = 1;

-- Harden account provisioning trigger: strictly sanitize user_metadata, ignore any
-- injected role/entitlement/privilege fields, and normalize claimed_phone safely.
create or replace function private.provision_auth_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  requested_level public.jlpt_level;
  requested_ui_language text;
  sanitized_name text;
  normalized_phone text;
  confirmed_phone text;
begin
  requested_level := case upper(coalesce(new.raw_user_meta_data ->> 'target_level', ''))
    when 'N1' then 'N1'::public.jlpt_level
    when 'N2' then 'N2'::public.jlpt_level
    when 'N3' then 'N3'::public.jlpt_level
    when 'N4' then 'N4'::public.jlpt_level
    when 'N5' then 'N5'::public.jlpt_level
    else null
  end;

  requested_ui_language := case lower(coalesce(new.raw_user_meta_data ->> 'ui_language', 'en'))
    when 'bn' then 'bn'
    else 'en'
  end;

  sanitized_name := left(
    regexp_replace(coalesce(new.raw_user_meta_data ->> 'display_name', ''), '[[:cntrl:]]+', '', 'g'),
    80
  );
  sanitized_name := nullif(trim(sanitized_name), '');

  normalized_phone := private.normalize_phone_e164(
    coalesce(nullif(trim(new.phone), ''), new.raw_user_meta_data ->> 'phone_number')
  );
  confirmed_phone := case
    when new.phone is not null and new.phone_confirmed_at is not null
      then private.normalize_phone_e164(new.phone)
    else null
  end;

  insert into public.profiles (
    user_id,
    display_name,
    target_level,
    explanation_language,
    ui_language,
    claimed_phone,
    claimed_phone_at,
    verified_phone,
    phone_verified_at
  )
  values (
    new.id,
    sanitized_name,
    requested_level,
    'en',
    requested_ui_language,
    normalized_phone,
    case when normalized_phone is not null then now() else null end,
    confirmed_phone,
    case when confirmed_phone is not null then new.phone_confirmed_at else null end
  )
  on conflict (user_id) do nothing;

  insert into public.user_roles (user_id, role)
  values (new.id, 'student'::public.app_role)
  on conflict (user_id, role) do nothing;

  return new;
end;
$$;

revoke all on function private.provision_auth_user() from public, anon, authenticated;

-- Enforce 1 verified mobile number = 1 account across auth.users (race-safe & normalization-safe).
create or replace function private.enforce_unique_normalized_phone()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  canonical_phone text;
begin
  if new.phone is null or trim(new.phone) = '' then
    return new;
  end if;

  canonical_phone := private.normalize_phone_e164(new.phone);
  if canonical_phone is null then
    raise exception 'Enter a valid international mobile number';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('phone-uniq:' || canonical_phone, 0));

  if exists (
    select 1
    from auth.users u
    where u.id <> new.id
      and u.phone is not null
      and u.phone_confirmed_at is not null
      and private.normalize_phone_e164(u.phone) = canonical_phone
  ) or exists (
    select 1
    from public.profiles p
    where p.user_id <> new.id
      and p.verified_phone = canonical_phone
  ) then
    raise exception 'This mobile number is already linked to another account';
  end if;

  return new;
end;
$$;

revoke all on function private.enforce_unique_normalized_phone() from public, anon, authenticated;

drop trigger if exists enforce_unique_normalized_phone_before_write on auth.users;
create trigger enforce_unique_normalized_phone_before_write
  before insert or update of phone, phone_confirmed_at on auth.users
  for each row execute function private.enforce_unique_normalized_phone();

-- Sync verified auth.users phone state onto public.profiles cleanly and clear any stale
-- unverified claim holding the same number.
create or replace function private.sync_verified_phone_to_profile()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  canonical_phone text;
begin
  if new.phone is not null and new.phone_confirmed_at is not null then
    canonical_phone := private.normalize_phone_e164(new.phone);
    if canonical_phone is not null then
      update public.profiles
      set claimed_phone = null,
          claimed_phone_at = null,
          updated_at = now()
      where user_id <> new.id
        and verified_phone is null
        and claimed_phone = canonical_phone;

      update public.profiles
      set verified_phone = canonical_phone,
          phone_verified_at = new.phone_confirmed_at,
          claimed_phone = canonical_phone,
          claimed_phone_at = coalesce(claimed_phone_at, new.phone_confirmed_at),
          updated_at = now()
      where user_id = new.id;
    end if;
  elsif old.phone is distinct from new.phone and new.phone is null then
    update public.profiles
    set verified_phone = null,
        phone_verified_at = null,
        updated_at = now()
    where user_id = new.id;
  end if;

  return new;
end;
$$;

revoke all on function private.sync_verified_phone_to_profile() from public, anon, authenticated;

drop trigger if exists sync_verified_phone_after_auth_update on auth.users;
create trigger sync_verified_phone_after_auth_update
  after update of phone, phone_confirmed_at on auth.users
  for each row execute function private.sync_verified_phone_to_profile();

-- Prevent browser roles (even via direct INSERT or forged payloads) from mutating
-- profile security fields directly.
create or replace function private.protect_profile_security_fields()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  auth_phone text;
  auth_confirmed_at timestamptz;
begin
  -- Triggered helper functions running as table/function owner bypass this when session role isn't anon/authenticated,
  -- or keep verified fields synced directly from auth.users for authenticated calls.
  if current_user in ('anon', 'authenticated') then
    if tg_op = 'INSERT' then
      select private.normalize_phone_e164(u.phone), u.phone_confirmed_at
        into auth_phone, auth_confirmed_at
      from auth.users u
      where u.id = new.user_id;

      new.claimed_phone := null;
      new.claimed_phone_at := null;
      new.verified_phone := case when auth_confirmed_at is not null then auth_phone else null end;
      new.phone_verified_at := case when auth_confirmed_at is not null then auth_confirmed_at else null end;
      new.welcome_seen_at := null;
    elsif tg_op = 'UPDATE' then
      if row(new.user_id, new.claimed_phone, new.claimed_phone_at, new.verified_phone, new.phone_verified_at, new.welcome_seen_at)
        is distinct from
        row(old.user_id, old.claimed_phone, old.claimed_phone_at, old.verified_phone, old.phone_verified_at, old.welcome_seen_at)
      then
        raise exception 'Protected profile security fields cannot be modified directly';
      end if;
    end if;
  end if;

  if new.display_name is not null then
    new.display_name := nullif(trim(left(regexp_replace(new.display_name, '[[:cntrl:]]+', '', 'g'), 80)), '');
  end if;

  return new;
end;
$$;

revoke all on function private.protect_profile_security_fields() from public, anon, authenticated;

drop trigger if exists protect_profile_security_fields on public.profiles;
create trigger protect_profile_security_fields
  before insert or update on public.profiles
  for each row execute function private.protect_profile_security_fields();

-- Block banned accounts from starting attempts or submitting payment requests.
create or replace function private.reject_banned_account_writes()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  banned_until_ts timestamptz;
begin
  select u.banned_until into banned_until_ts
  from auth.users u
  where u.id = new.user_id;

  if banned_until_ts is not null and banned_until_ts > clock_timestamp() then
    raise exception 'This account is temporarily restricted';
  end if;

  return new;
end;
$$;

revoke all on function private.reject_banned_account_writes() from public, anon, authenticated;

drop trigger if exists reject_banned_exam_attempts on public.exam_attempts;
create trigger reject_banned_exam_attempts
  before insert on public.exam_attempts
  for each row execute function private.reject_banned_account_writes();

drop trigger if exists reject_banned_payment_submissions on public.payment_submissions;
create trigger reject_banned_payment_submissions
  before insert on public.payment_submissions
  for each row execute function private.reject_banned_account_writes();

-- Server-only helper (service_role) to verify phone eligibility during Next.js signup.
create or replace function public.check_phone_registration_status(
  p_phone text,
  p_exclude_user_id uuid default null
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  normalized text := private.normalize_phone_e164(p_phone);
begin
  if normalized is null then
    return jsonb_build_object('available', false, 'normalized', null, 'reason', 'invalid');
  end if;

  if exists (
    select 1
    from auth.users u
    where u.phone is not null
      and u.phone_confirmed_at is not null
      and (p_exclude_user_id is null or u.id <> p_exclude_user_id)
      and private.normalize_phone_e164(u.phone) = normalized
  ) or exists (
    select 1
    from public.profiles p
    where p.verified_phone = normalized
      and (p_exclude_user_id is null or p.user_id <> p_exclude_user_id)
  ) then
    return jsonb_build_object('available', false, 'normalized', normalized, 'reason', 'verified_exists');
  end if;

  if exists (
    select 1
    from public.profiles p
    where p.claimed_phone = normalized
      and p.claimed_phone_at > now() - interval '15 minutes'
      and (p_exclude_user_id is null or p.user_id <> p_exclude_user_id)
  ) then
    return jsonb_build_object('available', false, 'normalized', normalized, 'reason', 'recent_claim');
  end if;

  return jsonb_build_object('available', true, 'normalized', normalized, 'reason', 'ok');
end;
$$;

revoke all on function public.check_phone_registration_status(text, uuid) from public, anon, authenticated;
grant execute on function public.check_phone_registration_status(text, uuid) to service_role;

-- Authenticated pre-check used right before dispatching a phone verification OTP.
create or replace function public.is_my_candidate_phone_available(p_phone text)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  actor_id uuid := (select auth.uid());
  normalized text := private.normalize_phone_e164(p_phone);
begin
  if actor_id is null or normalized is null then
    return false;
  end if;

  if exists (
    select 1
    from auth.users u
    where u.id <> actor_id
      and u.phone is not null
      and u.phone_confirmed_at is not null
      and private.normalize_phone_e164(u.phone) = normalized
  ) or exists (
    select 1
    from public.profiles p
    where p.user_id <> actor_id
      and p.verified_phone = normalized
  ) then
    return false;
  end if;

  return true;
end;
$$;

revoke all on function public.is_my_candidate_phone_available(text) from public, anon;
grant execute on function public.is_my_candidate_phone_available(text) to authenticated;

-- Restore explicit EXECUTE grants on recreated functions (migration 080 & 064 & trigger helpers).
revoke all on function public.prevent_approved_question_mutation() from public, anon, authenticated;
revoke all on function public.prevent_frozen_form_mutation() from public, anon, authenticated;
revoke all on function public.prevent_audit_event_mutation() from public, anon, authenticated;

revoke all on function public.get_content_asset_review_queue() from public, anon;
grant execute on function public.get_content_asset_review_queue() to authenticated;

revoke all on function public.create_question_draft(
  uuid, integer, public.jlpt_level, text, text, text, jsonb, jsonb, text, jsonb, jsonb, smallint, text, text, text
) from public, anon;
grant execute on function public.create_question_draft(
  uuid, integer, public.jlpt_level, text, text, text, jsonb, jsonb, text, jsonb, jsonb, smallint, text, text, text
) to authenticated;

revoke all on function public.update_question_draft(
  uuid, public.jlpt_level, text, text, text, jsonb, jsonb, text, jsonb, jsonb, smallint, text, text, text
) from public, anon;
grant execute on function public.update_question_draft(
  uuid, public.jlpt_level, text, text, text, jsonb, jsonb, text, jsonb, jsonb, smallint, text, text, text
) to authenticated;

revoke all on function public.submit_question_for_review(uuid) from public, anon;
grant execute on function public.submit_question_for_review(uuid) to authenticated;

revoke all on function public.start_exam_attempt(uuid, uuid) from public, anon;
grant execute on function public.start_exam_attempt(uuid, uuid) to authenticated;

revoke all on function public.submit_content_asset_for_review(uuid) from public, anon;
grant execute on function public.submit_content_asset_for_review(uuid) to authenticated;

revoke all on function public.submit_question_set_section_for_review(uuid, text) from public, anon;
grant execute on function public.submit_question_set_section_for_review(uuid, text) to authenticated;

revoke all on function public.review_question_set_section(uuid, text, text, text) from public, anon;
grant execute on function public.review_question_set_section(uuid, text, text, text) to authenticated;

revoke all on function public.review_exam_blueprint(uuid, text, text) from public, anon;
grant execute on function public.review_exam_blueprint(uuid, text, text) to authenticated;

revoke all on function public.validate_exam_form(uuid, text) from public, anon;
grant execute on function public.validate_exam_form(uuid, text) to authenticated;

revoke all on function public.publish_exam_form(uuid, text) from public, anon;
grant execute on function public.publish_exam_form(uuid, text) to authenticated;

commit;
