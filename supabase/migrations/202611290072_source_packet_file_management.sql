begin;

create or replace function public.remove_demo_source_packet_file(p_file_id uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor_id uuid := (select auth.uid());
  file_row public.demo_source_packet_files%rowtype;
  packet_row public.demo_source_packets%rowtype;
  fallback_file public.demo_source_packet_files%rowtype;
begin
  if actor_id is null or not (select private.has_any_role(array['content_editor'::public.app_role, 'admin'::public.app_role])) then raise exception 'Content editor role required'; end if;
  select f.* into file_row from public.demo_source_packet_files f where f.id = p_file_id for update;
  if not found or file_row.archived_at is not null then raise exception 'Active source file not found'; end if;
  select p.* into packet_row from public.demo_source_packets p where p.id = file_row.source_packet_id for update;
  if not found or packet_row.archived_at is not null then raise exception 'Active source packet not found'; end if;
  if packet_row.uploaded_by <> actor_id and not (select private.has_role('admin'::public.app_role)) then raise exception 'Only the packet uploader or an administrator may edit its original files'; end if;

  if file_row.media_type = 'application/pdf'
    and (select count(*) from public.demo_source_packet_files f where f.source_packet_id = packet_row.id and f.archived_at is null and f.media_type = 'application/pdf') <= 1 then
    raise exception 'A source packet must keep at least one PDF. Archive the whole packet to remove it.';
  end if;
  if packet_row.pdf_path = file_row.storage_path then
    select f.* into fallback_file from public.demo_source_packet_files f
    where f.source_packet_id = packet_row.id and f.archived_at is null and f.id <> file_row.id and f.media_type = 'application/pdf'
    order by f.created_at, f.id limit 1;
    update public.demo_source_packets set pdf_path = fallback_file.storage_path, pdf_file_name = fallback_file.file_name, pdf_bytes = fallback_file.file_size_bytes where id = packet_row.id;
  end if;
  if packet_row.audio_path = file_row.storage_path then
    select f.* into fallback_file from public.demo_source_packet_files f
    where f.source_packet_id = packet_row.id and f.archived_at is null and f.id <> file_row.id and f.media_type like 'audio/%'
    order by f.created_at, f.id limit 1;
    update public.demo_source_packets set audio_path = fallback_file.storage_path, audio_file_name = fallback_file.file_name, audio_media_type = fallback_file.media_type, audio_bytes = fallback_file.file_size_bytes where id = packet_row.id;
  end if;
  update public.demo_source_packet_files set archived_at = clock_timestamp() where id = p_file_id;
  insert into public.admin_audit_events (actor_user_id, action, entity_type, entity_id, before_state, after_state)
  values (actor_id, 'demo_source_packet.file_removed', 'demo_source_packet', packet_row.id,
    jsonb_build_object('file_id', p_file_id, 'file_name', file_row.file_name, 'storage_path', file_row.storage_path),
    jsonb_build_object('file_removed', true));
  return file_row.storage_path;
end;
$$;
revoke all on function public.remove_demo_source_packet_file(uuid) from public, anon;
grant execute on function public.remove_demo_source_packet_file(uuid) to authenticated;

create or replace function public.replace_demo_source_packet_file(
  p_file_id uuid,
  p_storage_path text,
  p_file_name text,
  p_media_type text,
  p_file_size_bytes bigint,
  p_document_role text,
  p_section_code text default null
)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor_id uuid := (select auth.uid());
  file_row public.demo_source_packet_files%rowtype;
  packet_row public.demo_source_packets%rowtype;
  replacement public.demo_source_packet_files%rowtype;
  fallback_file public.demo_source_packet_files%rowtype;
begin
  if actor_id is null or not (select private.has_any_role(array['content_editor'::public.app_role, 'admin'::public.app_role])) then raise exception 'Content editor role required'; end if;
  select f.* into file_row from public.demo_source_packet_files f where f.id = p_file_id for update;
  if not found or file_row.archived_at is not null then raise exception 'Active source file not found'; end if;
  select p.* into packet_row from public.demo_source_packets p where p.id = file_row.source_packet_id for update;
  if not found or packet_row.archived_at is not null then raise exception 'Active source packet not found'; end if;
  if packet_row.uploaded_by <> actor_id and not (select private.has_role('admin'::public.app_role)) then raise exception 'Only the packet uploader or an administrator may replace its original files'; end if;
  if p_storage_path is null or split_part(p_storage_path, '/', 1) <> actor_id::text or length(p_storage_path) > 1024 then raise exception 'Upload the replacement into your private staff workspace'; end if;
  if p_file_name is null or length(trim(p_file_name)) not between 1 and 240 or p_file_size_bytes is null or p_file_size_bytes not between 1 and 104857600 then raise exception 'Replacement file name or size is invalid'; end if;
  if p_media_type not in (
    'application/pdf', 'audio/mpeg', 'audio/mp4', 'audio/aac', 'audio/ogg', 'audio/wav', 'audio/webm',
    'image/jpeg', 'image/png', 'image/webp', 'text/plain', 'text/csv', 'application/json',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
  ) then raise exception 'Unsupported source document type'; end if;
  if p_document_role not in ('paper', 'listening_paper', 'audio', 'image', 'answer_key', 'script', 'reference') then raise exception 'Unsupported source document role'; end if;
  if not exists (select 1 from storage.objects o where o.bucket_id = 'jlpt-demo-source-materials' and o.name = p_storage_path) then raise exception 'Replacement file is missing from private storage'; end if;
  if exists (select 1 from public.demo_source_packet_files f where f.storage_path = p_storage_path) then raise exception 'This replacement file is already attached to a source packet'; end if;
  if file_row.media_type = 'application/pdf' and p_media_type <> 'application/pdf'
    and (select count(*) from public.demo_source_packet_files f where f.source_packet_id = packet_row.id and f.archived_at is null and f.media_type = 'application/pdf' and f.id <> file_row.id) = 0 then
    raise exception 'Keep at least one PDF in the source packet';
  end if;

  update public.demo_source_packet_files set
    storage_path = p_storage_path, file_name = trim(p_file_name), media_type = p_media_type,
    file_size_bytes = p_file_size_bytes, document_role = p_document_role,
    section_code = nullif(trim(coalesce(p_section_code, '')), ''), uploaded_by = actor_id, created_at = clock_timestamp()
  where id = p_file_id;
  select f.* into replacement from public.demo_source_packet_files f where f.id = p_file_id;
  if packet_row.pdf_path = file_row.storage_path then
    if replacement.media_type = 'application/pdf' then
      update public.demo_source_packets set pdf_path = replacement.storage_path, pdf_file_name = replacement.file_name, pdf_bytes = replacement.file_size_bytes where id = packet_row.id;
    else
      select f.* into fallback_file from public.demo_source_packet_files f where f.source_packet_id = packet_row.id and f.archived_at is null and f.id <> p_file_id and f.media_type = 'application/pdf' order by f.created_at limit 1;
      update public.demo_source_packets set pdf_path = fallback_file.storage_path, pdf_file_name = fallback_file.file_name, pdf_bytes = fallback_file.file_size_bytes where id = packet_row.id;
    end if;
  end if;
  if packet_row.audio_path = file_row.storage_path then
    if replacement.media_type like 'audio/%' and replacement.id = p_file_id then
      update public.demo_source_packets set audio_path = replacement.storage_path, audio_file_name = replacement.file_name, audio_media_type = replacement.media_type, audio_bytes = replacement.file_size_bytes where id = packet_row.id;
    else
      select f.* into fallback_file from public.demo_source_packet_files f where f.source_packet_id = packet_row.id and f.archived_at is null and f.id <> p_file_id and f.media_type like 'audio/%' order by f.created_at limit 1;
      update public.demo_source_packets set audio_path = fallback_file.storage_path, audio_file_name = fallback_file.file_name, audio_media_type = fallback_file.media_type, audio_bytes = fallback_file.file_size_bytes where id = packet_row.id;
    end if;
  end if;
  insert into public.admin_audit_events (actor_user_id, action, entity_type, entity_id, before_state, after_state)
  values (actor_id, 'demo_source_packet.file_replaced', 'demo_source_packet', packet_row.id,
    jsonb_build_object('file_id', p_file_id, 'file_name', file_row.file_name, 'storage_path', file_row.storage_path),
    jsonb_build_object('file_name', p_file_name, 'storage_path', p_storage_path, 'document_role', p_document_role));
  return file_row.storage_path;
end;
$$;
revoke all on function public.replace_demo_source_packet_file(uuid, text, text, text, bigint, text, text) from public, anon;
grant execute on function public.replace_demo_source_packet_file(uuid, text, text, text, bigint, text, text) to authenticated;

commit;
