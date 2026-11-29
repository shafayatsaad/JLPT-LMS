begin;

-- New exams retain the candidate cover but no longer reserve five minutes of
-- the candidate's section clock for preparation.
alter table public.exam_attempts
  add column if not exists break_started_at timestamptz,
  add column if not exists break_deadline_at timestamptz,
  add column if not exists break_from_section_order integer,
  add column if not exists break_extended_at timestamptz;

create or replace function public.begin_exam_preparation(
  p_attempt_id uuid,
  p_candidate_name text,
  p_candidate_number text default null
)
returns timestamptz
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor_id uuid := (select auth.uid());
  attempt_row public.exam_attempts%rowtype;
  first_section public.attempt_sections%rowtype;
  candidate_name_value text := nullif(pg_catalog.btrim(pg_catalog.regexp_replace(coalesce(p_candidate_name, ''), '[[:cntrl:]]', '', 'g')), '');
  candidate_number_value text := nullif(pg_catalog.btrim(pg_catalog.regexp_replace(coalesce(p_candidate_number, ''), '[[:cntrl:]]', '', 'g')), '');
  section_seconds bigint;
  exam_started timestamptz := clock_timestamp();
begin
  if actor_id is null then raise exception 'Sign in before beginning the exam'; end if;
  if candidate_name_value is null or char_length(candidate_name_value) > 120 then
    raise exception 'Enter a candidate name of 1 to 120 characters';
  end if;
  if candidate_number_value is not null and char_length(candidate_number_value) > 60 then
    raise exception 'Candidate number is limited to 60 characters';
  end if;

  select a.* into attempt_row from public.exam_attempts a
  where a.id = p_attempt_id and a.user_id = actor_id for update;
  if not found or attempt_row.status <> 'in_progress' then raise exception 'This exam attempt is not active'; end if;
  if not attempt_row.preparation_required then raise exception 'This attempt is not waiting for candidate information'; end if;
  if attempt_row.preparation_started_at is not null then return attempt_row.preparation_deadline_at; end if;

  select coalesce(sum(s.duration_seconds), 0)::bigint into section_seconds
  from public.attempt_sections s where s.attempt_id = p_attempt_id;
  if section_seconds <= 0 then raise exception 'The exam has no valid section timing'; end if;
  select s.* into first_section from public.attempt_sections s
  where s.attempt_id = p_attempt_id and s.status = 'locked'
  order by s.section_order limit 1 for update;
  if not found then raise exception 'The exam has no available section'; end if;

  update public.exam_attempts
  set candidate_name = candidate_name_value,
      candidate_number = candidate_number_value,
      preparation_started_at = exam_started,
      preparation_deadline_at = exam_started,
      started_at = exam_started,
      deadline_at = exam_started + (section_seconds * interval '1 second')
  where id = p_attempt_id;
  update public.attempt_sections
  set status = 'active', started_at = exam_started,
      deadline_at = exam_started + (first_section.duration_seconds * interval '1 second')
  where id = first_section.id;
  return exam_started;
end;
$$;
revoke all on function public.begin_exam_preparation(uuid, text, text) from public, anon;
grant execute on function public.begin_exam_preparation(uuid, text, text) to authenticated;

