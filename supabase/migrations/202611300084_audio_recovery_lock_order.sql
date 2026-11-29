begin;

-- Keep the audio event lock order aligned with claim and completion: attempt,
-- active section, then playback. This prevents concurrent recovery events from
-- deadlocking while they grant or settle the bounded timer pause.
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
  active_section_found boolean := false;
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

  if p_event_type in ('interrupted', 'failed') and attempt_row.status = 'in_progress' then
    select s.* into active_section from public.attempt_sections s
    where s.attempt_id = p_attempt_id and s.section_code = p_section_code and s.status = 'active' for update;
    active_section_found := found;
  end if;

  insert into public.attempt_section_audio_events (attempt_id, section_code, event_type, position_ms)
  values (p_attempt_id, p_section_code, p_event_type, p_position_ms);

  select playback_row.* into playback from public.attempt_section_audio_playbacks playback_row
  where playback_row.attempt_id = p_attempt_id and playback_row.section_code = p_section_code for update;
  if not found then return true; end if;

  if p_event_type in ('interrupted', 'failed', 'page_unload', 'section_timed_out') then
    if p_event_type in ('interrupted', 'failed') and attempt_row.status = 'in_progress'
      and active_section_found and playback.status = 'started'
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

commit;
