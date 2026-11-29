begin;

-- Keep the original packet columns for compatibility, while allowing one source
-- packet to contain the complete set of originals (papers, audio, keys, scripts,
-- and meaningful images) without making those documents learner-facing.
alter table public.demo_source_packets
  add column if not exists section_code text;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'jlpt-demo-source-materials',
  'jlpt-demo-source-materials',
  false,
  104857600,
  array[
    'application/pdf', 'audio/mpeg', 'audio/mp4', 'audio/aac', 'audio/ogg', 'audio/wav', 'audio/webm',
    'image/jpeg', 'image/png', 'image/webp', 'text/plain', 'text/csv', 'application/json',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
  ]
)
on conflict (id) do update
set file_size_limit = excluded.file_size_limit,
    allowed_mime_types = excluded.allowed_mime_types;

create table public.demo_source_packet_files (
  id uuid primary key default gen_random_uuid(),
  source_packet_id uuid not null references public.demo_source_packets(id) on delete restrict,
  storage_path text not null unique,
  file_name text not null check (char_length(file_name) between 1 and 240),
  media_type text not null check (media_type in (
    'application/pdf', 'audio/mpeg', 'audio/mp4', 'audio/aac', 'audio/ogg', 'audio/wav', 'audio/webm',
    'image/jpeg', 'image/png', 'image/webp', 'text/plain', 'text/csv', 'application/json',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
  )),
  file_size_bytes bigint not null check (file_size_bytes between 1 and 104857600),
  document_role text not null check (document_role in ('paper', 'listening_paper', 'audio', 'image', 'answer_key', 'script', 'reference')),
  section_code text,
  uploaded_by uuid not null references auth.users(id),
  created_at timestamptz not null default now(),
  archived_at timestamptz,
  check (split_part(storage_path, '/', 1) = uploaded_by::text)
);

create index demo_source_packet_files_packet_idx
  on public.demo_source_packet_files(source_packet_id, created_at)
  where archived_at is null;

alter table public.demo_source_packet_files enable row level security;
revoke all on public.demo_source_packet_files from public, anon, authenticated;
grant select on public.demo_source_packet_files to authenticated;

create policy "Source packet files: staff can read"
  on public.demo_source_packet_files for select to authenticated
  using ((select private.has_any_role(array['content_editor'::public.app_role, 'reviewer'::public.app_role, 'admin'::public.app_role])));

drop policy if exists "JLPT staff read private demo source materials" on storage.objects;
create policy "JLPT staff read private demo source materials"
  on storage.objects for select to authenticated
  using (
    bucket_id = 'jlpt-demo-source-materials'
    and (select private.has_any_role(array['content_editor'::public.app_role, 'reviewer'::public.app_role, 'admin'::public.app_role]))
  );

-- Backfill old one-PDF/one-audio packet records without moving their private files.
insert into public.demo_source_packet_files (
  source_packet_id, storage_path, file_name, media_type, file_size_bytes, document_role, section_code, uploaded_by
)
select id, pdf_path, pdf_file_name, 'application/pdf', pdf_bytes, 'paper', section_code, uploaded_by
from public.demo_source_packets
on conflict (storage_path) do nothing;

insert into public.demo_source_packet_files (
  source_packet_id, storage_path, file_name, media_type, file_size_bytes, document_role, section_code, uploaded_by
)
select id, audio_path, audio_file_name, audio_media_type, audio_bytes, 'audio', section_code, uploaded_by
from public.demo_source_packets
where audio_path is not null
on conflict (storage_path) do nothing;

