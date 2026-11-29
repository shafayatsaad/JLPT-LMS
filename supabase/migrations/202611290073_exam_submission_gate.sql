begin;

alter function public.submit_exam_attempt(uuid) rename to submit_exam_attempt_before_section_gate;
revoke all on function public.submit_exam_attempt_before_section_gate(uuid) from public, anon, authenticated;

create or replace function public.submit_exam_attempt(p_attempt_id uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor_id uuid := (select auth.uid());
  attempt_row public.exam_attempts%rowtype;
begin
  if actor_id is null then raise exception 'Sign in before submitting this exam'; end if;
  select a.* into attempt_row from public.exam_attempts a
  where a.id = p_attempt_id and a.user_id = actor_id for update;
  if not found then raise exception 'Exam attempt was not found'; end if;
  if attempt_row.status <> 'in_progress' then return public.submit_exam_attempt_before_section_gate(p_attempt_id); end if;

  perform private.catch_up_exam_sections(p_attempt_id, actor_id);
  select a.* into attempt_row from public.exam_attempts a where a.id = p_attempt_id;
  if attempt_row.status <> 'in_progress' then return public.submit_exam_attempt_before_section_gate(p_attempt_id); end if;
  if attempt_row.break_deadline_at is not null or exists (
    select 1 from public.attempt_sections s
    where s.attempt_id = p_attempt_id and s.status in ('active', 'locked')
  ) then
    raise exception 'Complete all exam sections and breaks before submitting the exam';
  end if;
  return public.submit_exam_attempt_before_section_gate(p_attempt_id);
end;
$$;
revoke all on function public.submit_exam_attempt(uuid) from public, anon;
grant execute on function public.submit_exam_attempt(uuid) to authenticated;

-- Do not let a learner call the section RPC to skip timed pages. Listening
-- sections may advance when their approved complete recording finishes.
alter function public.advance_exam_section(uuid) rename to advance_exam_section_before_time_gate;
revoke all on function public.advance_exam_section_before_time_gate(uuid) from public, anon, authenticated;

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
begin
  if actor_id is null then raise exception 'Sign in before changing sections'; end if;
  select a.* into attempt_row from public.exam_attempts a
  where a.id = p_attempt_id and a.user_id = actor_id for update;
  if not found then raise exception 'Exam attempt was not found'; end if;
  if attempt_row.status <> 'in_progress' then return jsonb_build_object('status', attempt_row.status, 'section_advanced', false); end if;
  perform private.catch_up_exam_sections(p_attempt_id, actor_id);
  select a.* into attempt_row from public.exam_attempts a where a.id = p_attempt_id;
  if attempt_row.status <> 'in_progress' then return jsonb_build_object('status', attempt_row.status, 'section_advanced', false); end if;
  if attempt_row.break_deadline_at is not null then
    return jsonb_build_object('status', 'in_progress', 'section_advanced', false, 'break_deadline_at', attempt_row.break_deadline_at);
  end if;
  select s.* into active_section from public.attempt_sections s
  where s.attempt_id = p_attempt_id and s.status = 'active' for update;
  if not found then return jsonb_build_object('status', 'in_progress', 'section_advanced', false); end if;
  if attempt_row.form_snapshot -> 'section_audio' -> active_section.section_code is not null then
    if not exists (
      select 1 from public.attempt_section_audio_playbacks playback
      where playback.attempt_id = p_attempt_id and playback.section_code = active_section.section_code and playback.status = 'completed'
    ) then raise exception 'Finish the complete listening recording before advancing this section'; end if;
  elsif active_section.deadline_at > clock_timestamp() then
    raise exception 'This section ends when its timer reaches zero';
  end if;
  return public.advance_exam_section_before_time_gate(p_attempt_id);
end;
$$;
revoke all on function public.advance_exam_section(uuid) from public, anon;
grant execute on function public.advance_exam_section(uuid) to authenticated;

commit;
