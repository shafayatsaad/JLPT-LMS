begin;

-- Allow uploaders and admins to replace or rename unapproved question assets
-- (draft or needs_review) right up until final approval/publishing.
drop policy if exists "JLPT editors update own draft question assets" on storage.objects;
create policy "JLPT editors update own draft question assets"
  on storage.objects for update to authenticated
  using (
    bucket_id = 'jlpt-question-assets'
    and exists (
      select 1 from public.content_assets ca
      where ca.storage_path = name
        and ca.status in ('draft', 'needs_review')
        and (ca.uploaded_by = (select auth.uid()) or (select private.has_role('admin'::public.app_role)))
    )
  )
  with check (
    bucket_id = 'jlpt-question-assets'
    and exists (
      select 1 from public.content_assets ca
      where ca.storage_path = name
        and ca.status in ('draft', 'needs_review')
        and (ca.uploaded_by = (select auth.uid()) or (select private.has_role('admin'::public.app_role)))
    )
  );

create or replace function public.update_question_asset_file_details(
  p_asset_id uuid,
  p_file_name text,
  p_file_size_bytes bigint
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor_id uuid := (select auth.uid());
  asset_row public.content_assets%rowtype;
begin
  if actor_id is null or not (select private.has_any_role(array['content_editor'::public.app_role, 'admin'::public.app_role])) then
    raise exception 'Content editor role required';
  end if;
  if length(trim(coalesce(p_file_name, ''))) not between 1 and 240 then
    raise exception 'File name must be between 1 and 240 characters';
  end if;
  if p_file_size_bytes is not null and p_file_size_bytes not between 1 and 52428800 then
    raise exception 'File size must be between 1 byte and 50 MB';
  end if;

  select ca.* into asset_row
  from public.content_assets ca
  where ca.id = p_asset_id
  for update;
  if not found or asset_row.status not in ('draft', 'needs_review')
    or (asset_row.uploaded_by is distinct from actor_id and not (select private.has_role('admin'::public.app_role))) then
    raise exception 'Only the uploader or an administrator may update an unapproved asset';
  end if;
  if exists (
    select 1
    from public.question_assets qa
    join public.exam_form_items efi on efi.question_id = qa.question_id
    where qa.asset_id = p_asset_id
  ) then
    raise exception 'Media referenced by an exam form cannot be replaced in place';
  end if;

  update public.content_assets
  set file_name = trim(p_file_name), file_size_bytes = p_file_size_bytes, processing_status = 'stored'
  where id = p_asset_id;
  insert into public.admin_audit_events (actor_user_id, action, entity_type, entity_id, before_state, after_state)
  values (actor_id, 'content_asset.metadata_updated', 'content_asset', p_asset_id,
    jsonb_build_object('file_name', asset_row.file_name, 'file_size_bytes', asset_row.file_size_bytes),
    jsonb_build_object('file_name', trim(p_file_name), 'file_size_bytes', p_file_size_bytes));
  return true;
end;
$$;

-- Submitting a whole question set now submits its linked draft assets too.
create or replace function public.submit_question_set_for_review(p_set_id uuid)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor_id uuid := (select auth.uid());
  actor_is_admin boolean;
  set_row public.question_sets%rowtype;
  item_row record;
  asset_row record;
  submitted_count integer := 0;
  submitted_asset_count integer := 0;
begin
  if actor_id is null or not (select private.has_any_role(array['content_editor'::public.app_role, 'admin'::public.app_role])) then raise exception 'Content editor role required'; end if;
  actor_is_admin := (select private.has_role('admin'::public.app_role));
  select * into set_row from public.question_sets where id = p_set_id for update;
  if not found or set_row.archived_at is not null then raise exception 'Active question set not found'; end if;
  if set_row.created_by <> actor_id and not actor_is_admin then raise exception 'Only the set author or an administrator may submit it'; end if;
  if set_row.is_legacy then raise exception 'Legacy groups are not complete exam papers. Submit individual revisions from their detail pages.'; end if;
  if not exists (select 1 from public.question_set_items where set_id = p_set_id) then raise exception 'An empty set cannot be submitted'; end if;
  if exists (select 1 from public.question_set_items si join public.questions q on q.id = si.question_id where si.set_id = p_set_id and (q.status <> 'draft' or (q.authored_by <> actor_id and not actor_is_admin))) then
    raise exception 'Every question must be an editable draft; administrators may submit drafts for the whole set';
  end if;

  for item_row in select si.question_id from public.question_set_items si where si.set_id = p_set_id order by si.position
  loop
    perform public.submit_question_for_review(item_row.question_id);
    submitted_count := submitted_count + 1;
  end loop;

  for asset_row in
    select distinct ca.id
    from public.question_set_items si
    join public.question_assets qa on qa.question_id = si.question_id
    join public.content_assets ca on ca.id = qa.asset_id
    where si.set_id = p_set_id
      and ca.status = 'draft'
      and (ca.uploaded_by = actor_id or actor_is_admin)
    union
    select ca.id
    from public.content_assets ca
    where ca.storage_path like '%/exam-audio/' || p_set_id::text || '/%'
      and ca.status = 'draft'
      and (ca.uploaded_by = actor_id or actor_is_admin)
    order by 1
  loop
    perform public.submit_content_asset_for_review(asset_row.id);
    submitted_asset_count := submitted_asset_count + 1;
  end loop;

  update public.question_sets set updated_at = clock_timestamp() where id = p_set_id;
  insert into public.admin_audit_events (actor_user_id, action, entity_type, entity_id, after_state)
  values (actor_id, 'question_set.submitted_for_review', 'question_set', p_set_id,
    jsonb_build_object(
      'question_count', submitted_count,
      'asset_count', submitted_asset_count,
      'admin_override', actor_is_admin and set_row.created_by <> actor_id
    ));
  return submitted_count;
end;
$$;

create or replace function public.submit_question_set_assets_for_review(p_set_id uuid)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor_id uuid := (select auth.uid());
  actor_is_admin boolean := (select private.has_role('admin'::public.app_role));
  set_row public.question_sets%rowtype;
  asset_row record;
  submitted_count integer := 0;
begin
  if actor_id is null or not (select private.has_any_role(array['content_editor'::public.app_role, 'admin'::public.app_role])) then
    raise exception 'Content editor role required';
  end if;
  select * into set_row from public.question_sets where id = p_set_id for update;
  if not found or set_row.archived_at is not null then
    raise exception 'Active question set not found';
  end if;
  if set_row.created_by <> actor_id and not actor_is_admin then
    raise exception 'Only the set author or an administrator may submit files in this set';
  end if;

  for asset_row in
    select distinct ca.id
    from public.question_set_items si
    join public.question_assets qa on qa.question_id = si.question_id
    join public.content_assets ca on ca.id = qa.asset_id
    where si.set_id = p_set_id
      and ca.status = 'draft'
      and (ca.uploaded_by = actor_id or actor_is_admin)
    order by ca.id
  loop
    perform public.submit_content_asset_for_review(asset_row.id);
    submitted_count := submitted_count + 1;
  end loop;

  if submitted_count = 0 then
    raise exception 'This set has no draft question files to submit';
  end if;

  update public.question_sets set updated_at = clock_timestamp() where id = p_set_id;
  insert into public.admin_audit_events (actor_user_id, action, entity_type, entity_id, after_state)
  values (actor_id, 'question_set.assets_submitted_for_review', 'question_set', p_set_id,
    jsonb_build_object('asset_count', submitted_count));
  return submitted_count;
end;
$$;

-- One batch review/approval call for all question files attached to a set.
-- Administrators may approve draft + needs_review files together in one step;
-- non-admin reviewers approve pending needs_review files uploaded by others.
create or replace function public.review_question_set_assets(
  p_set_id uuid,
  p_decision text default 'approved',
  p_notes text default null
)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor_id uuid := (select auth.uid());
  actor_is_admin boolean := (select private.has_role('admin'::public.app_role));
  set_row public.question_sets%rowtype;
  asset_row record;
  reviewed_count integer := 0;
begin
  if actor_id is null or not (select private.has_any_role(array['reviewer'::public.app_role, 'admin'::public.app_role])) then
    raise exception 'Content reviewer role required';
  end if;
  if p_decision not in ('approved', 'rejected', 'needs_changes') then
    raise exception 'Unsupported asset review decision';
  end if;
  if length(coalesce(p_notes, '')) > 2000 then
    raise exception 'Review notes are limited to 2000 characters';
  end if;
  if p_decision in ('rejected', 'needs_changes') and length(trim(coalesce(p_notes, ''))) < 5 then
    raise exception 'Explain why the files are being returned or rejected';
  end if;

  select * into set_row from public.question_sets where id = p_set_id for update;
  if not found or set_row.archived_at is not null then
    raise exception 'Active question set not found';
  end if;

  for asset_row in
    select distinct ca.id, ca.status, ca.uploaded_by
    from public.question_set_items si
    join public.question_assets qa on qa.question_id = si.question_id
    join public.content_assets ca on ca.id = qa.asset_id
    where si.set_id = p_set_id
      and (
        ca.status = 'needs_review'
        or (actor_is_admin and p_decision = 'approved' and ca.status = 'draft')
      )
      and (actor_is_admin or ca.uploaded_by is distinct from actor_id)
    order by ca.id
  loop
    if asset_row.status = 'draft' then
      perform public.submit_content_asset_for_review(asset_row.id);
    end if;
    perform public.review_content_asset(asset_row.id, p_decision, p_notes);
    reviewed_count := reviewed_count + 1;
  end loop;

  if reviewed_count = 0 then
    raise exception 'No pending question files are available to review in this set';
  end if;

  update public.question_sets set updated_at = clock_timestamp() where id = p_set_id;
  insert into public.admin_audit_events (actor_user_id, action, entity_type, entity_id, after_state)
  values (actor_id, 'question_set.assets_reviewed.' || p_decision, 'question_set', p_set_id,
    jsonb_build_object('asset_count', reviewed_count, 'notes', nullif(trim(p_notes), '')));
  return reviewed_count;
end;
$$;

create or replace function public.review_pending_content_assets(
  p_asset_ids uuid[],
  p_decision text default 'approved',
  p_notes text default null
)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor_id uuid := (select auth.uid());
  actor_is_admin boolean := (select private.has_role('admin'::public.app_role));
  asset_row record;
  reviewed_count integer := 0;
begin
  if actor_id is null or not (select private.has_any_role(array['reviewer'::public.app_role, 'admin'::public.app_role])) then
    raise exception 'Content reviewer role required';
  end if;
  if p_decision not in ('approved', 'rejected', 'needs_changes') then
    raise exception 'Unsupported asset review decision';
  end if;
  if p_asset_ids is null or cardinality(p_asset_ids) = 0 then
    raise exception 'Select at least one asset to review';
  end if;
  if length(coalesce(p_notes, '')) > 2000 then
    raise exception 'Review notes are limited to 2000 characters';
  end if;
  if p_decision in ('rejected', 'needs_changes') and length(trim(coalesce(p_notes, ''))) < 5 then
    raise exception 'Explain why the assets are being returned or rejected';
  end if;

  for asset_row in
    select ca.id, ca.status, ca.uploaded_by
    from public.content_assets ca
    where ca.id = any(p_asset_ids)
      and (
        ca.status = 'needs_review'
        or (actor_is_admin and p_decision = 'approved' and ca.status = 'draft')
      )
      and (actor_is_admin or ca.uploaded_by is distinct from actor_id)
    order by ca.id
  loop
    if asset_row.status = 'draft' then
      perform public.submit_content_asset_for_review(asset_row.id);
    end if;
    perform public.review_content_asset(asset_row.id, p_decision, p_notes);
    reviewed_count := reviewed_count + 1;
  end loop;

  if reviewed_count = 0 then
    raise exception 'No eligible assets were available to review';
  end if;

  return reviewed_count;
end;
$$;

revoke all on function public.submit_question_set_assets_for_review(uuid) from public, anon;
revoke all on function public.review_question_set_assets(uuid, text, text) from public, anon;
revoke all on function public.review_pending_content_assets(uuid[], text, text) from public, anon;
grant execute on function public.submit_question_set_assets_for_review(uuid) to authenticated;
grant execute on function public.review_question_set_assets(uuid, text, text) to authenticated;
grant execute on function public.review_pending_content_assets(uuid[], text, text) to authenticated;

commit;
