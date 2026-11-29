begin;

-- Permanent cleanup is limited to editable drafts. Reviewed, linked, attempted,
-- bookmarked, or published content must keep its history intact.
create or replace function private.delete_question_draft(p_question_id uuid, p_actor_id uuid)
returns text[]
language plpgsql
security definer
set search_path = ''
as $$
declare
  question_row public.questions%rowtype;
  storage_paths text[] := array[]::text[];
begin
  if p_actor_id is null or not (select private.has_any_role(array['content_editor'::public.app_role, 'admin'::public.app_role])) then
    raise exception 'Content editor role required';
  end if;
  select q.* into question_row from public.questions q where q.id = p_question_id for update;
  if not found or question_row.status <> 'draft' then raise exception 'Only an editable draft question can be permanently deleted'; end if;
  if question_row.authored_by <> p_actor_id and not (select private.has_role('admin'::public.app_role)) then
    raise exception 'Only the question author or an administrator may delete this question';
  end if;
  if exists (select 1 from public.exam_form_items where question_id = p_question_id)
    or exists (select 1 from public.attempt_answers where question_id = p_question_id)
    or exists (select 1 from public.user_question_stats where question_id = p_question_id)
    or exists (select 1 from public.content_group_items where question_id = p_question_id)
    or exists (select 1 from public.user_bookmarks where question_id = p_question_id)
    or exists (select 1 from public.practice_session_items where question_id = p_question_id)
    or exists (select 1 from public.user_question_reviews where question_id = p_question_id)
    or exists (select 1 from public.question_reviews where question_id = p_question_id) then
    raise exception 'This question has review, exam, attempt, practice, bookmark or history links and cannot be permanently deleted';
  end if;

  select coalesce(array_agg(distinct ca.storage_path), array[]::text[]) into storage_paths
  from public.question_assets qa
  join public.content_assets ca on ca.id = qa.asset_id
  where qa.question_id = p_question_id and ca.status = 'draft'
    and not exists (select 1 from public.question_assets other where other.asset_id = ca.id and other.question_id <> p_question_id)
    and not exists (select 1 from public.content_asset_reviews review where review.asset_id = ca.id)
    and not exists (select 1 from public.exam_form_section_audio section_audio where section_audio.asset_id = ca.id);

  delete from public.question_set_items where question_id = p_question_id;
  delete from public.question_assets where question_id = p_question_id;
  delete from public.question_tags where question_id = p_question_id;
  delete from public.question_answer_keys where question_id = p_question_id;
  delete from public.questions where id = p_question_id;
  delete from public.content_assets ca
  where ca.status = 'draft' and ca.storage_path = any(storage_paths)
    and not exists (select 1 from public.question_assets qa where qa.asset_id = ca.id)
    and not exists (select 1 from public.content_asset_reviews review where review.asset_id = ca.id)
    and not exists (select 1 from public.exam_form_section_audio section_audio where section_audio.asset_id = ca.id);

  insert into public.admin_audit_events (actor_user_id, action, entity_type, entity_id, before_state, after_state)
  values (p_actor_id, 'question.draft_permanently_deleted', 'question', p_question_id,
    jsonb_build_object('status', question_row.status, 'content_key', question_row.content_key, 'revision', question_row.revision),
    jsonb_build_object('deleted', true, 'removed_asset_count', cardinality(storage_paths)));
  return storage_paths;
end;
$$;
revoke all on function private.delete_question_draft(uuid, uuid) from public, anon, authenticated;