-- Section completion leads to a server-timed two-minute break. The deadline
-- survives refresh/reconnect; a single three-minute extension is allowed.
create or replace function private.catch_up_exam_sections(p_attempt_id uuid, p_actor_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  attempt_row public.exam_attempts%rowtype;
  active_row public.attempt_sections%rowtype;
  next_row public.attempt_sections%rowtype;
  prior_order integer := 0;
  scheduled_start timestamptz;
  scheduled_deadline timestamptz;
  next_break_start timestamptz;
  break_elapsed boolean := false;
  now_at timestamptz := clock_timestamp();
  remaining_seconds bigint;
begin
  select a.* into attempt_row
  from public.exam_attempts a
  where a.id = p_attempt_id and a.user_id = p_actor_id
  for update;
  if not found or attempt_row.status <> 'in_progress' then return; end if;
  if attempt_row.preparation_required then
    if attempt_row.preparation_started_at is null then return; end if;
    if attempt_row.preparation_deadline_at > now_at then return; end if;
  end if;

  loop
    if attempt_row.break_deadline_at is not null then
      if attempt_row.break_deadline_at > now_at then return; end if;
      break_elapsed := true;
      prior_order := coalesce(attempt_row.break_from_section_order, 0);
      scheduled_start := attempt_row.break_deadline_at;
      update public.exam_attempts
      set break_started_at = null, break_deadline_at = null,
          break_from_section_order = null, break_extended_at = null
      where id = p_attempt_id;
      attempt_row.break_deadline_at := null;
    else
      select s.* into active_row
      from public.attempt_sections s
      where s.attempt_id = p_attempt_id and s.status = 'active'
      order by s.section_order limit 1 for update;
      if found then
        if active_row.deadline_at > now_at then return; end if;
        prior_order := active_row.section_order;
        scheduled_start := active_row.deadline_at;
        update public.attempt_sections
        set status = 'expired', completed_at = active_row.deadline_at
        where id = active_row.id;
      else
        select s.section_order, s.completed_at into prior_order, scheduled_start
        from public.attempt_sections s
        where s.attempt_id = p_attempt_id and s.status in ('completed', 'expired')
        order by s.section_order desc limit 1;
        if not found then
          prior_order := 0;
          scheduled_start := case
            when attempt_row.preparation_required then attempt_row.preparation_deadline_at
            else attempt_row.started_at
          end;
        end if;
      end if;
    end if;

    select s.* into next_row
    from public.attempt_sections s
    where s.attempt_id = p_attempt_id and s.status = 'locked' and s.section_order > prior_order
    order by s.section_order limit 1 for update;
    if not found then
      if attempt_row.deadline_at is not null and attempt_row.deadline_at <= now_at then
        perform private.finalize_exam_attempt(p_attempt_id, p_actor_id, true);
      end if;
      return;
    end if;

    -- Do not add a break before the first section. Later sections wait through
    -- the persisted break, including when the browser was closed at timeout.
    if prior_order > 0 and not break_elapsed then
      next_break_start := scheduled_start;
      update public.exam_attempts
      set break_started_at = next_break_start,
          break_deadline_at = next_break_start + interval '2 minutes',
          break_from_section_order = prior_order,
          break_extended_at = null
      where id = p_attempt_id;
      select coalesce(sum(s.duration_seconds), 0)::bigint into remaining_seconds
      from public.attempt_sections s where s.attempt_id = p_attempt_id and s.section_order > prior_order;
      update public.exam_attempts
      set deadline_at = (next_break_start + interval '2 minutes') + (remaining_seconds * interval '1 second')
      where id = p_attempt_id;
      select a.* into attempt_row from public.exam_attempts a where a.id = p_attempt_id;
      if attempt_row.break_deadline_at > now_at then return; end if;
      continue;
    end if;

    scheduled_deadline := scheduled_start + (next_row.duration_seconds * interval '1 second');
    if scheduled_deadline <= now_at then
      update public.attempt_sections
      set status = 'expired', started_at = scheduled_start,
          deadline_at = scheduled_deadline, completed_at = scheduled_deadline
      where id = next_row.id;
      prior_order := next_row.section_order;
      scheduled_start := scheduled_deadline;
      attempt_row.break_deadline_at := null;
      break_elapsed := false;
      continue;
    end if;
    update public.attempt_sections
    set status = 'active', started_at = scheduled_start, deadline_at = scheduled_deadline
    where id = next_row.id;
    select coalesce(sum(s.duration_seconds), 0)::bigint into remaining_seconds
    from public.attempt_sections s where s.attempt_id = p_attempt_id and s.section_order >= next_row.section_order;
    update public.exam_attempts
    set deadline_at = scheduled_start + (remaining_seconds * interval '1 second')
    where id = p_attempt_id;
    return;
  end loop;
end;
$$;
revoke all on function private.catch_up_exam_sections(uuid, uuid) from public, anon, authenticated;

create or replace function public.advance_exam_section(p_attempt_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor_id uuid := (select auth.uid());
  attempt_row public.exam_attempts%rowtype;
  active_section public.attempt_sections%rowtype;
  next_section public.attempt_sections%rowtype;
  now_at timestamptz := clock_timestamp();
  remaining_seconds bigint;
  audio_code text;
begin
  if actor_id is null then raise exception 'Sign in before changing sections'; end if;
  select a.* into attempt_row from public.exam_attempts a
  where a.id = p_attempt_id and a.user_id = actor_id for update;
  if not found then raise exception 'Exam attempt was not found'; end if;
  if attempt_row.status <> 'in_progress' then
    return jsonb_build_object('status', attempt_row.status, 'section_advanced', false);
  end if;
  if attempt_row.break_deadline_at is not null then
    return jsonb_build_object('status', 'in_progress', 'section_advanced', false, 'break_deadline_at', attempt_row.break_deadline_at);
  end if;
  select s.* into active_section from public.attempt_sections s
  where s.attempt_id = p_attempt_id and s.status = 'active' for update;
  if not found then
    perform private.catch_up_exam_sections(p_attempt_id, actor_id);
    select a.* into attempt_row from public.exam_attempts a where a.id = p_attempt_id;
    return jsonb_build_object('status', attempt_row.status, 'section_advanced', false, 'break_deadline_at', attempt_row.break_deadline_at);
  end if;
  if active_section.deadline_at <= now_at then
    perform private.catch_up_exam_sections(p_attempt_id, actor_id);
    select a.* into attempt_row from public.exam_attempts a where a.id = p_attempt_id;
    return jsonb_build_object('status', attempt_row.status, 'section_advanced', true, 'break_deadline_at', attempt_row.break_deadline_at);
  end if;
  audio_code := active_section.section_code;
  if attempt_row.form_snapshot -> 'section_audio' -> audio_code is not null
    and not exists (
      select 1 from public.attempt_section_audio_playbacks playback
      where playback.attempt_id = p_attempt_id and playback.section_code = audio_code
        and playback.status = 'completed'
    ) then raise exception 'Finish the complete listening recording before advancing this section'; end if;

  update public.attempt_sections set status = 'completed', completed_at = now_at where id = active_section.id;
  select s.* into next_section from public.attempt_sections s
  where s.attempt_id = p_attempt_id and s.status = 'locked'
  order by s.section_order limit 1 for update;
  if not found then return jsonb_build_object('status', 'in_progress', 'section_advanced', true, 'finished_sections', true); end if;

  update public.exam_attempts
  set break_started_at = now_at,
      break_deadline_at = now_at + interval '2 minutes',
      break_from_section_order = active_section.section_order,
      break_extended_at = null
  where id = p_attempt_id;
  select coalesce(sum(s.duration_seconds), 0)::bigint into remaining_seconds
  from public.attempt_sections s where s.attempt_id = p_attempt_id and s.section_order > active_section.section_order;
  update public.exam_attempts set deadline_at = now_at + interval '2 minutes' + (remaining_seconds * interval '1 second') where id = p_attempt_id;
  return jsonb_build_object('status', 'in_progress', 'section_advanced', true, 'break_started', true,
    'break_deadline_at', now_at + interval '2 minutes', 'next_section_code', next_section.section_code);
end;
$$;
revoke all on function public.advance_exam_section(uuid) from public, anon;
grant execute on function public.advance_exam_section(uuid) to authenticated;

create or replace function public.extend_exam_section_break(p_attempt_id uuid)
returns timestamptz
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor_id uuid := (select auth.uid());
  attempt_row public.exam_attempts%rowtype;
begin
  if actor_id is null then raise exception 'Sign in to extend this section break'; end if;
  select a.* into attempt_row from public.exam_attempts a
  where a.id = p_attempt_id and a.user_id = actor_id for update;
  if not found or attempt_row.status <> 'in_progress' then raise exception 'This exam attempt is not active'; end if;
  if attempt_row.break_deadline_at is null or attempt_row.break_deadline_at <= clock_timestamp() then raise exception 'The section break has ended'; end if;
  if attempt_row.break_extended_at is not null then raise exception 'The section break was already extended'; end if;
  update public.exam_attempts
  set break_deadline_at = break_deadline_at + interval '3 minutes',
      break_extended_at = clock_timestamp(),
      deadline_at = deadline_at + interval '3 minutes'
  where id = p_attempt_id
  returning break_deadline_at into attempt_row.break_deadline_at;
  return attempt_row.break_deadline_at;
end;
$$;
revoke all on function public.extend_exam_section_break(uuid) from public, anon;
grant execute on function public.extend_exam_section_break(uuid) to authenticated;

-- Keep the approved full-section audio payload and add durable break state.
alter function public.get_exam_attempt_payload(uuid) rename to get_exam_attempt_payload_before_section_breaks;
revoke all on function public.get_exam_attempt_payload_before_section_breaks(uuid) from public, anon, authenticated;
create or replace function public.get_exam_attempt_payload(p_attempt_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor_id uuid := (select auth.uid());
  attempt_row public.exam_attempts%rowtype;
  payload jsonb;
begin
  if actor_id is null then raise exception 'Sign in to access this exam'; end if;
  payload := public.get_exam_attempt_payload_before_section_breaks(p_attempt_id);
  select a.* into attempt_row from public.exam_attempts a where a.id = p_attempt_id and a.user_id = actor_id;
  if not found then raise exception 'Exam attempt was not found'; end if;
  payload := jsonb_set(payload, '{attempt}', coalesce(payload -> 'attempt', '{}'::jsonb) || jsonb_build_object(
    'break_started_at', attempt_row.break_started_at,
    'break_deadline_at', attempt_row.break_deadline_at,
    'break_from_section_order', attempt_row.break_from_section_order,
    'break_extended_at', attempt_row.break_extended_at
  ), true);
  return payload;
end;
$$;
revoke all on function public.get_exam_attempt_payload(uuid) from public, anon;
grant execute on function public.get_exam_attempt_payload(uuid) to authenticated;

commit;
