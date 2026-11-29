begin;

-- One complete private recording per listening section. A separate row allows
-- distinct recordings for source exams which define more than one section.
alter table public.content_assets
  drop constraint if exists content_assets_file_size_bytes_check,
  add constraint content_assets_file_size_bytes_check
    check (file_size_bytes is null or file_size_bytes between 1 and 104857600);
update storage.buckets set file_size_limit = 104857600 where id = 'jlpt-question-assets';

create table if not exists public.exam_form_section_audio (
  exam_form_id uuid not null references public.exam_forms(id) on delete restrict,
  section_code text not null,
  asset_id uuid not null references public.content_assets(id) on delete restrict,
  cue_map jsonb not null default '[]'::jsonb check (jsonb_typeof(cue_map) = 'array'),
  recovery_policy text not null default 'no_replay'
    check (recovery_policy in ('no_replay', 'one_recovery')),
  updated_by uuid not null references auth.users(id),
  updated_at timestamptz not null default now(),
  primary key (exam_form_id, section_code)
);

alter table public.exam_form_section_audio enable row level security;
revoke all on public.exam_form_section_audio from public, anon, authenticated;
grant select on public.exam_form_section_audio to authenticated;
create policy "exam form section audio: staff read"
  on public.exam_form_section_audio for select to authenticated
  using ((select private.has_any_role(array['content_editor'::public.app_role, 'reviewer'::public.app_role, 'admin'::public.app_role])));

create table if not exists public.attempt_section_audio_playbacks (
  attempt_id uuid not null references public.exam_attempts(id) on delete cascade,
  section_code text not null,
  storage_path text not null,
  status text not null default 'not_started'
    check (status in ('not_started', 'started', 'interrupted', 'failed', 'completed')),
  recovery_count smallint not null default 0 check (recovery_count between 0 and 1),
  started_at timestamptz,
  last_started_at timestamptz,
  completed_at timestamptz,
  last_position_ms integer not null default 0 check (last_position_ms >= 0),
  primary key (attempt_id, section_code)
);
alter table public.attempt_section_audio_playbacks enable row level security;
revoke all on public.attempt_section_audio_playbacks from public, anon, authenticated;

create table if not exists public.attempt_section_audio_events (
  id bigint generated always as identity primary key,
  attempt_id uuid not null references public.exam_attempts(id) on delete cascade,
  section_code text not null,
  event_type text not null check (event_type in (
    'started', 'recovery_started', 'completed', 'interrupted', 'failed',
    'buffering', 'progress', 'page_unload', 'visibility_lost', 'visibility_restored', 'section_timed_out'
  )),
  position_ms integer not null default 0 check (position_ms >= 0),
  created_at timestamptz not null default now()
);
create index if not exists attempt_section_audio_events_attempt_idx
  on public.attempt_section_audio_events (attempt_id, section_code, created_at);
alter table public.attempt_section_audio_events enable row level security;
revoke all on public.attempt_section_audio_events from public, anon, authenticated;

