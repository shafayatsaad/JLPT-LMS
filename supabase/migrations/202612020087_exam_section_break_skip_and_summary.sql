-- Restore section break metadata dropped by 202611300083, expose overall attempt
-- answer/flagged summary counts on get_exam_attempt_payload, and let the attempt
-- owner continue immediately from a section break when ready.

begin;

alter function public.get_exam_attempt_payload(uuid)
  rename to get_exam_attempt_payload_before_summary;
revoke all on function public.get_exam_attempt_payload_before_summary(uuid)
  from public, anon, authenticated;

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
  total_questions_count integer := 0;
  answered_questions_count integer := 0;
  flagged_questions_count integer := 0;
begin
  if actor_id is null then raise exception 'Sign in to access this exam'; end if;
  payload := public.get_exam_attempt_payload_before_summary(p_attempt_id);
  select a.* into attempt_row
  from public.exam_attempts a
  where a.id = p_attempt_id and a.user_id = actor_id;
  if not found then raise exception 'Exam attempt was not found'; end if;

  select
    count(*)::integer,
    count(*) filter (where aa.selected_option_id is not null)::integer,
    count(*) filter (where coalesce(aa.is_flagged, false))::integer
  into total_questions_count, answered_questions_count, flagged_questions_count
  from jsonb_array_elements(coalesce(attempt_row.form_snapshot -> 'items', '[]'::jsonb)) item
  left join public.attempt_answers aa
    on aa.attempt_id = p_attempt_id
    and aa.exam_form_item_id = (item.value ->> 'form_item_id')::uuid;

  payload := jsonb_set(
    payload,
    '{attempt}',
    coalesce(payload -> 'attempt', '{}'::jsonb) || jsonb_build_object(
      'break_started_at', attempt_row.break_started_at,
      'break_deadline_at', attempt_row.break_deadline_at,
      'break_from_section_order', attempt_row.break_from_section_order,
      'break_extended_at', attempt_row.break_extended_at,
      'total_questions', total_questions_count,
      'answered_questions', answered_questions_count,
      'flagged_questions', flagged_questions_count
    ),
    true
  );

  return payload;
end;
$$;

revoke all on function public.get_exam_attempt_payload(uuid) from public, anon;
grant execute on function public.get_exam_attempt_payload(uuid) to authenticated;

create or replace function public.skip_exam_section_break(p_attempt_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor_id uuid := (select auth.uid());
  attempt_row public.exam_attempts%rowtype;
  last_completed_order integer := 0;
  has_active_section boolean := false;
  has_locked_section boolean := false;
  now_at timestamptz := clock_timestamp();
begin
  if actor_id is null then raise exception 'Sign in to continue to the next section'; end if;
  select a.* into attempt_row
  from public.exam_attempts a
  where a.id = p_attempt_id and a.user_id = actor_id
  for update;

  if not found then raise exception 'Exam attempt was not found'; end if;
  if attempt_row.status <> 'in_progress' then
    return jsonb_build_object('status', attempt_row.status, 'advanced', false);
  end if;

  select
    exists (select 1 from public.attempt_sections s where s.attempt_id = p_attempt_id and s.status = 'active'),
    exists (select 1 from public.attempt_sections s where s.attempt_id = p_attempt_id and s.status = 'locked'),
    coalesce((
      select max(s.section_order)
      from public.attempt_sections s
      where s.attempt_id = p_attempt_id and s.status in ('completed', 'expired')
    ), 0)
  into has_active_section, has_locked_section, last_completed_order;

  if attempt_row.break_deadline_at is not null then
    update public.exam_attempts
    set break_deadline_at = now_at - interval '1 millisecond'
    where id = p_attempt_id and user_id = actor_id;
  elsif not has_active_section and has_locked_section then
    update public.exam_attempts
    set break_started_at = coalesce(break_started_at, now_at - interval '1 millisecond'),
        break_deadline_at = now_at - interval '1 millisecond',
        break_from_section_order = coalesce(break_from_section_order, last_completed_order)
    where id = p_attempt_id and user_id = actor_id;
  end if;

  perform private.catch_up_exam_sections(p_attempt_id, actor_id);
  select a.* into attempt_row from public.exam_attempts a where a.id = p_attempt_id;
  return jsonb_build_object('status', attempt_row.status, 'advanced', true);
end;
$$;

revoke all on function public.skip_exam_section_break(uuid) from public, anon;
grant execute on function public.skip_exam_section_break(uuid) to authenticated;

commit;
