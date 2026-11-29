begin;

create or replace function public.request_question_asset_delete(p_asset_id uuid)
returns text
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
  select ca.* into asset_row from public.content_assets ca where ca.id = p_asset_id for update;
  if not found or asset_row.status not in ('draft', 'retired')
    or (asset_row.uploaded_by is distinct from actor_id and not (select private.has_role('admin'::public.app_role))) then
    raise exception 'Only the uploader or an administrator may remove an unused draft asset';
  end if;
  if exists (
    select 1 from public.exam_form_section_audio section_audio
    where section_audio.asset_id = p_asset_id
  ) then
    raise exception 'This media is referenced by an exam form and cannot be deleted';
  end if;
  if exists (select 1 from public.question_assets qa where qa.asset_id = p_asset_id) then
    raise exception 'Unlink this asset from every draft question before deleting its file';
  end if;

  if asset_row.status = 'draft' then
    update public.content_assets set status = 'retired' where id = p_asset_id;
    insert into public.admin_audit_events (actor_user_id, action, entity_type, entity_id, before_state, after_state)
    values (actor_id, 'content_asset.archived_for_file_deletion', 'content_asset', p_asset_id,
      jsonb_build_object('status', asset_row.status), jsonb_build_object('status', 'retired', 'storage_path', asset_row.storage_path));
  end if;
  return asset_row.storage_path;
end;
$$;

revoke all on function public.request_question_asset_delete(uuid) from public, anon;
grant execute on function public.request_question_asset_delete(uuid) to authenticated;

commit;
