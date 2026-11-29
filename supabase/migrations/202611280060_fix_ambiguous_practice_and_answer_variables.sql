begin;

-- These names were also table-column names, which PostgreSQL treated as
-- ambiguous when the RPCs ran. Keep the logic intact and make local variables
-- unambiguous.
create or replace function public.set_exam_answer_flag(
  p_attempt_id uuid,
  p_form_item_id uuid,
  p_is_flagged boolean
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
  item_row jsonb;
  selected_question_id uuid;
begin
  if actor_id is null then raise exception 'Sign in before flagging a question'; end if;
  select a.* into attempt_row from public.exam_attempts a
  where a.id = p_attempt_id and a.user_id = actor_id for update;
  if not found or attempt_row.status <> 'in_progress' then raise exception 'Exam attempt is not active'; end if;
  perform private.catch_up_exam_sections(p_attempt_id, actor_id);
  select a.* into attempt_row from public.exam_attempts a where a.id = p_attempt_id;
  if attempt_row.status <> 'in_progress' then raise exception 'Exam attempt is closed'; end if;
  select s.* into active_section from public.attempt_sections s
  where s.attempt_id = p_attempt_id and s.status = 'active' for update;
  if not found or active_section.deadline_at <= clock_timestamp() then raise exception 'This section has ended'; end if;

  select item.value into item_row from jsonb_array_elements(attempt_row.form_snapshot -> 'items') item
  where (item.value ->> 'form_item_id')::uuid = p_form_item_id
    and item.value ->> 'section_code' = active_section.section_code;
  if not found then raise exception 'Question is not in the active section'; end if;
  selected_question_id := (item_row ->> 'question_id')::uuid;

  insert into public.attempt_answers (attempt_id, question_id, exam_form_item_id, is_flagged)
  values (p_attempt_id, selected_question_id, p_form_item_id, p_is_flagged)
  on conflict (attempt_id, question_id) do update set is_flagged = excluded.is_flagged;
  return p_is_flagged;
end;
$$;
revoke all on function public.set_exam_answer_flag(uuid, uuid, boolean) from public, anon;
grant execute on function public.set_exam_answer_flag(uuid, uuid, boolean) to authenticated;

create or replace function public.start_targeted_practice(
  p_level public.jlpt_level,
  p_tag_slug text,
  p_request_key uuid
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor_id uuid := (select auth.uid());
  selected_tag_id uuid;
  session_id uuid;
  eligible_count integer;
  inserted_count integer;
begin
  if actor_id is null then raise exception 'Sign in before starting practice'; end if;
  if p_request_key is null then raise exception 'A request key is required'; end if;
  if p_level is null or length(trim(coalesce(p_tag_slug, ''))) = 0 then
    raise exception 'Choose a JLPT level and skill';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(actor_id::text, 15));
  select s.id into session_id from public.practice_sessions s
  where s.user_id = actor_id and s.request_key = p_request_key;
  if found then return session_id; end if;

  select t.id into selected_tag_id from public.tags t
  where t.slug = lower(trim(p_tag_slug)) and t.tag_type = 'skill';
  if not found then raise exception 'That skill is not available for practice'; end if;

  select count(*)::integer into eligible_count
  from public.questions q
  join public.question_tags qt on qt.question_id = q.id and qt.tag_id = selected_tag_id
  where private.is_targeted_practice_question(q.id, p_level);
  if eligible_count < 5 then raise exception 'This skill does not have five reviewed practice questions yet'; end if;

  insert into public.practice_sessions (user_id, level, tag_slug, request_key)
  values (actor_id, p_level, lower(trim(p_tag_slug)), p_request_key)
  returning id into session_id;

  insert into public.practice_session_items (session_id, question_id, position)
  select session_id, selected.question_id, selected.position::smallint
  from (
    select q.id as question_id,
      row_number() over (
        order by
          case when exists (
            select 1 from public.practice_session_items recent_item
            join public.practice_sessions recent_session on recent_session.id = recent_item.session_id
            where recent_session.user_id = actor_id
              and recent_session.created_at > clock_timestamp() - interval '7 days'
              and recent_item.question_id = q.id
          ) then 1 else 0 end,
          uqs.last_seen_at nulls first,
          random()
      ) as position
    from public.questions q
    join public.question_tags qt on qt.question_id = q.id and qt.tag_id = selected_tag_id
    left join public.user_question_stats uqs on uqs.user_id = actor_id and uqs.question_id = q.id
    where private.is_targeted_practice_question(q.id, p_level)
  ) selected
  order by selected.position
  limit 5;

  get diagnostics inserted_count = row_count;
  if inserted_count <> 5 then raise exception 'Could not prepare the complete practice set'; end if;
  return session_id;
end;
$$;
revoke all on function public.start_targeted_practice(public.jlpt_level, text, uuid) from public, anon;
grant execute on function public.start_targeted_practice(public.jlpt_level, text, uuid) to authenticated;

commit;
