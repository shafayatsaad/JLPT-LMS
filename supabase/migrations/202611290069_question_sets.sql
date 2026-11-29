begin;

create table public.question_sets (
  id uuid primary key default gen_random_uuid(),
  title text not null check (char_length(trim(title)) between 2 and 160),
  level public.jlpt_level not null,
  source_packet_id uuid references public.demo_source_packets(id) on delete restrict,
  created_by uuid not null references auth.users(id),
  authoring_notes text not null default '' check (char_length(authoring_notes) <= 2000),
  is_legacy boolean not null default false,
  is_qa_fixture boolean not null default false,
  archived_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.question_set_items (
  set_id uuid not null references public.question_sets(id) on delete restrict,
  question_id uuid not null unique references public.questions(id) on delete restrict,
  position integer not null check (position > 0),
  part_label text not null default '' check (char_length(part_label) <= 120),
  created_at timestamptz not null default now(),
  primary key (set_id, question_id),
  unique (set_id, position)
);

create index question_sets_level_created_idx on public.question_sets(level, created_at desc) where archived_at is null;
create index question_set_items_set_position_idx on public.question_set_items(set_id, position);

alter table public.question_sets enable row level security;
alter table public.question_set_items enable row level security;
revoke all on public.question_sets, public.question_set_items from public, anon, authenticated;
grant select on public.question_sets, public.question_set_items to authenticated;

create policy "Question sets: staff can read"
  on public.question_sets for select to authenticated
  using ((select private.has_any_role(array['content_editor'::public.app_role, 'reviewer'::public.app_role, 'admin'::public.app_role])));
create policy "Question set items: staff can read"
  on public.question_set_items for select to authenticated
  using ((select private.has_any_role(array['content_editor'::public.app_role, 'reviewer'::public.app_role, 'admin'::public.app_role])));

-- Recover real import batches from the existing audit trail, then place older
-- individually authored questions into clearly labelled legacy groups.
do $$
declare
  batch_row record;
  batch_question_ids uuid[];
  first_level public.jlpt_level;
  set_id_value uuid;
  question_row record;
begin
  for batch_row in
    select e.id, e.actor_user_id, e.created_at, e.after_state
    from public.admin_audit_events e
    where e.action = 'question.batch_imported'
      and jsonb_typeof(e.after_state -> 'question_ids') = 'array'
    order by e.created_at, e.id
  loop
    begin
      select array_agg(item.value::uuid order by item.ordinality)
      into batch_question_ids
      from jsonb_array_elements_text(batch_row.after_state -> 'question_ids') with ordinality item(value, ordinality)
      join public.questions q on q.id = item.value::uuid
      where not exists (select 1 from public.question_set_items existing where existing.question_id = q.id);
    exception when invalid_text_representation then
      continue;
    end;

    if coalesce(cardinality(batch_question_ids), 0) = 0 then continue; end if;
    select q.level into first_level from public.questions q where q.id = batch_question_ids[1];
    if first_level is null then continue; end if;

    insert into public.question_sets (title, level, created_by, authoring_notes, is_legacy, is_qa_fixture, created_at, updated_at)
    values (
      'Imported batch · ' || first_level::text || ' · ' || to_char(batch_row.created_at at time zone 'Asia/Dhaka', 'YYYY-MM-DD HH24:MI'),
      first_level,
      batch_row.actor_user_id,
      'Recovered from the original question batch audit record.',
      true,
      exists (
        select 1 from public.question_tags qt join public.tags t on t.id = qt.tag_id
        where qt.question_id = any(batch_question_ids) and (t.slug = 'local-demo' or t.slug ~ '^phase[0-9]+-demo$')
      ),
      batch_row.created_at,
      batch_row.created_at
    ) returning id into set_id_value;

    for question_row in
      select q.id, row_number() over (order by array_position(batch_question_ids, q.id))::integer as position,
        q.test_section_code, q.item_type_code
      from public.questions q
      where q.id = any(batch_question_ids)
        and not exists (select 1 from public.question_set_items existing where existing.question_id = q.id)
    loop
      insert into public.question_set_items (set_id, question_id, position, part_label)
      values (set_id_value, question_row.id, question_row.position, question_row.test_section_code || ' · ' || question_row.item_type_code);
    end loop;
  end loop;

  for question_row in
    select q.authored_by, q.level, q.status::text as status,
      exists (
        select 1 from public.question_tags qt join public.tags t on t.id = qt.tag_id
        where qt.question_id = q.id and (t.slug = 'local-demo' or t.slug ~ '^phase[0-9]+-demo$')
      ) as is_qa_fixture,
      array_agg(q.id order by q.created_at, q.id) as ids
    from public.questions q
    where not exists (select 1 from public.question_set_items existing where existing.question_id = q.id)
    group by q.authored_by, q.level, q.status, is_qa_fixture
  loop
    insert into public.question_sets (title, level, created_by, authoring_notes, is_legacy, is_qa_fixture)
    values (
      'Existing loose questions · ' || question_row.level::text || ' · ' || replace(question_row.status, '_', ' '),
      question_row.level,
      question_row.authored_by,
      'Legacy inventory group. These questions were created before question sets were introduced; this group is not an exam paper.',
      true,
      question_row.is_qa_fixture
    ) returning id into set_id_value;

    insert into public.question_set_items (set_id, question_id, position, part_label)
    select set_id_value, q.id, row_number() over (order by q.created_at, q.id)::integer,
      q.test_section_code || ' · ' || q.item_type_code
    from public.questions q
    where q.id = any(question_row.ids);
  end loop;
end;
$$;

create or replace function public.list_question_sets(
  p_search text default null,
  p_level text default null,
  p_status text default 'active',
  p_include_qa_fixtures boolean default false,
  p_include_archived boolean default false
)
returns table (
  id uuid,
  title text,
  level public.jlpt_level,
  status text,
  question_count bigint,
  source_packet_id uuid,
  source_packet_title text,
  created_by uuid,
  created_at timestamptz,
  updated_at timestamptz,
  is_legacy boolean,
  is_qa_fixture boolean,
  archived_at timestamptz,
  authoring_notes text,
  section_counts jsonb
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  actor_id uuid := (select auth.uid());
  search_value text := lower(left(trim(coalesce(p_search, '')), 120));
  level_value text := upper(left(trim(coalesce(p_level, '')), 2));
  status_value text := lower(left(trim(coalesce(p_status, 'active')), 40));
begin
  if actor_id is null or not (select private.has_any_role(array['content_editor'::public.app_role, 'reviewer'::public.app_role, 'admin'::public.app_role])) then
    raise exception 'Question set access is required';
  end if;
  if level_value <> '' and level_value not in ('N1', 'N2', 'N3', 'N4', 'N5') then raise exception 'Unsupported JLPT level filter'; end if;
  if status_value not in ('active', 'draft', 'needs_review', 'approved', 'eligible_for_exam', 'rejected', 'retired', 'mixed') then raise exception 'Unsupported question set status filter'; end if;

  return query
  with summaries as (
    select s.id, s.title, s.level, s.source_packet_id, s.created_by, s.created_at, s.updated_at,
      s.is_legacy, s.is_qa_fixture, s.archived_at, s.authoring_notes,
      count(q.id) as question_count,
      count(*) filter (where q.status = 'draft') as draft_count,
      count(*) filter (where q.status = 'needs_review') as review_count,
      count(*) filter (where q.status = 'approved') as approved_count,
      count(*) filter (where q.status = 'eligible_for_exam') as eligible_count,
      count(*) filter (where q.status = 'rejected') as rejected_count,
      count(*) filter (where q.status = 'retired') as retired_count,
      case
        when count(q.id) = count(*) filter (where q.status = 'draft') then 'draft'
        when count(q.id) = count(*) filter (where q.status = 'needs_review') then 'needs_review'
        when count(q.id) = count(*) filter (where q.status = 'approved') then 'approved'
        when count(q.id) = count(*) filter (where q.status = 'eligible_for_exam') then 'eligible_for_exam'
        when count(q.id) = count(*) filter (where q.status = 'rejected') then 'rejected'
        when count(q.id) = count(*) filter (where q.status = 'retired') then 'retired'
        else 'mixed'
      end as derived_status,
      coalesce((
        select jsonb_agg(jsonb_build_object('code', section_rows.code, 'count', section_rows.count) order by section_rows.code)
        from (
          select q2.test_section_code as code, count(*) as count
          from public.question_set_items si2 join public.questions q2 on q2.id = si2.question_id
          where si2.set_id = s.id group by q2.test_section_code
        ) section_rows
      ), '[]'::jsonb) as section_counts
    from public.question_sets s
    left join public.question_set_items si on si.set_id = s.id
    left join public.questions q on q.id = si.question_id
    group by s.id
  )
  select x.id, x.title, x.level, x.derived_status, x.question_count, x.source_packet_id, p.title,
    x.created_by, x.created_at, x.updated_at, x.is_legacy, x.is_qa_fixture, x.archived_at,
    x.authoring_notes, x.section_counts
  from summaries x
  left join public.demo_source_packets p on p.id = x.source_packet_id
  where (level_value = '' or x.level::text = level_value)
    and (coalesce(p_include_qa_fixtures, false) or not x.is_qa_fixture)
    and (coalesce(p_include_archived, false) or x.archived_at is null)
    and (status_value = 'active' and x.derived_status <> 'retired' or status_value <> 'active' and x.derived_status = status_value)
    and (search_value = '' or position(search_value in lower(x.title || ' ' || coalesce(p.title, '') || ' ' || x.id::text)) > 0)
  order by x.created_at desc, x.id;
end;
$$;

create or replace function public.get_question_set_detail(p_set_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  actor_id uuid := (select auth.uid());
  set_row public.question_sets%rowtype;
begin
  if actor_id is null or not (select private.has_any_role(array['content_editor'::public.app_role, 'reviewer'::public.app_role, 'admin'::public.app_role])) then raise exception 'Question set access is required'; end if;
  select * into set_row from public.question_sets where id = p_set_id;
  if not found then raise exception 'Question set not found'; end if;
  return jsonb_build_object(
    'set', to_jsonb(set_row),
    'source_packet', (select jsonb_build_object('id', p.id, 'title', p.title, 'release_label', p.release_label, 'source_kind', p.source_kind, 'rights_status', p.rights_status, 'section_code', p.section_code)
      from public.demo_source_packets p where p.id = set_row.source_packet_id),
    'source_files', coalesce((select jsonb_agg(jsonb_build_object('id', f.id, 'file_name', f.file_name, 'media_type', f.media_type, 'file_size_bytes', f.file_size_bytes, 'document_role', f.document_role, 'section_code', f.section_code, 'created_at', f.created_at) order by f.created_at, f.file_name)
      from public.demo_source_packet_files f where f.source_packet_id = set_row.source_packet_id and f.archived_at is null), '[]'::jsonb),
    'items', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', q.id, 'position', si.position, 'part_label', si.part_label, 'level', q.level,
        'test_section_code', q.test_section_code, 'score_category_code', q.score_category_code,
        'item_type_code', q.item_type_code, 'difficulty_estimate', q.difficulty_estimate,
        'prompt', q.prompt, 'options', q.options, 'status', q.status, 'authored_by', q.authored_by,
        'created_at', q.created_at, 'source_type', q.source_type, 'source_reference', q.source_reference,
        'rights_notes', q.rights_notes,
        'answer_key', (select jsonb_build_object('correct_option_id', ak.correct_option_id, 'explanation', ak.explanation, 'distractor_rationales', ak.distractor_rationales) from public.question_answer_keys ak where ak.question_id = q.id),
        'tags', coalesce((select jsonb_agg(t.slug order by t.slug) from public.question_tags qt join public.tags t on t.id = qt.tag_id where qt.question_id = q.id), '[]'::jsonb),
        'assets', coalesce((select jsonb_agg(jsonb_build_object('id', ca.id, 'file_name', ca.file_name, 'media_type', ca.media_type, 'status', ca.status, 'purpose', qa.purpose, 'duration_seconds', ca.duration_seconds, 'file_size_bytes', ca.file_size_bytes, 'storage_path', ca.storage_path) order by ca.file_name)
          from public.question_assets qa join public.content_assets ca on ca.id = qa.asset_id where qa.question_id = q.id and ca.status <> 'retired'), '[]'::jsonb)
      ) order by si.position)
      from public.question_set_items si join public.questions q on q.id = si.question_id where si.set_id = p_set_id
    ), '[]'::jsonb)
  );
