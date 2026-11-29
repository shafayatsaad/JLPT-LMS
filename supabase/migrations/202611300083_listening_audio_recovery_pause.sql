begin;

-- Give interrupted listening playback a bounded, auditable recovery window.
-- The section and attempt deadlines are pre-extended by at most three minutes;
-- a successful resume returns any unused pause time to the learner.
alter table public.attempt_section_audio_playbacks
  add column if not exists playback_start_position_ms integer not null default 0
    check (playback_start_position_ms between 0 and 14400000),
  add column if not exists recovery_pause_started_at timestamptz,
  add column if not exists recovery_pause_granted_seconds smallint not null default 0
    check (recovery_pause_granted_seconds between 0 and 180),
  add column if not exists recovery_pause_used_seconds smallint not null default 0
    check (recovery_pause_used_seconds between 0 and 180);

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
  enriched_assets jsonb;
  enriched_section_audio jsonb;
begin
  if actor_id is null then raise exception 'Sign in to access this exam'; end if;
  payload := public.get_exam_attempt_payload_before_preparation(p_attempt_id);
  select a.* into attempt_row from public.exam_attempts a
  where a.id = p_attempt_id and a.user_id = actor_id;
  if not found then raise exception 'Exam attempt was not found'; end if;

  select coalesce(jsonb_agg(asset.value || jsonb_build_object(
    'play_count', coalesce(playback.play_count, 0),
    'recovery_used', coalesce(playback.recovery_used, false),
    'playback_completed_at', playback.completed_at
  )), '[]'::jsonb) into enriched_assets
  from jsonb_array_elements(coalesce(payload -> 'assets', '[]'::jsonb)) as asset(value)
  left join public.attempt_media_playbacks playback
    on playback.attempt_id = p_attempt_id and playback.storage_path = asset.value ->> 'storage_path';

  select coalesce(jsonb_object_agg(section_audio.section_code, section_audio.audio || jsonb_build_object(
    'playback_status', coalesce(playback.status, 'not_started'),
    'recovery_count', coalesce(playback.recovery_count, 0),
    'playback_position_ms', coalesce(playback.last_position_ms, 0),
    'playback_completed_at', playback.completed_at,
    'recovery_pause_started_at', playback.recovery_pause_started_at,
    'recovery_pause_granted_seconds', coalesce(playback.recovery_pause_granted_seconds, 0),
    'recovery_pause_used_seconds', coalesce(playback.recovery_pause_used_seconds, 0)
  )), '{}'::jsonb) into enriched_section_audio
  from jsonb_each(coalesce(attempt_row.form_snapshot -> 'section_audio', '{}'::jsonb)) section_audio(section_code, audio)
  left join public.attempt_section_audio_playbacks playback
    on playback.attempt_id = p_attempt_id and playback.section_code = section_audio.section_code
  where exists (
    select 1 from public.attempt_sections active
    where active.attempt_id = p_attempt_id and active.status = 'active'
      and active.section_code = section_audio.section_code
  );

  payload := jsonb_set(payload, '{assets}', enriched_assets, true);
  payload := jsonb_set(payload, '{section_audio}', enriched_section_audio, true);
  payload := jsonb_set(payload, '{attempt}', coalesce(payload -> 'attempt', '{}'::jsonb) || jsonb_build_object(
    'preparation_required', attempt_row.preparation_required,
    'preparation_started_at', attempt_row.preparation_started_at,
    'preparation_deadline_at', attempt_row.preparation_deadline_at,
    'candidate_name', attempt_row.candidate_name,
    'candidate_number', attempt_row.candidate_number
  ), true);
  return payload;
end;
$$;
revoke all on function public.get_exam_attempt_payload(uuid) from public, anon;
grant execute on function public.get_exam_attempt_payload(uuid) to authenticated;

