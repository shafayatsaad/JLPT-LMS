begin;

-- Removing a mistaken import from review returns pending rows to draft inside
-- the same audited operation, then retires the set. No question review is
-- silently approved and retained history remains queryable.
create or replace function public.archive_question_set(p_set_id uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor_id uuid := (select auth.uid());
  set_row public.question_sets%rowtype;
  item_row record;
  returned_count integer := 0;
begin
  if actor_id is null or not (select private.has_any_role(array['content_editor'::public.app_role, 'admin'::public.app_role])) then raise exception 'Content editor role required'; end if;
  select * into set_row from public.question_sets where id = p_set_id for update;
  if not found or (set_row.created_by <> actor_id and not (select private.has_role('admin'::public.app_role))) then raise exception 'Only this set author or an administrator may remove the set'; end if;
  if set_row.archived_at is not null then return true; end if;
  if exists (
    select 1 from public.question_set_items si join public.exam_form_items efi on efi.question_id = si.question_id
    join public.exam_forms ef on ef.id = efi.exam_form_id where si.set_id = p_set_id and (ef.status = 'published' or ef.is_frozen)
  ) then raise exception 'This set contains questions used in a published or frozen exam'; end if;

  update public.questions q set status = 'draft'
    from public.question_set_items si where si.set_id = p_set_id and si.question_id = q.id and q.status = 'needs_review';
  get diagnostics returned_count = row_count;
  if returned_count > 0 then
    insert into public.admin_audit_events (actor_user_id, action, entity_type, entity_id, after_state)
    values (actor_id, 'question_set.review_items_returned_for_removal', 'question_set', p_set_id,
      jsonb_build_object('question_count', returned_count, 'reason', 'set removal requested'));
  end if;
  for item_row in select q.id from public.question_set_items si join public.questions q on q.id = si.question_id where si.set_id = p_set_id and q.status in ('draft', 'rejected', 'approved', 'eligible_for_exam')
  loop perform public.retire_question(item_row.id); end loop;
  update public.question_sets set archived_at = clock_timestamp(), updated_at = clock_timestamp() where id = p_set_id;
  insert into public.admin_audit_events (actor_user_id, action, entity_type, entity_id, before_state, after_state)
  values (actor_id, 'question_set.archived', 'question_set', p_set_id, jsonb_build_object('archived_at', null), jsonb_build_object('archived_at', clock_timestamp(), 'returned_from_review', returned_count));
  return true;
end;
$$;

revoke all on function public.archive_question_set(uuid) from public, anon;
grant execute on function public.archive_question_set(uuid) to authenticated;

commit;