end;
$$;

create or replace function public.create_question_set_with_questions(
  p_title text,
  p_level public.jlpt_level,
  p_source_packet_id uuid,
  p_authoring_notes text,
  p_questions jsonb,
  p_assets jsonb default '[]'::jsonb,
  p_is_qa_fixture boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor_id uuid := (select auth.uid());
  set_id_value uuid;
  item jsonb;
  question_data jsonb;
  answer_data jsonb;
  question_id_value uuid;
  question_ids uuid[] := array[]::uuid[];
  asset_ids uuid[] := array[]::uuid[];
  question_index integer := 0;
  attachment jsonb;
  asset_path text;
  asset_name text;
  asset_media_type text;
  asset_purpose text;
  asset_size bigint;
  asset_duration numeric;
  asset_id_value uuid;
  tag_values text[];
  question_count integer;
begin
  if actor_id is null or not (select private.has_any_role(array['content_editor'::public.app_role, 'admin'::public.app_role])) then raise exception 'Content editor role required'; end if;
  if length(trim(coalesce(p_title, ''))) not between 2 and 160 then raise exception 'Set title must be between 2 and 160 characters'; end if;
  if p_level is null then raise exception 'Choose a JLPT level'; end if;
  if length(coalesce(p_authoring_notes, '')) > 2000 then raise exception 'Set notes are limited to 2000 characters'; end if;
  if p_questions is null or jsonb_typeof(p_questions) <> 'array' then raise exception 'Import payload must be an array of questions'; end if;
  question_count := jsonb_array_length(p_questions);
  if question_count < 1 or question_count > 100 then raise exception 'Upload between 1 and 100 questions in a set'; end if;
  if p_assets is null or jsonb_typeof(p_assets) <> 'array' or jsonb_array_length(p_assets) > 500 then raise exception 'Media list must contain at most 500 attachments'; end if;
  if p_source_packet_id is not null and not exists (select 1 from public.demo_source_packets p where p.id = p_source_packet_id and p.archived_at is null and p.level = p_level) then
    raise exception 'Choose an active source packet for the same JLPT level';
  end if;

  insert into public.question_sets (title, level, source_packet_id, created_by, authoring_notes, is_qa_fixture)
  values (trim(p_title), p_level, p_source_packet_id, actor_id, trim(coalesce(p_authoring_notes, '')), coalesce(p_is_qa_fixture, false))
  returning id into set_id_value;

  for item in select value from jsonb_array_elements(p_questions)
  loop
    question_index := question_index + 1;
    question_data := coalesce(item -> 'question', item);
    answer_data := item -> 'answer_key';
    if jsonb_typeof(question_data) <> 'object' or jsonb_typeof(answer_data) <> 'object' then raise exception 'Every item must include a question and answer_key'; end if;
    if (question_data ->> 'level')::public.jlpt_level <> p_level then raise exception 'All questions in one set must use the selected JLPT level'; end if;
    if jsonb_typeof(item -> 'tags') <> 'array' or jsonb_array_length(item -> 'tags') < 1 then raise exception 'Every question needs at least one skill tag'; end if;
    select array_agg(tag.value order by tag.ordinality) into tag_values
    from jsonb_array_elements_text(item -> 'tags') with ordinality tag(value, ordinality);

    question_id_value := public.create_question_draft(
      nullif(question_data ->> 'content_key', '')::uuid,
      coalesce(nullif(question_data ->> 'revision', '')::integer, 1),
      p_level,
      question_data ->> 'test_section_code',
      question_data ->> 'score_category_code',
      question_data ->> 'item_type_code',
      question_data -> 'prompt',
      question_data -> 'options',
      answer_data ->> 'correct_option_id',
      answer_data -> 'explanation',
      coalesce(answer_data -> 'distractor_rationales', '{}'::jsonb),
      nullif(question_data ->> 'difficulty_estimate', '')::smallint,
      coalesce(item ->> 'source_type', 'original'),
      item ->> 'source_reference',
      item ->> 'rights_notes'
    );
    perform public.set_question_draft_skill_tags(question_id_value, tag_values);
    question_ids := array_append(question_ids, question_id_value);
    insert into public.question_set_items (set_id, question_id, position, part_label)
    values (set_id_value, question_id_value, question_index, left(trim(coalesce(item ->> 'part_label', '')), 120));
  end loop;

  for attachment in select value from jsonb_array_elements(p_assets)
  loop
    question_index := nullif(attachment ->> 'question_index', '')::integer;
    if question_index is null or question_index < 1 or question_index > cardinality(question_ids) then raise exception 'Media attachment references an invalid question number'; end if;
    asset_path := nullif(trim(attachment ->> 'storage_path'), '');
    asset_name := nullif(trim(attachment ->> 'file_name'), '');
    asset_media_type := nullif(trim(attachment ->> 'media_type'), '');
    asset_purpose := nullif(trim(attachment ->> 'purpose'), '');
    asset_size := nullif(attachment ->> 'file_size_bytes', '')::bigint;
    asset_duration := nullif(attachment ->> 'duration_seconds', '')::numeric;
    if asset_path is null or split_part(asset_path, '/', 1) <> actor_id::text or length(asset_path) > 1024 then raise exception 'Media must be uploaded into the current editor private workspace'; end if;
    if asset_name is null or length(asset_name) > 240 or asset_size is null or asset_size not between 1 and 52428800 then raise exception 'Media file name or size is invalid'; end if;
    if asset_media_type not in ('audio/mpeg', 'audio/mp4', 'audio/aac', 'audio/ogg', 'audio/wav', 'audio/webm', 'image/jpeg', 'image/png', 'image/webp') then raise exception 'Unsupported question media type'; end if;
    if asset_purpose not in ('question_audio', 'question_image', 'stimulus_audio', 'stimulus_image') then raise exception 'Unsupported question media purpose'; end if;
    if asset_duration is not null and (asset_duration <= 0 or asset_duration > 7200) then raise exception 'Audio duration is outside the supported range'; end if;
    if not exists (select 1 from storage.objects o where o.bucket_id = 'jlpt-question-assets' and o.name = asset_path) then raise exception 'A selected media file is missing from private storage'; end if;

    insert into public.content_assets (storage_path, media_type, duration_seconds, status, uploaded_by, file_name, file_size_bytes, processing_status)
    values (asset_path, asset_media_type, asset_duration, 'draft', actor_id, asset_name, asset_size, 'stored')
    returning id into asset_id_value;
    insert into public.question_assets (question_id, asset_id, purpose) values (question_ids[question_index], asset_id_value, asset_purpose);
    asset_ids := array_append(asset_ids, asset_id_value);
  end loop;

  insert into public.admin_audit_events (actor_user_id, action, entity_type, entity_id, after_state)
  values (actor_id, 'question_set.imported', 'question_set', set_id_value,
    jsonb_build_object('title', trim(p_title), 'level', p_level, 'question_count', question_count, 'asset_count', cardinality(asset_ids), 'source_packet_id', p_source_packet_id, 'qa_fixture', coalesce(p_is_qa_fixture, false)));
  return jsonb_build_object('set_id', set_id_value, 'question_ids', to_jsonb(question_ids), 'asset_ids', to_jsonb(asset_ids), 'question_count', question_count, 'asset_count', cardinality(asset_ids));
end;
$$;

create or replace function public.update_question_set_metadata(p_set_id uuid, p_title text, p_authoring_notes text, p_source_packet_id uuid default null)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor_id uuid := (select auth.uid());
  set_row public.question_sets%rowtype;
begin
  if actor_id is null or not (select private.has_any_role(array['content_editor'::public.app_role, 'admin'::public.app_role])) then raise exception 'Content editor role required'; end if;
  select * into set_row from public.question_sets where id = p_set_id for update;
  if not found or (set_row.created_by <> actor_id and not (select private.has_role('admin'::public.app_role))) then raise exception 'Only this set author or an administrator may edit the set'; end if;
  if set_row.archived_at is not null then raise exception 'Archived question sets cannot be edited'; end if;
  if length(trim(coalesce(p_title, ''))) not between 2 and 160 or length(coalesce(p_authoring_notes, '')) > 2000 then raise exception 'Set title or notes are invalid'; end if;
  if p_source_packet_id is not null and not exists (select 1 from public.demo_source_packets p where p.id = p_source_packet_id and p.archived_at is null and p.level = set_row.level) then raise exception 'Choose an active source packet for the same JLPT level'; end if;
  update public.question_sets set title = trim(p_title), authoring_notes = trim(coalesce(p_authoring_notes, '')), source_packet_id = p_source_packet_id, updated_at = clock_timestamp() where id = p_set_id;
  insert into public.admin_audit_events (actor_user_id, action, entity_type, entity_id, before_state, after_state)
  values (actor_id, 'question_set.updated', 'question_set', p_set_id,
    jsonb_build_object('title', set_row.title, 'source_packet_id', set_row.source_packet_id),
    jsonb_build_object('title', trim(p_title), 'source_packet_id', p_source_packet_id));
  return true;
end;
$$;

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
begin
  if actor_id is null or not (select private.has_any_role(array['content_editor'::public.app_role, 'admin'::public.app_role])) then raise exception 'Content editor role required'; end if;
  select * into set_row from public.question_sets where id = p_set_id for update;
  if not found or (set_row.created_by <> actor_id and not (select private.has_role('admin'::public.app_role))) then raise exception 'Only this set author or an administrator may archive the set'; end if;
  if set_row.archived_at is not null then return true; end if;
  if exists (select 1 from public.question_set_items si join public.questions q on q.id = si.question_id where si.set_id = p_set_id and q.status = 'needs_review') then raise exception 'Return questions from review before archiving their set'; end if;
  if exists (
    select 1 from public.question_set_items si join public.exam_form_items efi on efi.question_id = si.question_id
    join public.exam_forms ef on ef.id = efi.exam_form_id where si.set_id = p_set_id and (ef.status = 'published' or ef.is_frozen)
  ) then raise exception 'This set contains questions used in a published or frozen exam'; end if;
  for item_row in select q.id from public.question_set_items si join public.questions q on q.id = si.question_id where si.set_id = p_set_id and q.status in ('draft', 'rejected', 'approved', 'eligible_for_exam')
  loop perform public.retire_question(item_row.id); end loop;
  update public.question_sets set archived_at = clock_timestamp(), updated_at = clock_timestamp() where id = p_set_id;
  insert into public.admin_audit_events (actor_user_id, action, entity_type, entity_id, before_state, after_state)
  values (actor_id, 'question_set.archived', 'question_set', p_set_id, jsonb_build_object('archived_at', null), jsonb_build_object('archived_at', clock_timestamp()));
  return true;
end;
$$;

create or replace function public.submit_question_set_for_review(p_set_id uuid)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor_id uuid := (select auth.uid());
  set_row public.question_sets%rowtype;
  item_row record;
  submitted_count integer := 0;
begin
  if actor_id is null or not (select private.has_any_role(array['content_editor'::public.app_role, 'admin'::public.app_role])) then raise exception 'Content editor role required'; end if;
  select * into set_row from public.question_sets where id = p_set_id for update;
  if not found or set_row.archived_at is not null then raise exception 'Active question set not found'; end if;
  if set_row.created_by <> actor_id and not (select private.has_role('admin'::public.app_role)) then raise exception 'Only the set author or an administrator may submit it'; end if;
  if set_row.is_legacy then raise exception 'Legacy groups are not complete exam papers. Submit individual revisions from their detail pages.'; end if;
  if not exists (select 1 from public.question_set_items where set_id = p_set_id) then raise exception 'An empty set cannot be submitted'; end if;
  if exists (select 1 from public.question_set_items si join public.questions q on q.id = si.question_id where si.set_id = p_set_id and (q.status <> 'draft' or q.authored_by <> actor_id)) then
    raise exception 'Every question must be your own editable draft before submitting the set';
  end if;
  for item_row in select si.question_id from public.question_set_items si where si.set_id = p_set_id order by si.position
  loop
    perform public.submit_question_for_review(item_row.question_id);
    submitted_count := submitted_count + 1;
  end loop;
  update public.question_sets set updated_at = clock_timestamp() where id = p_set_id;
  insert into public.admin_audit_events (actor_user_id, action, entity_type, entity_id, after_state)
  values (actor_id, 'question_set.submitted_for_review', 'question_set', p_set_id, jsonb_build_object('question_count', submitted_count));
  return submitted_count;
end;
$$;

create or replace function public.get_question_set_review_queue()
returns table (
  id uuid, title text, level public.jlpt_level, status text, question_count bigint,
  source_packet_id uuid, source_packet_title text, created_by uuid, created_at timestamptz,
  updated_at timestamptz, is_legacy boolean, is_qa_fixture boolean, archived_at timestamptz,
  authoring_notes text, section_counts jsonb
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if (select auth.uid()) is null or not (select private.has_any_role(array['reviewer'::public.app_role, 'admin'::public.app_role])) then raise exception 'Question reviewer role required'; end if;
  return query select * from public.list_question_sets(null, null, 'needs_review', true, false);
end;
$$;

create or replace function public.review_question_set(p_set_id uuid, p_decision text, p_notes text default null)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor_id uuid := (select auth.uid());
  set_row public.question_sets%rowtype;
  item_row record;
  reviewed_count integer := 0;
begin
  if actor_id is null or not (select private.has_any_role(array['reviewer'::public.app_role, 'admin'::public.app_role])) then raise exception 'Question reviewer role required'; end if;
  if p_decision not in ('approved', 'rejected', 'needs_changes') then raise exception 'Unsupported set review decision'; end if;
  if length(coalesce(p_notes, '')) > 2000 or (p_decision in ('rejected', 'needs_changes') and length(trim(coalesce(p_notes, ''))) < 5) then raise exception 'Explain why the set is being returned or rejected'; end if;
  select * into set_row from public.question_sets where id = p_set_id for update;
  if not found or set_row.archived_at is not null then raise exception 'Active question set not found'; end if;
  if not exists (select 1 from public.question_set_items si join public.questions q on q.id = si.question_id where si.set_id = p_set_id) then raise exception 'Empty question set cannot be reviewed'; end if;
  if exists (select 1 from public.question_set_items si join public.questions q on q.id = si.question_id where si.set_id = p_set_id and q.status <> 'needs_review') then raise exception 'Every question in the set must be awaiting review'; end if;
  for item_row in select si.question_id from public.question_set_items si where si.set_id = p_set_id order by si.position
  loop
    perform public.review_question(item_row.question_id, p_decision, p_notes);
    reviewed_count := reviewed_count + 1;
  end loop;
  update public.question_sets set updated_at = clock_timestamp() where id = p_set_id;
  insert into public.admin_audit_events (actor_user_id, action, entity_type, entity_id, after_state)
  values (actor_id, 'question_set.reviewed.' || p_decision, 'question_set', p_set_id, jsonb_build_object('question_count', reviewed_count, 'notes', nullif(trim(p_notes), '')));
  return reviewed_count;
end;
$$;

revoke all on function public.list_question_sets(text, text, text, boolean, boolean) from public, anon;
revoke all on function public.get_question_set_detail(uuid) from public, anon;
revoke all on function public.create_question_set_with_questions(text, public.jlpt_level, uuid, text, jsonb, jsonb, boolean) from public, anon;
revoke all on function public.update_question_set_metadata(uuid, text, text, uuid) from public, anon;
revoke all on function public.archive_question_set(uuid) from public, anon;
revoke all on function public.submit_question_set_for_review(uuid) from public, anon;
revoke all on function public.get_question_set_review_queue() from public, anon;
revoke all on function public.review_question_set(uuid, text, text) from public, anon;
grant execute on function public.list_question_sets(text, text, text, boolean, boolean) to authenticated;
grant execute on function public.get_question_set_detail(uuid) to authenticated;
grant execute on function public.create_question_set_with_questions(text, public.jlpt_level, uuid, text, jsonb, jsonb, boolean) to authenticated;
grant execute on function public.update_question_set_metadata(uuid, text, text, uuid) to authenticated;
grant execute on function public.archive_question_set(uuid) to authenticated;
grant execute on function public.submit_question_set_for_review(uuid) to authenticated;
grant execute on function public.get_question_set_review_queue() to authenticated;
grant execute on function public.review_question_set(uuid, text, text) to authenticated;

commit;
