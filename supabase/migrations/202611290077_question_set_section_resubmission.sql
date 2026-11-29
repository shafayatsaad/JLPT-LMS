begin;

create or replace function public.submit_question_set_section_for_review(
  p_set_id uuid,
  p_section_code text
)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor_id uuid := (select auth.uid());
  set_row public.question_sets%rowtype;
  item_row record;
  draft_count integer := 0;
  submitted_count integer := 0;
begin
  if actor_id is null or not (select private.has_any_role(array['content_editor'::public.app_role, 'admin'::public.app_role])) then raise exception 'Content editor role required'; end if;
  if nullif(trim(coalesce(p_section_code, '')), '') is null or length(p_section_code) > 80 then raise exception 'Choose a valid question section'; end if;

  select * into set_row from public.question_sets where id = p_set_id for update;
  if not found or set_row.archived_at is not null then raise exception 'Active question set not found'; end if;
  if set_row.created_by <> actor_id and not (select private.has_role('admin'::public.app_role)) then raise exception 'Only this set author or an administrator may submit it'; end if;
  if set_row.is_legacy then raise exception 'Legacy groups are not complete exam papers'; end if;

  select count(*)::integer into draft_count
  from public.question_set_items si
  join public.questions q on q.id = si.question_id
  where si.set_id = p_set_id and q.test_section_code = p_section_code and q.status = 'draft';
  if draft_count = 0 then raise exception 'This section has no draft questions to submit'; end if;

  for item_row in
    select q.id
    from public.question_set_items si
    join public.questions q on q.id = si.question_id
    where si.set_id = p_set_id and q.test_section_code = p_section_code and q.status = 'draft'
    order by si.position
    for update of q
  loop
    perform public.submit_question_for_review(item_row.id);
    submitted_count := submitted_count + 1;
  end loop;

  update public.question_sets set updated_at = clock_timestamp() where id = p_set_id;
  insert into public.admin_audit_events (actor_user_id, action, entity_type, entity_id, after_state)
  values (actor_id, 'question_set.section_submitted_for_review', 'question_set', p_set_id,
    jsonb_build_object('section_code', p_section_code, 'question_count', submitted_count));
  return submitted_count;
end;
$$;

revoke all on function public.submit_question_set_section_for_review(uuid, text) from public, anon;
grant execute on function public.submit_question_set_section_for_review(uuid, text) to authenticated;

commit;