create or replace function public.register_exam_section_audio_asset(
  p_storage_path text,
  p_media_type text,
  p_file_name text,
  p_file_size_bytes bigint,
  p_duration_seconds numeric default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor_id uuid := (select auth.uid());
  asset_id uuid;
begin
  if actor_id is null or not (select private.has_any_role(array['content_editor'::public.app_role, 'admin'::public.app_role])) then
    raise exception 'Content editor role required';
  end if;
  if p_storage_path is null or length(p_storage_path) > 1024
    or split_part(p_storage_path, '/', 1) <> actor_id::text then
    raise exception 'Listening audio must be uploaded under your private workspace';
  end if;
  if p_media_type not in ('audio/mpeg', 'audio/mp4', 'audio/aac', 'audio/ogg', 'audio/wav', 'audio/webm') then
    raise exception 'Use MP3, MP4, AAC, OGG, WAV or WebM audio';
  end if;
  if length(trim(coalesce(p_file_name, ''))) not between 1 and 240 then
    raise exception 'File name must be between 1 and 240 characters';
  end if;
  if p_file_size_bytes is null or p_file_size_bytes not between 1 and 104857600 then
    raise exception 'Full section audio must be between 1 byte and 100 MB';
  end if;
  if p_duration_seconds is not null and (p_duration_seconds <= 0 or p_duration_seconds > 14400) then
    raise exception 'Audio duration is outside the supported range';
  end if;
  if not exists (
    select 1 from storage.objects o
    where o.bucket_id = 'jlpt-question-assets' and o.name = p_storage_path
  ) then raise exception 'Upload the original file to private storage first'; end if;

  insert into public.content_assets (
    storage_path, media_type, duration_seconds, status, uploaded_by,
    file_name, file_size_bytes, processing_status
  ) values (
    p_storage_path, p_media_type, p_duration_seconds, 'draft', actor_id,
    trim(p_file_name), p_file_size_bytes, 'stored'
  ) returning id into asset_id;

  insert into public.admin_audit_events (actor_user_id, action, entity_type, entity_id, after_state)
  values (actor_id, 'exam_section_audio.uploaded', 'content_asset', asset_id,
    jsonb_build_object('file_name', trim(p_file_name), 'file_size_bytes', p_file_size_bytes,
      'media_type', p_media_type, 'private_original_preserved', true));
  return asset_id;
end;
$$;
revoke all on function public.register_exam_section_audio_asset(text, text, text, bigint, numeric) from public, anon;
grant execute on function public.register_exam_section_audio_asset(text, text, text, bigint, numeric) to authenticated;

create or replace function public.set_exam_form_section_audio(
  p_exam_form_id uuid,
  p_section_code text,
  p_asset_id uuid,
  p_cue_map jsonb default '[]'::jsonb,
  p_recovery_policy text default 'no_replay'
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor_id uuid := (select auth.uid());
  form_row public.exam_forms%rowtype;
  asset_row public.content_assets%rowtype;
  cue jsonb;
  cue_start integer;
  cue_end integer;
  cue_item_id uuid;
  cue_target text;
begin
  if actor_id is null or not (select private.has_any_role(array['content_editor'::public.app_role, 'admin'::public.app_role])) then
    raise exception 'Content editor role required';
  end if;
  if length(trim(coalesce(p_section_code, ''))) not between 1 and 80 then
    raise exception 'Choose a valid exam section';
  end if;
  select f.* into form_row from public.exam_forms f where f.id = p_exam_form_id for update;
  if not found or form_row.is_frozen or form_row.status <> 'draft' then
    raise exception 'Section audio can only be changed on an unfrozen draft form';
  end if;
  if p_section_code not like 'listening%' then raise exception 'Full-section recordings can only be assigned to a listening section'; end if;
  if not exists (
    select 1 from public.blueprint_slots bs
    where bs.blueprint_id = form_row.blueprint_id and bs.test_section_code = p_section_code
  ) then raise exception 'This section is not part of the form blueprint'; end if;

  if p_asset_id is null then
    delete from public.exam_form_section_audio
    where exam_form_id = p_exam_form_id and section_code = p_section_code;
    insert into public.admin_audit_events (actor_user_id, action, entity_type, entity_id, after_state)
    values (actor_id, 'exam_section_audio.removed', 'exam_form', p_exam_form_id,
      jsonb_build_object('section_code', p_section_code));
    return true;
  end if;

  if jsonb_typeof(coalesce(p_cue_map, '[]'::jsonb)) <> 'array'
    or jsonb_array_length(coalesce(p_cue_map, '[]'::jsonb)) > 100 then
    raise exception 'Use a cue list with at most 100 timestamp rows';
  end if;
  if p_recovery_policy not in ('no_replay', 'one_recovery') then
    raise exception 'Choose a valid playback recovery policy';
  end if;

  select ca.* into asset_row from public.content_assets ca
  where ca.id = p_asset_id and ca.status in ('approved', 'eligible_for_exam')
    and ca.media_type like 'audio/%'
    and ca.processing_status = 'stored';
  if not found then raise exception 'Choose an approved, available full audio recording'; end if;
  if asset_row.duration_seconds is null or asset_row.duration_seconds <= 0 then
    raise exception 'The full recording needs a verified duration before assignment';
  end if;
  if not exists (
    select 1 from storage.objects o
    where o.bucket_id = 'jlpt-question-assets' and o.name = asset_row.storage_path
  ) then raise exception 'The approved audio file is missing from private storage'; end if;

  for cue in select value from jsonb_array_elements(coalesce(p_cue_map, '[]'::jsonb)) loop
    if jsonb_typeof(cue) <> 'object' then raise exception 'Every cue must be an object'; end if;
    begin
      cue_start := (cue ->> 'start_ms')::integer;
      cue_end := (cue ->> 'end_ms')::integer;
    exception when others then
      raise exception 'Every cue needs numeric start_ms and end_ms timestamps';
    end;
    cue_target := coalesce(cue ->> 'target_type', 'instruction');
    if cue_start < 0 or cue_end <= cue_start
      or (asset_row.duration_seconds is not null and cue_end > asset_row.duration_seconds * 1000) then
      raise exception 'Cue timestamps must be positive, increasing, and inside the recording';
    end if;
    if cue_target not in ('instruction', 'group', 'question', 'image') then
      raise exception 'Cue type must be instruction, group, question or image';
    end if;
    if cue_target = 'instruction' then
      if nullif(trim(coalesce(cue ->> 'label', '')), '') is null
        or length(cue ->> 'label') > 160 then raise exception 'Instruction cues need a short label'; end if;
    else
      begin
        cue_item_id := (cue ->> 'form_item_id')::uuid;
      exception when others then
        raise exception 'Question, group and image cues must select a question in this form';
      end;
      if not exists (
        select 1 from public.exam_form_items fi
        join public.questions q on q.id = fi.question_id
        where fi.id = cue_item_id and fi.exam_form_id = p_exam_form_id
          and q.test_section_code = p_section_code
          and (cue_target <> 'group' or q.stimulus_group_id is not null)
          and (cue_target <> 'image' or exists (
            select 1 from public.question_assets qa
            join public.content_assets image_asset on image_asset.id = qa.asset_id
            where qa.question_id = q.id and image_asset.media_type like 'image/%'
              and image_asset.status in ('approved', 'eligible_for_exam')
          ))
      ) then raise exception 'Cue target must match a question, group or image in this section'; end if;
    end if;
  end loop;

  insert into public.exam_form_section_audio (
    exam_form_id, section_code, asset_id, cue_map, recovery_policy, updated_by, updated_at
  ) values (
    p_exam_form_id, p_section_code, p_asset_id, coalesce(p_cue_map, '[]'::jsonb), p_recovery_policy, actor_id, clock_timestamp()
  ) on conflict (exam_form_id, section_code) do update set
    asset_id = excluded.asset_id, cue_map = excluded.cue_map,
    recovery_policy = excluded.recovery_policy, updated_by = excluded.updated_by,
    updated_at = excluded.updated_at;

  insert into public.admin_audit_events (actor_user_id, action, entity_type, entity_id, after_state)
  values (actor_id, 'exam_section_audio.assigned', 'exam_form', p_exam_form_id,
    jsonb_build_object('section_code', p_section_code, 'asset_id', p_asset_id,
      'cue_count', jsonb_array_length(coalesce(p_cue_map, '[]'::jsonb)),
      'recovery_policy', p_recovery_policy, 'original_storage_path', asset_row.storage_path));
  return true;
end;
$$;
revoke all on function public.set_exam_form_section_audio(uuid, text, uuid, jsonb, text) from public, anon;
grant execute on function public.set_exam_form_section_audio(uuid, text, uuid, jsonb, text) to authenticated;

-- Validation and publication require a complete approved source recording for
-- every listening section in the blueprint. Ordinary question assets are not a
-- substitute for the full-section recording.
create or replace function private.require_listening_section_audio()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.status::text in ('validated', 'published') and old.status::text is distinct from new.status::text
    and exists (
      select 1 from public.exam_form_section_audio fa
      join public.content_assets ca on ca.id = fa.asset_id
      join public.blueprint_slots bs on bs.blueprint_id = new.blueprint_id and bs.test_section_code = fa.section_code
      where fa.exam_form_id = new.id and fa.section_code like 'listening%'
        and ca.duration_seconds > bs.section_duration_seconds
    ) then
    raise exception 'The complete listening recording must fit inside its configured section time';
  end if;
  if new.status::text in ('validated', 'published') and old.status::text is distinct from new.status::text
    and exists (
      select 1 from public.blueprint_slots bs
      where bs.blueprint_id = new.blueprint_id and bs.test_section_code like 'listening%'
    ) and exists (
      select 1
      from (select distinct bs.test_section_code as section_code
        from public.blueprint_slots bs
        where bs.blueprint_id = new.blueprint_id and bs.test_section_code like 'listening%') listening_sections
      where not exists (
        select 1 from public.exam_form_section_audio fa
        join public.content_assets ca on ca.id = fa.asset_id
        join storage.objects o on o.bucket_id = 'jlpt-question-assets' and o.name = ca.storage_path
        where fa.exam_form_id = new.id and fa.section_code = listening_sections.section_code
          and ca.media_type like 'audio/%'
          and ca.status in ('approved', 'eligible_for_exam')
          and ca.duration_seconds > 0
          and ca.processing_status = 'stored'
      )
    ) then
    raise exception 'Assign one approved complete audio recording to every listening section before review';
  end if;
  return new;
end;
$$;
revoke all on function private.require_listening_section_audio() from public, anon, authenticated;
drop trigger if exists require_listening_section_audio_before_review on public.exam_forms;
create trigger require_listening_section_audio_before_review
  before update of status on public.exam_forms
  for each row execute function private.require_listening_section_audio();

-- Preserve the existing immutable question snapshot and add one immutable audio
-- entry for each listening section on every new attempt.
create or replace function private.snapshot_published_form_for_attempt()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  form_row public.exam_forms%rowtype;
  item_count integer;
begin
  select f.* into form_row from public.exam_forms f where f.id = new.exam_form_id;
  if not found or form_row.status <> 'published' or not form_row.is_frozen then
    raise exception 'Only published, frozen exam forms can be attempted';
  end if;
  select count(*) into item_count from public.exam_form_items fi
  join public.questions q on q.id = fi.question_id
  where fi.exam_form_id = form_row.id and q.status in ('approved', 'eligible_for_exam');
  if item_count = 0 or item_count <> (select count(*) from public.exam_form_items fi where fi.exam_form_id = form_row.id) then
    raise exception 'A published form must contain only reviewed questions';
  end if;

  if exists (
    select 1 from (select distinct bs.test_section_code as section_code
      from public.blueprint_slots bs
      where bs.blueprint_id = form_row.blueprint_id and bs.test_section_code like 'listening%') sections
    where not exists (
      select 1 from public.exam_form_section_audio fa
      join public.content_assets ca on ca.id = fa.asset_id
      join storage.objects o on o.bucket_id = 'jlpt-question-assets' and o.name = ca.storage_path
      where fa.exam_form_id = form_row.id and fa.section_code = sections.section_code
        and ca.status in ('approved', 'eligible_for_exam') and ca.media_type like 'audio/%'
        and ca.duration_seconds > 0
    )
  ) then raise exception 'The published listening section has no approved full recording'; end if;

  new.form_snapshot := jsonb_build_object(
    'form_id', form_row.id,
    'form_code', form_row.form_code,
    'version', form_row.version,
    'level', form_row.level,
    'manifest', form_row.manifest,
    'section_audio', coalesce((
      select jsonb_object_agg(fa.section_code, jsonb_build_object(
        'asset_id', ca.id, 'storage_path', ca.storage_path, 'media_type', ca.media_type,
        'file_name', ca.file_name, 'duration_seconds', ca.duration_seconds,
        'cue_map', fa.cue_map, 'recovery_policy', fa.recovery_policy
      ))
      from public.exam_form_section_audio fa
      join public.content_assets ca on ca.id = fa.asset_id
      where fa.exam_form_id = form_row.id
    ), '{}'::jsonb),
    'items', coalesce((
      select jsonb_agg(jsonb_build_object(
        'form_item_id', fi.id, 'question_id', q.id,
        'question_family_id', q.content_key, 'question_revision', q.revision,
        'position', fi.position, 'group_position', fi.group_position,
        'section_code', q.test_section_code, 'score_category_code', q.score_category_code,
        'item_type_code', q.item_type_code, 'prompt', q.prompt, 'options', q.options,
        'stimulus', pg.content
      ) order by fi.position)
      from public.exam_form_items fi
      join public.questions q on q.id = fi.question_id
      left join public.passage_groups pg on pg.id = q.stimulus_group_id
      where fi.exam_form_id = form_row.id
    ), '[]'::jsonb)
  );
  new.snapshot_created_at := now();
  return new;
end;
$$;
revoke all on function private.snapshot_published_form_for_attempt() from public, anon, authenticated;

-- Extend the existing private Storage authorization to recordings in a learner's
-- current listening section (or the learner's completed attempt).
create or replace function private.can_read_exam_asset(p_storage_path text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.content_assets ca
    join public.question_assets qa on qa.asset_id = ca.id
    join public.exam_attempts a on a.user_id = (select auth.uid())
      and a.status in ('in_progress', 'submitted', 'expired')
    cross join lateral jsonb_array_elements(a.form_snapshot -> 'items') item
    where ca.storage_path = p_storage_path and ca.status in ('approved', 'eligible_for_exam')
      and qa.question_id = (item.value ->> 'question_id')::uuid
      and (a.status in ('submitted', 'expired') or exists (
        select 1 from public.attempt_sections s where s.attempt_id = a.id
          and s.status = 'active' and s.deadline_at > now()
          and s.section_code = item.value ->> 'section_code'
      ))
  ) or exists (
    select 1 from public.exam_attempts a
    cross join lateral jsonb_each(coalesce(a.form_snapshot -> 'section_audio', '{}'::jsonb)) section_audio(section_code, audio)
    where a.user_id = (select auth.uid()) and a.status in ('in_progress', 'submitted', 'expired')
      and section_audio.audio ->> 'storage_path' = p_storage_path
      and (a.status in ('submitted', 'expired') or exists (
        select 1 from public.attempt_sections s where s.attempt_id = a.id
          and s.status = 'active' and s.deadline_at > now()
          and s.section_code = section_audio.section_code
      ))
  );
$$;
revoke all on function private.can_read_exam_asset(text) from public, anon;
grant execute on function private.can_read_exam_asset(text) to authenticated;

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
  enriched_assets jsonb;
  enriched_section_audio jsonb;
begin
  if actor_id is null then raise exception 'Sign in to access this exam'; end if;
  payload := public.get_exam_attempt_payload_before_preparation(p_attempt_id);
  select a.* into attempt_row from public.exam_attempts a
  where a.id = p_attempt_id and a.user_id = actor_id;
  if not found then raise exception 'Exam attempt was not found'; end if;

  select coalesce(jsonb_agg(asset.value || jsonb_build_object(
    'play_count', coalesce(playback.play_count, 0),
    'recovery_used', coalesce(playback.recovery_used, false),
    'playback_completed_at', playback.completed_at
  )), '[]'::jsonb) into enriched_assets
  from jsonb_array_elements(coalesce(payload -> 'assets', '[]'::jsonb)) as asset(value)
  left join public.attempt_media_playbacks playback
    on playback.attempt_id = p_attempt_id and playback.storage_path = asset.value ->> 'storage_path';

  select coalesce(jsonb_object_agg(section_audio.section_code, section_audio.audio || jsonb_build_object(
    'playback_status', coalesce(playback.status, 'not_started'),
    'recovery_count', coalesce(playback.recovery_count, 0),
    'playback_position_ms', coalesce(playback.last_position_ms, 0),
    'playback_completed_at', playback.completed_at
  )), '{}'::jsonb) into enriched_section_audio
  from jsonb_each(coalesce(attempt_row.form_snapshot -> 'section_audio', '{}'::jsonb)) section_audio(section_code, audio)
  left join public.attempt_section_audio_playbacks playback
    on playback.attempt_id = p_attempt_id and playback.section_code = section_audio.section_code
  where exists (
    select 1 from public.attempt_sections active
    where active.attempt_id = p_attempt_id and active.status = 'active'
      and active.section_code = section_audio.section_code
  );

  payload := jsonb_set(payload, '{assets}', enriched_assets, true);
  payload := jsonb_set(payload, '{section_audio}', enriched_section_audio, true);
  payload := jsonb_set(payload, '{attempt}', coalesce(payload -> 'attempt', '{}'::jsonb) || jsonb_build_object(
    'preparation_required', attempt_row.preparation_required,
    'preparation_started_at', attempt_row.preparation_started_at,
    'preparation_deadline_at', attempt_row.preparation_deadline_at,
    'candidate_name', attempt_row.candidate_name,
    'candidate_number', attempt_row.candidate_number
  ), true);
  return payload;
end;
$$;
revoke all on function public.get_exam_attempt_payload(uuid) from public, anon;
grant execute on function public.get_exam_attempt_payload(uuid) to authenticated;

create or replace function public.claim_exam_section_audio_playback(
  p_attempt_id uuid,
  p_section_code text,
  p_recovery boolean default false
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
  audio_snapshot jsonb;
  playback public.attempt_section_audio_playbacks%rowtype;
begin
  if actor_id is null then raise exception 'Sign in before starting listening'; end if;
  select a.* into attempt_row from public.exam_attempts a
  where a.id = p_attempt_id and a.user_id = actor_id for update;
  if not found or attempt_row.status <> 'in_progress' then raise exception 'This exam attempt is not active'; end if;
  perform private.catch_up_exam_sections(p_attempt_id, actor_id);
  select a.* into attempt_row from public.exam_attempts a where a.id = p_attempt_id;
  select s.* into active_section from public.attempt_sections s
  where s.attempt_id = p_attempt_id and s.status = 'active' for update;
  if not found or active_section.deadline_at <= clock_timestamp()
    or active_section.section_code <> p_section_code or active_section.section_code not like 'listening%' then
    raise exception 'The listening section is not active';
  end if;
  audio_snapshot := attempt_row.form_snapshot -> 'section_audio' -> p_section_code;
  if audio_snapshot is null or audio_snapshot ->> 'storage_path' is null then
    raise exception 'A complete recording is not configured for this section';
  end if;

  select playback_row.* into playback from public.attempt_section_audio_playbacks playback_row
  where playback_row.attempt_id = p_attempt_id and playback_row.section_code = p_section_code for update;
  if found then
    if playback.status = 'completed' then raise exception 'This listening recording has already finished'; end if;
    if not p_recovery or playback.status not in ('started', 'interrupted', 'failed')
      or audio_snapshot ->> 'recovery_policy' <> 'one_recovery' or playback.recovery_count >= 1 then
      return false;
    end if;
    if playback.status = 'started' then
      insert into public.attempt_section_audio_events (attempt_id, section_code, event_type, position_ms)
      values (p_attempt_id, p_section_code, 'interrupted', playback.last_position_ms);
    end if;
    update public.attempt_section_audio_playbacks set status = 'started',
      recovery_count = recovery_count + 1, last_started_at = clock_timestamp()
    where attempt_id = p_attempt_id and section_code = p_section_code;
    insert into public.attempt_section_audio_events (attempt_id, section_code, event_type)
    values (p_attempt_id, p_section_code, 'recovery_started');
    return true;
  end if;

  if p_recovery then return false; end if;
  insert into public.attempt_section_audio_playbacks (
    attempt_id, section_code, storage_path, status, started_at, last_started_at
  ) values (
    p_attempt_id, p_section_code, audio_snapshot ->> 'storage_path', 'started', clock_timestamp(), clock_timestamp()
  );
  insert into public.attempt_section_audio_events (attempt_id, section_code, event_type)
  values (p_attempt_id, p_section_code, 'started');
  return true;
end;
$$;
revoke all on function public.claim_exam_section_audio_playback(uuid, text, boolean) from public, anon;
grant execute on function public.claim_exam_section_audio_playback(uuid, text, boolean) to authenticated;

create or replace function public.record_exam_section_audio_event(
  p_attempt_id uuid,
  p_section_code text,
  p_event_type text,
  p_position_ms integer default 0
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor_id uuid := (select auth.uid());
  attempt_row public.exam_attempts%rowtype;
  permitted text[] := array['interrupted', 'failed', 'buffering', 'progress', 'page_unload', 'visibility_lost', 'visibility_restored', 'section_timed_out'];
begin
  if actor_id is null then raise exception 'Sign in before recording listening status'; end if;
  if p_event_type <> all(permitted) or p_position_ms < 0 or p_position_ms > 14400000 then
    raise exception 'Invalid listening playback event';
  end if;
  select a.* into attempt_row from public.exam_attempts a
  where a.id = p_attempt_id and a.user_id = actor_id and a.status in ('in_progress', 'submitted', 'expired');
  if not found or attempt_row.form_snapshot -> 'section_audio' -> p_section_code ->> 'storage_path' is null then
    raise exception 'This listening recording is not part of the current attempt';
  end if;

  insert into public.attempt_section_audio_events (attempt_id, section_code, event_type, position_ms)
  values (p_attempt_id, p_section_code, p_event_type, p_position_ms);
  if p_event_type in ('interrupted', 'failed', 'page_unload', 'section_timed_out') then
    update public.attempt_section_audio_playbacks
    set status = case when p_event_type in ('page_unload', 'section_timed_out') then 'interrupted' else p_event_type end,
      last_position_ms = p_position_ms
    where attempt_id = p_attempt_id and section_code = p_section_code and status = 'started';
  elsif p_event_type in ('buffering', 'progress') then
    update public.attempt_section_audio_playbacks set last_position_ms = p_position_ms
    where attempt_id = p_attempt_id and section_code = p_section_code and status = 'started';
  end if;
  return true;
end;
$$;
revoke all on function public.record_exam_section_audio_event(uuid, text, text, integer) from public, anon;
grant execute on function public.record_exam_section_audio_event(uuid, text, text, integer) to authenticated;

create or replace function public.complete_exam_section_audio_playback(
  p_attempt_id uuid,
  p_section_code text,
  p_position_ms integer default 0
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor_id uuid := (select auth.uid());
  playback public.attempt_section_audio_playbacks%rowtype;
  attempt_row public.exam_attempts%rowtype;
  active_section public.attempt_sections%rowtype;
  recording_duration numeric;
  now_at timestamptz := clock_timestamp();
begin
  if actor_id is null then raise exception 'Sign in before completing listening'; end if;
  if p_position_ms < 0 or p_position_ms > 14400000 then raise exception 'Invalid playback position'; end if;
  select a.* into attempt_row from public.exam_attempts a
  where a.id = p_attempt_id and a.user_id = actor_id and a.status = 'in_progress' for update;
  if not found then raise exception 'This exam attempt is no longer active'; end if;
  select s.* into active_section from public.attempt_sections s
  where s.attempt_id = p_attempt_id and s.section_code = p_section_code and s.status = 'active' for update;
  if not found or active_section.deadline_at <= now_at then raise exception 'The timed listening section has ended'; end if;
  begin
    recording_duration := (attempt_row.form_snapshot -> 'section_audio' -> p_section_code ->> 'duration_seconds')::numeric;
  exception when others then
    raise exception 'The full listening recording has no verified duration';
  end;
  if recording_duration is null or recording_duration <= 0 then raise exception 'The full listening recording has no verified duration'; end if;
  select playback_row.* into playback from public.attempt_section_audio_playbacks playback_row
  join public.exam_attempts a on a.id = playback_row.attempt_id and a.user_id = actor_id
  where playback_row.attempt_id = p_attempt_id and playback_row.section_code = p_section_code
  for update;
  if not found then raise exception 'This listening recording was not started for the current attempt'; end if;
  if playback.status = 'completed' then return true; end if;
  if playback.status <> 'started' then raise exception 'The listening recording was interrupted before completion'; end if;
  if playback.last_started_at + (greatest(recording_duration - 1.5, 0) * interval '1 second') > now_at then
    raise exception 'The full listening recording has not played for its verified duration';
  end if;

  update public.attempt_section_audio_playbacks
  set status = 'completed', completed_at = coalesce(completed_at, clock_timestamp()), last_position_ms = p_position_ms
  where attempt_id = p_attempt_id and section_code = p_section_code;
  insert into public.attempt_section_audio_events (attempt_id, section_code, event_type, position_ms)
  values (p_attempt_id, p_section_code, 'completed', p_position_ms);
  return true;
end;
$$;
revoke all on function public.complete_exam_section_audio_playback(uuid, text, integer) from public, anon;
grant execute on function public.complete_exam_section_audio_playback(uuid, text, integer) to authenticated;

create or replace function private.prevent_answer_changes_after_listening()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  form_item jsonb;
  attempt_row public.exam_attempts%rowtype;
begin
  if tg_op = 'UPDATE'
    and new.selected_option_id is not distinct from old.selected_option_id
    and new.is_flagged is not distinct from old.is_flagged then
    return new;
  end if;
  select a.* into attempt_row from public.exam_attempts a where a.id = new.attempt_id;
  if not found or attempt_row.status <> 'in_progress' then return new; end if;
  select item.value into form_item
  from jsonb_array_elements(attempt_row.form_snapshot -> 'items') item
  where (item.value ->> 'form_item_id')::uuid = new.exam_form_item_id;
  if found and attempt_row.form_snapshot -> 'section_audio' -> (form_item ->> 'section_code') is not null
    and exists (
      select 1 from public.attempt_section_audio_playbacks playback
      where playback.attempt_id = new.attempt_id
        and playback.section_code = form_item ->> 'section_code'
        and playback.status = 'completed'
    ) then
    raise exception 'Answers are locked after the complete listening recording finishes';
  end if;
  return new;
end;
$$;
revoke all on function private.prevent_answer_changes_after_listening() from public, anon, authenticated;
drop trigger if exists prevent_answer_changes_after_listening on public.attempt_answers;
create trigger prevent_answer_changes_after_listening
  before insert or update on public.attempt_answers
  for each row execute function private.prevent_answer_changes_after_listening();

create or replace function public.advance_exam_section(p_attempt_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor_id uuid := (select auth.uid());
  attempt_row public.exam_attempts%rowtype;
  active_section public.attempt_sections%rowtype;
  next_section public.attempt_sections%rowtype;
  now_at timestamptz := clock_timestamp();
  next_deadline timestamptz;
  remaining_seconds bigint;
  timed_out_before_advance boolean := false;
begin
  if actor_id is null then raise exception 'Sign in before changing sections'; end if;
  select a.* into attempt_row from public.exam_attempts a
  where a.id = p_attempt_id and a.user_id = actor_id for update;
  if not found then raise exception 'Exam attempt was not found'; end if;
  if attempt_row.status <> 'in_progress' then
    return jsonb_build_object('status', attempt_row.status, 'section_advanced', false);
  end if;
  select s.* into active_section from public.attempt_sections s
  where s.attempt_id = p_attempt_id and s.status = 'active' for update;
  if found and active_section.deadline_at <= now_at then
    timed_out_before_advance := true;
    perform private.catch_up_exam_sections(p_attempt_id, actor_id);
    select a.* into attempt_row from public.exam_attempts a where a.id = p_attempt_id;
    select s.* into active_section from public.attempt_sections s
    where s.attempt_id = p_attempt_id and s.status = 'active' for update;
    if attempt_row.status <> 'in_progress' or not found then
      return jsonb_build_object('status', attempt_row.status, 'section_advanced', false);
    end if;
    if timed_out_before_advance then
      return jsonb_build_object('status', attempt_row.status, 'section_advanced', true, 'section_code', active_section.section_code);
    end if;
  end if;
  if not found then return jsonb_build_object('status', attempt_row.status, 'section_advanced', false); end if;
  if attempt_row.form_snapshot -> 'section_audio' -> active_section.section_code is not null
    and not exists (
      select 1 from public.attempt_section_audio_playbacks playback
      where playback.attempt_id = p_attempt_id and playback.section_code = active_section.section_code
        and playback.status = 'completed'
    ) then raise exception 'Finish the complete listening recording before advancing this section'; end if;

  update public.attempt_sections set status = 'completed', completed_at = now_at where id = active_section.id;
  select s.* into next_section from public.attempt_sections s
  where s.attempt_id = p_attempt_id and s.status = 'locked'
  order by s.section_order limit 1 for update;
  if not found then return jsonb_build_object('status', 'in_progress', 'section_advanced', true, 'finished_sections', true); end if;
  next_deadline := now_at + (next_section.duration_seconds * interval '1 second');
  update public.attempt_sections set status = 'active', started_at = now_at, deadline_at = next_deadline where id = next_section.id;
  select coalesce(sum(s.duration_seconds), 0) into remaining_seconds
  from public.attempt_sections s where s.attempt_id = p_attempt_id and s.section_order >= next_section.section_order;
  update public.exam_attempts set deadline_at = now_at + (remaining_seconds * interval '1 second') where id = p_attempt_id;
  return jsonb_build_object('status', 'in_progress', 'section_advanced', true, 'section_code', next_section.section_code);
end;
$$;
revoke all on function public.advance_exam_section(uuid) from public, anon;
grant execute on function public.advance_exam_section(uuid) to authenticated;

-- Preserve the old per-question player for historical forms, but prevent it
-- from claiming arbitrary audio while a non-listening section is active.
create or replace function public.claim_exam_audio_playback(p_attempt_id uuid, p_storage_path text, p_recovery boolean default false)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor_id uuid := (select auth.uid());
  attempt_row public.exam_attempts%rowtype;
  active_section public.attempt_sections%rowtype;
begin
  if actor_id is null then raise exception 'Sign in before playing exam audio'; end if;
  select a.* into attempt_row from public.exam_attempts a
  where a.id = p_attempt_id and a.user_id = actor_id for update;
  if not found or attempt_row.status <> 'in_progress' then raise exception 'This exam attempt is not active'; end if;
  perform private.catch_up_exam_sections(p_attempt_id, actor_id);
  select a.* into attempt_row from public.exam_attempts a where a.id = p_attempt_id;
  select s.* into active_section from public.attempt_sections s
  where s.attempt_id = p_attempt_id and s.status = 'active' for update;
  if not found or active_section.deadline_at <= clock_timestamp()
    or active_section.section_code not like 'listening%' then
    raise exception 'The timed listening section has ended';
  end if;
  if not exists (
    select 1 from jsonb_array_elements(attempt_row.form_snapshot -> 'items') item
    join public.question_assets qa on qa.question_id = (item.value ->> 'question_id')::uuid
    join public.content_assets ca on ca.id = qa.asset_id
    where item.value ->> 'section_code' = active_section.section_code
      and ca.storage_path = p_storage_path and ca.media_type like 'audio/%'
      and qa.purpose in ('question_audio', 'stimulus_audio')
      and ca.status in ('approved', 'eligible_for_exam')
  ) then raise exception 'This audio is not part of the active listening section'; end if;
  if p_recovery then
    update public.attempt_media_playbacks set play_count = 2, recovery_used = true, started_at = clock_timestamp()
    where attempt_id = p_attempt_id and storage_path = p_storage_path
      and play_count = 1 and not recovery_used and completed_at is null;
    return found;
  end if;
  insert into public.attempt_media_playbacks (attempt_id, storage_path)
  values (p_attempt_id, p_storage_path) on conflict (attempt_id, storage_path) do nothing;
  return found;
end;
$$;
revoke all on function public.claim_exam_audio_playback(uuid, text, boolean) from public, anon;
grant execute on function public.claim_exam_audio_playback(uuid, text, boolean) to authenticated;

commit;
