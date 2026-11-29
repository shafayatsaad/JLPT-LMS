begin;

-- Full-section recordings are not question attachments. Let the same
-- independent media-review workflow accept only the dedicated private path.
create or replace function public.submit_content_asset_for_review(p_asset_id uuid)
returns public.content_status
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor_id uuid := (select auth.uid());
  asset_row public.content_assets%rowtype;
  has_question_link boolean;
  is_section_recording boolean;
begin
  if actor_id is null or not (select private.has_any_role(array['content_editor'::public.app_role, 'admin'::public.app_role])) then
    raise exception 'Content editor role required';
  end if;
  select ca.* into asset_row
  from public.content_assets ca
  where ca.id = p_asset_id and ca.uploaded_by = actor_id
  for update;
  if not found or asset_row.status <> 'draft' then raise exception 'Only your own draft asset can be submitted'; end if;

  select exists (select 1 from public.question_assets qa where qa.asset_id = p_asset_id) into has_question_link;
  is_section_recording := asset_row.storage_path like actor_id::text || '/exam-audio/%'
    and asset_row.media_type like 'audio/%' and asset_row.processing_status = 'stored';
  if not has_question_link and not is_section_recording then
    raise exception 'Attach question media to a draft question, or upload a full recording in the exam form listening setup';
  end if;
  if not exists (
    select 1 from storage.objects o
    where o.bucket_id = 'jlpt-question-assets' and o.name = asset_row.storage_path
  ) then raise exception 'The private asset file is missing from storage'; end if;

  update public.content_assets set status = 'needs_review' where id = p_asset_id;
  insert into public.admin_audit_events (actor_user_id, action, entity_type, entity_id, before_state, after_state)
  values (
    actor_id,
    case when is_section_recording then 'exam_section_audio.submitted_for_review' else 'content_asset.submitted_for_review' end,
    'content_asset', p_asset_id,
    jsonb_build_object('status', asset_row.status),
    jsonb_build_object('status', 'needs_review', 'asset_kind', case when is_section_recording then 'full_section_audio' else 'question_media' end)
  );
  return 'needs_review'::public.content_status;
end;
$$;
revoke all on function public.submit_content_asset_for_review(uuid) from public, anon;
grant execute on function public.submit_content_asset_for_review(uuid) to authenticated;

-- Include private full-section audio in the existing media review queue while
-- keeping question-linked image/audio review rows and context unchanged.
drop function public.get_content_asset_review_queue();
create function public.get_content_asset_review_queue()
returns table (
  id uuid,
  storage_path text,
  media_type text,
  status public.content_status,
  duration_seconds numeric,
  uploaded_by uuid,
  created_at timestamptz,
  question_id uuid,
  purpose text,
  question_prompt jsonb,
  file_name text,
  file_size_bytes bigint
)
language plpgsql
security definer
set search_path = ''
as $$
begin
  if (select auth.uid()) is null
    or not (select private.has_any_role(array['reviewer'::public.app_role, 'admin'::public.app_role]))
  then raise exception 'Content reviewer role required'; end if;

  return query
  select ca.id, ca.storage_path, ca.media_type, ca.status, ca.duration_seconds,
    ca.uploaded_by, ca.created_at, qa.question_id,
    coalesce(qa.purpose, 'full_section_audio')::text, q.prompt, ca.file_name, ca.file_size_bytes
  from public.content_assets ca
  left join public.question_assets qa on qa.asset_id = ca.id
  left join public.questions q on q.id = qa.question_id
  where ca.status = 'needs_review'
    and (
      qa.asset_id is not null
      or (ca.storage_path like '%/exam-audio/%' and ca.media_type like 'audio/%')
    )
  order by ca.created_at asc
  limit 100;
end;
$$;
revoke all on function public.get_content_asset_review_queue() from public, anon;
grant execute on function public.get_content_asset_review_queue() to authenticated;

commit;