create or replace function public.delete_draft_question(p_question_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor_id uuid := (select auth.uid());
  paths text[];
begin
  paths := private.delete_question_draft(p_question_id, actor_id);
  return jsonb_build_object('deleted', true, 'storage_paths', to_jsonb(paths));
end;
$$;
revoke all on function public.delete_draft_question(uuid) from public, anon;
grant execute on function public.delete_draft_question(uuid) to authenticated;

create or replace function public.delete_draft_question_set(p_set_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor_id uuid := (select auth.uid());
  set_row public.question_sets%rowtype;
  question_row record;
  paths text[] := array[]::text[];
  question_count integer := 0;
begin
  if actor_id is null or not (select private.has_any_role(array['content_editor'::public.app_role, 'admin'::public.app_role])) then raise exception 'Content editor role required'; end if;
  select * into set_row from public.question_sets where id = p_set_id for update;
  if not found then raise exception 'Question set not found'; end if;
  if set_row.created_by <> actor_id and not (select private.has_role('admin'::public.app_role)) then raise exception 'Only the set author or an administrator may delete this set'; end if;
  if set_row.archived_at is not null or set_row.is_legacy then raise exception 'Archived or legacy sets cannot be permanently deleted'; end if;
  if not exists (select 1 from public.question_set_items where set_id = p_set_id) then raise exception 'This set has no draft questions to delete'; end if;
  if exists (select 1 from public.question_set_items si join public.questions q on q.id = si.question_id where si.set_id = p_set_id and q.status <> 'draft') then
    raise exception 'Only a set containing editable draft questions can be permanently deleted. Return reviewed questions first.';
  end if;

  for question_row in
    select si.question_id from public.question_set_items si where si.set_id = p_set_id order by si.position
  loop
    paths := paths || private.delete_question_draft(question_row.question_id, actor_id);
    question_count := question_count + 1;
  end loop;
  delete from public.question_sets where id = p_set_id;
  insert into public.admin_audit_events (actor_user_id, action, entity_type, entity_id, before_state, after_state)
  values (actor_id, 'question_set.draft_permanently_deleted', 'question_set', p_set_id,
    jsonb_build_object('title', set_row.title, 'level', set_row.level, 'question_count', question_count),
    jsonb_build_object('deleted', true, 'removed_asset_count', cardinality(paths)));
  return jsonb_build_object('deleted', true, 'question_count', question_count, 'storage_paths', to_jsonb(paths));
end;
$$;
revoke all on function public.delete_draft_question_set(uuid) from public, anon;
grant execute on function public.delete_draft_question_set(uuid) to authenticated;

create or replace function public.remove_question_draft_asset(p_question_id uuid, p_asset_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor_id uuid := (select auth.uid());
  question_row public.questions%rowtype;
  asset_row public.content_assets%rowtype;
  may_delete_file boolean := false;
begin
  if actor_id is null or not (select private.has_any_role(array['content_editor'::public.app_role, 'admin'::public.app_role])) then raise exception 'Content editor role required'; end if;
  select q.* into question_row from public.questions q where q.id = p_question_id for update;
  if not found or question_row.status <> 'draft' then raise exception 'Media can only be removed from an editable draft question'; end if;
  if question_row.authored_by <> actor_id and not (select private.has_role('admin'::public.app_role)) then raise exception 'Only the question author or an administrator may edit its media'; end if;
  select ca.* into asset_row from public.content_assets ca
  join public.question_assets qa on qa.asset_id = ca.id
  where qa.question_id = p_question_id and qa.asset_id = p_asset_id for update of ca;
  if not found then raise exception 'This media file is not attached to the question'; end if;

  may_delete_file := asset_row.status = 'draft'
    and not exists (select 1 from public.question_assets other where other.asset_id = p_asset_id and other.question_id <> p_question_id)
    and not exists (select 1 from public.content_asset_reviews review where review.asset_id = p_asset_id)
    and not exists (select 1 from public.exam_form_section_audio section_audio where section_audio.asset_id = p_asset_id);
  delete from public.question_assets where question_id = p_question_id and asset_id = p_asset_id;
  if may_delete_file and not exists (select 1 from public.question_assets qa where qa.asset_id = p_asset_id) then
    delete from public.content_assets where id = p_asset_id;
    insert into public.admin_audit_events (actor_user_id, action, entity_type, entity_id, after_state)
    values (actor_id, 'question.draft_media_removed', 'question', p_question_id, jsonb_build_object('asset_id', p_asset_id, 'deleted_file', true));
    return jsonb_build_object('unlinked', true, 'storage_path', asset_row.storage_path);
  end if;
  insert into public.admin_audit_events (actor_user_id, action, entity_type, entity_id, after_state)
  values (actor_id, 'question.draft_media_unlinked', 'question', p_question_id, jsonb_build_object('asset_id', p_asset_id, 'deleted_file', false));
  return jsonb_build_object('unlinked', true, 'storage_path', null);
end;
$$;
revoke all on function public.remove_question_draft_asset(uuid, uuid) from public, anon;
grant execute on function public.remove_question_draft_asset(uuid, uuid) to authenticated;

commit;