create or replace function public.claim_exam_section_audio_playback(
  p_attempt_id uuid,
  p_section_code text,
  p_recovery boolean default false
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor_id uuid := (select auth.uid());
  attempt_row public.exam_attempts%rowtype;
  active_section public.attempt_sections%rowtype;
  audio_snapshot jsonb;
  playback public.attempt_section_audio_playbacks%rowtype;
  now_at timestamptz := clock_timestamp();
  elapsed_seconds integer;
  unused_seconds integer;
begin
  if actor_id is null then raise exception 'Sign in before starting listening'; end if;
  select a.* into attempt_row from public.exam_attempts a
  where a.id = p_attempt_id and a.user_id = actor_id for update;
  if not found or attempt_row.status <> 'in_progress' then raise exception 'This exam attempt is not active'; end if;
  perform private.catch_up_exam_sections(p_attempt_id, actor_id);
  select a.* into attempt_row from public.exam_attempts a where a.id = p_attempt_id;
  select s.* into active_section from public.attempt_sections s
  where s.attempt_id = p_attempt_id and s.status = 'active' for update;
  if not found or active_section.section_code <> p_section_code or active_section.section_code not like 'listening%' then
    raise exception 'The listening section is not active';
  end if;
  audio_snapshot := attempt_row.form_snapshot -> 'section_audio' -> p_section_code;
  if audio_snapshot is null or audio_snapshot ->> 'storage_path' is null then
    raise exception 'A complete recording is not configured for this section';
  end if;

  select playback_row.* into playback from public.attempt_section_audio_playbacks playback_row
  where playback_row.attempt_id = p_attempt_id and playback_row.section_code = p_section_code for update;
  if found then
    if playback.status = 'completed' then raise exception 'This listening recording has already finished'; end if;
    if not p_recovery or playback.status not in ('started', 'interrupted', 'failed') then return false; end if;

    if playback.status = 'started' then
      perform public.record_exam_section_audio_event(p_attempt_id, p_section_code, 'interrupted', playback.last_position_ms);
      select playback_row.* into playback from public.attempt_section_audio_playbacks playback_row
      where playback_row.attempt_id = p_attempt_id and playback_row.section_code = p_section_code for update;
    end if;

    now_at := clock_timestamp();
    if playback.recovery_pause_started_at is not null and playback.recovery_pause_granted_seconds > 0 then
      elapsed_seconds := least(
        playback.recovery_pause_granted_seconds::integer,
        greatest(0, floor(extract(epoch from (now_at - playback.recovery_pause_started_at)))::integer)
      );
      unused_seconds := playback.recovery_pause_granted_seconds::integer - elapsed_seconds;
      if unused_seconds > 0 then
        update public.attempt_sections set deadline_at = deadline_at - (unused_seconds * interval '1 second')
        where attempt_id = p_attempt_id and section_code = p_section_code and status = 'active';
        update public.exam_attempts set deadline_at = deadline_at - (unused_seconds * interval '1 second')
        where id = p_attempt_id;
      end if;
      update public.attempt_section_audio_playbacks set
        recovery_pause_used_seconds = least(180, recovery_pause_used_seconds + elapsed_seconds),
        recovery_pause_started_at = null,
        recovery_pause_granted_seconds = 0
      where attempt_id = p_attempt_id and section_code = p_section_code;
      select s.* into active_section from public.attempt_sections s
      where s.attempt_id = p_attempt_id and s.section_code = p_section_code and s.status = 'active' for update;
    end if;

    if active_section.deadline_at <= now_at then raise exception 'The timed listening section has ended'; end if;
    update public.attempt_section_audio_playbacks set status = 'started',
      recovery_count = case when recovery_count = 0 then 1 else recovery_count end,
      playback_start_position_ms = last_position_ms,
      last_started_at = now_at
    where attempt_id = p_attempt_id and section_code = p_section_code;
    insert into public.attempt_section_audio_events (attempt_id, section_code, event_type, position_ms)
    values (p_attempt_id, p_section_code, 'recovery_started', playback.last_position_ms);
    return true;
  end if;

  if p_recovery then return false; end if;
  if active_section.deadline_at <= now_at then raise exception 'The timed listening section has ended'; end if;
  insert into public.attempt_section_audio_playbacks (
    attempt_id, section_code, storage_path, status, started_at, last_started_at
  ) values (
    p_attempt_id, p_section_code, audio_snapshot ->> 'storage_path', 'started', now_at, now_at
  );
  insert into public.attempt_section_audio_events (attempt_id, section_code, event_type)
  values (p_attempt_id, p_section_code, 'started');
  return true;
end;
$$;
revoke all on function public.claim_exam_section_audio_playback(uuid, text, boolean) from public, anon;
grant execute on function public.claim_exam_section_audio_playback(uuid, text, boolean) to authenticated;

create or replace function public.record_exam_section_audio_event(
  p_attempt_id uuid,
  p_section_code text,
  p_event_type text,
  p_position_ms integer default 0
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor_id uuid := (select auth.uid());
  attempt_row public.exam_attempts%rowtype;
  playback public.attempt_section_audio_playbacks%rowtype;
  active_section public.attempt_sections%rowtype;
  permitted text[] := array['interrupted', 'failed', 'buffering', 'progress', 'page_unload', 'visibility_lost', 'visibility_restored', 'section_timed_out'];
  grant_seconds integer := 0;
begin
  if actor_id is null then raise exception 'Sign in before recording listening status'; end if;
  if p_event_type <> all(permitted) or p_position_ms < 0 or p_position_ms > 14400000 then
    raise exception 'Invalid listening playback event';
  end if;
  select a.* into attempt_row from public.exam_attempts a
  where a.id = p_attempt_id and a.user_id = actor_id and a.status in ('in_progress', 'submitted', 'expired')
  for update;
  if not found or attempt_row.form_snapshot -> 'section_audio' -> p_section_code ->> 'storage_path' is null then
    raise exception 'This listening recording is not part of the current attempt';
  end if;

  insert into public.attempt_section_audio_events (attempt_id, section_code, event_type, position_ms)
  values (p_attempt_id, p_section_code, p_event_type, p_position_ms);

  select playback_row.* into playback from public.attempt_section_audio_playbacks playback_row
  where playback_row.attempt_id = p_attempt_id and playback_row.section_code = p_section_code for update;
  if not found then return true; end if;

  if p_event_type in ('interrupted', 'failed', 'page_unload', 'section_timed_out') then
    select s.* into active_section from public.attempt_sections s
    where s.attempt_id = p_attempt_id and s.section_code = p_section_code and s.status = 'active' for update;
    if p_event_type in ('interrupted', 'failed') and attempt_row.status = 'in_progress'
      and found and playback.status = 'started'
      and playback.recovery_pause_started_at is null
      and playback.recovery_pause_used_seconds < 180 then
      grant_seconds := 180 - playback.recovery_pause_used_seconds;
      update public.attempt_sections set deadline_at = deadline_at + (grant_seconds * interval '1 second')
      where attempt_id = p_attempt_id and section_code = p_section_code and status = 'active';
      update public.exam_attempts set deadline_at = deadline_at + (grant_seconds * interval '1 second')
      where id = p_attempt_id;
    end if;
    update public.attempt_section_audio_playbacks set
      status = case when p_event_type in ('page_unload', 'section_timed_out') then 'interrupted' else p_event_type end,
      last_position_ms = p_position_ms,
      recovery_pause_started_at = case when grant_seconds > 0 then clock_timestamp() else recovery_pause_started_at end,
      recovery_pause_granted_seconds = case when grant_seconds > 0 then grant_seconds else recovery_pause_granted_seconds end
    where attempt_id = p_attempt_id and section_code = p_section_code and status = 'started';
  elsif p_event_type in ('buffering', 'progress') then
    update public.attempt_section_audio_playbacks set last_position_ms = p_position_ms
    where attempt_id = p_attempt_id and section_code = p_section_code and status = 'started';
  end if;
  return true;
end;
$$;
revoke all on function public.record_exam_section_audio_event(uuid, text, text, integer) from public, anon;
grant execute on function public.record_exam_section_audio_event(uuid, text, text, integer) to authenticated;

create or replace function public.complete_exam_section_audio_playback(
  p_attempt_id uuid,
  p_section_code text,
  p_position_ms integer default 0
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor_id uuid := (select auth.uid());
  playback public.attempt_section_audio_playbacks%rowtype;
  attempt_row public.exam_attempts%rowtype;
  active_section public.attempt_sections%rowtype;
  recording_duration numeric;
  remaining_duration numeric;
  now_at timestamptz := clock_timestamp();
begin
  if actor_id is null then raise exception 'Sign in before completing listening'; end if;
  if p_position_ms < 0 or p_position_ms > 14400000 then raise exception 'Invalid playback position'; end if;
  select a.* into attempt_row from public.exam_attempts a
  where a.id = p_attempt_id and a.user_id = actor_id and a.status = 'in_progress' for update;
  if not found then raise exception 'This exam attempt is no longer active'; end if;
  select s.* into active_section from public.attempt_sections s
  where s.attempt_id = p_attempt_id and s.section_code = p_section_code and s.status = 'active' for update;
  if not found or active_section.deadline_at <= now_at then raise exception 'The timed listening section has ended'; end if;
  begin
    recording_duration := (attempt_row.form_snapshot -> 'section_audio' -> p_section_code ->> 'duration_seconds')::numeric;
  exception when others then
    raise exception 'The full listening recording has no verified duration';
  end;
  if recording_duration is null or recording_duration <= 0 then raise exception 'The full listening recording has no verified duration'; end if;
  select playback_row.* into playback from public.attempt_section_audio_playbacks playback_row
  where playback_row.attempt_id = p_attempt_id and playback_row.section_code = p_section_code
  for update;
  if not found then raise exception 'This listening recording was not started for the current attempt'; end if;
  if playback.status = 'completed' then return true; end if;
  if playback.status <> 'started' then raise exception 'The listening recording was interrupted before completion'; end if;
  remaining_duration := greatest(recording_duration - (playback.playback_start_position_ms::numeric / 1000.0), 0);
  if playback.last_started_at + (greatest(remaining_duration - 1.5, 0) * interval '1 second') > now_at then
    raise exception 'The full listening recording has not played for its verified duration';
  end if;

  update public.attempt_section_audio_playbacks
  set status = 'completed', completed_at = coalesce(completed_at, clock_timestamp()), last_position_ms = p_position_ms
  where attempt_id = p_attempt_id and section_code = p_section_code;
  insert into public.attempt_section_audio_events (attempt_id, section_code, event_type, position_ms)
  values (p_attempt_id, p_section_code, 'completed', p_position_ms);
  return true;
end;
$$;
revoke all on function public.complete_exam_section_audio_playback(uuid, text, integer) from public, anon;
grant execute on function public.complete_exam_section_audio_playback(uuid, text, integer) to authenticated;

commit;