create or replace function public.create_demo_source_packet_with_files(
  p_title text,
  p_level public.jlpt_level,
  p_release_label text,
  p_source_kind text,
  p_section_code text,
  p_rights_status text,
  p_rights_notes text,
  p_files jsonb
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor_id uuid := (select auth.uid());
  packet_id uuid;
  primary_pdf jsonb;
  primary_audio jsonb;
  file_item jsonb;
  file_count integer;
  path_value text;
  mime_value text;
  name_value text;
  bytes_value bigint;
  role_value text;
begin
  if actor_id is null or not (select private.has_any_role(array['content_editor'::public.app_role, 'admin'::public.app_role])) then
    raise exception 'Content editor role required';
  end if;
  if p_files is null or jsonb_typeof(p_files) <> 'array' then raise exception 'Source file list must be an array'; end if;
  file_count := jsonb_array_length(p_files);
  if file_count < 1 or file_count > 40 then raise exception 'A source packet must contain between one and 40 files'; end if;

  for file_item in select value from jsonb_array_elements(p_files)
  loop
    path_value := nullif(trim(file_item ->> 'storage_path'), '');
    mime_value := nullif(trim(file_item ->> 'media_type'), '');
    name_value := nullif(trim(file_item ->> 'file_name'), '');
    bytes_value := nullif(file_item ->> 'file_size_bytes', '')::bigint;
    role_value := nullif(trim(file_item ->> 'document_role'), '');
    if path_value is null or split_part(path_value, '/', 1) <> actor_id::text or length(path_value) > 1024 then
      raise exception 'Source files must be uploaded to the current editor private workspace';
    end if;
    if mime_value not in (
      'application/pdf', 'audio/mpeg', 'audio/mp4', 'audio/aac', 'audio/ogg', 'audio/wav', 'audio/webm',
      'image/jpeg', 'image/png', 'image/webp', 'text/plain', 'text/csv', 'application/json',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    ) then raise exception 'Unsupported source document type'; end if;
    if role_value not in ('paper', 'listening_paper', 'audio', 'image', 'answer_key', 'script', 'reference') then
      raise exception 'Unsupported source document role';
    end if;
    if name_value is null or length(name_value) > 240 or bytes_value is null or bytes_value not between 1 and 104857600 then
      raise exception 'Source document name or size is invalid';
    end if;
    if not exists (select 1 from storage.objects o where o.bucket_id = 'jlpt-demo-source-materials' and o.name = path_value) then
      raise exception 'A source document is missing from private storage';
    end if;
    if mime_value = 'application/pdf' and primary_pdf is null then primary_pdf := file_item; end if;
    if mime_value like 'audio/%' and primary_audio is null then primary_audio := file_item; end if;
  end loop;
  if primary_pdf is null then raise exception 'At least one source PDF is required'; end if;
  if length(trim(coalesce(p_rights_notes, ''))) < 10 then raise exception 'Add source rights and intended-use notes'; end if;

  insert into public.demo_source_packets (
    title, level, release_label, source_kind, section_code,
    pdf_path, pdf_file_name, pdf_bytes,
    audio_path, audio_file_name, audio_media_type, audio_bytes,
    rights_status, rights_notes, uploaded_by
  ) values (
    trim(p_title), p_level, trim(p_release_label), p_source_kind, nullif(trim(coalesce(p_section_code, '')), ''),
    primary_pdf ->> 'storage_path', primary_pdf ->> 'file_name', (primary_pdf ->> 'file_size_bytes')::bigint,
    primary_audio ->> 'storage_path', primary_audio ->> 'file_name', primary_audio ->> 'media_type', (primary_audio ->> 'file_size_bytes')::bigint,
    p_rights_status, trim(p_rights_notes), actor_id
  ) returning id into packet_id;

  for file_item in select value from jsonb_array_elements(p_files)
  loop
    insert into public.demo_source_packet_files (
      source_packet_id, storage_path, file_name, media_type, file_size_bytes, document_role, section_code, uploaded_by
    ) values (
      packet_id, file_item ->> 'storage_path', file_item ->> 'file_name', file_item ->> 'media_type',
      (file_item ->> 'file_size_bytes')::bigint, file_item ->> 'document_role',
      nullif(trim(coalesce(file_item ->> 'section_code', p_section_code, '')), ''), actor_id
    );
  end loop;

  insert into public.admin_audit_events (actor_user_id, action, entity_type, entity_id, after_state)
  values (actor_id, 'demo_source_packet.created_with_files', 'demo_source_packet', packet_id,
    jsonb_build_object('level', p_level, 'section_code', p_section_code, 'file_count', file_count, 'rights_status', p_rights_status, 'private_source', true));
  return packet_id;
end;
$$;

revoke all on function public.create_demo_source_packet_with_files(text, public.jlpt_level, text, text, text, text, text, jsonb) from public, anon;
grant execute on function public.create_demo_source_packet_with_files(text, public.jlpt_level, text, text, text, text, text, jsonb) to authenticated;

commit;
