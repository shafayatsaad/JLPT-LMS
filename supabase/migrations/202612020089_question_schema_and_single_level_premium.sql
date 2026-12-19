-- Extend the question schema (stimulus passages, metadata, multilingual per-option
-- rationales) and enforce single-level JLPT premium purchases and entitlements.

begin;

-- ---------------------------------------------------------------------------
-- 1. Question schema alignment: inline stimulus blocks & structured metadata
-- ---------------------------------------------------------------------------

alter table public.questions
  add column if not exists stimulus jsonb,
  add column if not exists metadata jsonb not null default '{}'::jsonb;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.questions'::regclass
      and conname = 'questions_stimulus_valid'
  ) then
    alter table public.questions
      add constraint questions_stimulus_valid
      check (stimulus is null or jsonb_typeof(stimulus) in ('array', 'object'));
  end if;

  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.questions'::regclass
      and conname = 'questions_metadata_object'
  ) then
    alter table public.questions
      add constraint questions_metadata_object
      check (jsonb_typeof(metadata) = 'object');
  end if;
end;
$$;

comment on column public.questions.stimulus is
  'Optional inline reading passage, scenario, dialogue, or listening script blocks when not using a shared passage_groups row.';

comment on column public.questions.metadata is
  'Structured item metadata such as schema_version, part_label, transcript ({en,bn,ja}), audio_cue ({start_ms,end_ms,label}), grammar_point, and points.';

comment on column public.question_answer_keys.explanation is
  'Localized overall explanation; prefer {en:"...",bn:"...",ja:"..."}.';

comment on column public.question_answer_keys.distractor_rationales is
  'Localized per-option explanations for all choices (correct and incorrect); prefer {en:{A:"...",B:"..."},bn:{...},ja:{...}}.';

create or replace function public.prevent_approved_question_mutation()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  question_id_to_check uuid;
  current_status public.content_status;
begin
  if tg_table_name = 'questions' then
    question_id_to_check := coalesce(new.id, old.id);
    current_status := old.status;
    if current_status in ('approved', 'eligible_for_exam', 'retired') then
      if tg_op = 'DELETE' or row(
        new.content_key, new.revision, new.level, new.test_section_code, new.score_category_code,
        new.item_type_code, new.difficulty_estimate, new.stimulus_group_id, new.stimulus,
        new.metadata, new.prompt, new.options, new.authored_by, new.source_type,
        new.source_reference, new.rights_notes
      ) is distinct from row(
        old.content_key, old.revision, old.level, old.test_section_code, old.score_category_code,
        old.item_type_code, old.difficulty_estimate, old.stimulus_group_id, old.stimulus,
        old.metadata, old.prompt, old.options, old.authored_by, old.source_type,
        old.source_reference, old.rights_notes
      ) then
        raise exception 'Approved question revisions are immutable';
      end if;
    end if;
  else
    question_id_to_check := coalesce(new.question_id, old.question_id);
    select status into current_status from public.questions where id = question_id_to_check;
    if current_status in ('approved', 'eligible_for_exam', 'retired') then
      if tg_op = 'DELETE' or row(new.correct_option_id, new.explanation, new.distractor_rationales)
        is distinct from row(old.correct_option_id, old.explanation, old.distractor_rationales) then
        raise exception 'Approved question answer keys are immutable';
      end if;
    end if;
  end if;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end;
$$;

revoke all on function public.prevent_approved_question_mutation() from public, anon, authenticated;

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

  select count(*) into item_count
  from public.exam_form_items fi
  join public.questions q on q.id = fi.question_id
  where fi.exam_form_id = form_row.id
    and q.status in ('approved', 'eligible_for_exam');
  if item_count = 0 or item_count <> (select count(*) from public.exam_form_items fi where fi.exam_form_id = form_row.id) then
    raise exception 'A published form must contain only reviewed questions';
  end if;

  if exists (
    select 1
    from (
      select distinct q.test_section_code as section_code
      from public.exam_form_items fi
      join public.questions q on q.id = fi.question_id
      where fi.exam_form_id = form_row.id
        and q.test_section_code like 'listening%'
    ) sections
    where not exists (
      select 1
      from public.exam_form_section_audio fa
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
        'stimulus', coalesce(pg.content, q.stimulus),
        'metadata', coalesce(q.metadata, '{}'::jsonb)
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

-- Allow admins to manage skill tags on any editable draft, matching update_question_draft.
create or replace function public.set_question_draft_skill_tags(
  p_question_id uuid,
  p_tag_slugs text[]
)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor_id uuid := (select auth.uid());
  actor_is_admin boolean := false;
  question_row public.questions%rowtype;
  tag_slug text;
  tag_id uuid;
  saved_count integer := 0;
begin
  if actor_id is null or not (select private.has_any_role(array['content_editor'::public.app_role, 'admin'::public.app_role])) then
    raise exception 'Content editor role required';
  end if;
  if p_tag_slugs is null or cardinality(p_tag_slugs) > 8 then
    raise exception 'Provide at most eight skill tags';
  end if;

  actor_is_admin := (select private.has_role('admin'::public.app_role));
  select q.* into question_row from public.questions q
  where q.id = p_question_id and q.status = 'draft' and (q.authored_by = actor_id or actor_is_admin)
  for update;
  if not found then raise exception 'Only your own question draft or an administrator-managed draft can be tagged'; end if;

  if exists (
    select 1 from unnest(p_tag_slugs) supplied(value)
    where supplied.value is null
      or lower(trim(supplied.value)) !~ '^[a-z0-9]+(-[a-z0-9]+)*$'
  ) then
    raise exception 'Skill tags must use lowercase letters, numbers and single hyphens';
  end if;
  if cardinality(p_tag_slugs) <> (select count(distinct lower(trim(value))) from unnest(p_tag_slugs) as input(value)) then
    raise exception 'Skill tags must be unique';
  end if;

  delete from public.question_tags qt where qt.question_id = p_question_id;
  foreach tag_slug in array p_tag_slugs loop
    tag_slug := lower(trim(tag_slug));
    insert into public.tags (slug, label, tag_type)
    values (tag_slug, initcap(replace(tag_slug, '-', ' ')), 'skill')
    on conflict (slug) do nothing;

    select t.id into tag_id from public.tags t where t.slug = tag_slug and t.tag_type = 'skill';
    if not found then raise exception 'The tag slug is already used by a non-skill tag'; end if;

    insert into public.question_tags (question_id, tag_id) values (p_question_id, tag_id);
    saved_count := saved_count + 1;
  end loop;

  insert into public.admin_audit_events (actor_user_id, action, entity_type, entity_id, after_state)
  values (actor_id, 'question.skill_tags_updated', 'question', p_question_id,
    jsonb_build_object('tag_slugs', to_jsonb(p_tag_slugs), 'count', saved_count));
  return saved_count;
end;
$$;

revoke all on function public.set_question_draft_skill_tags(uuid, text[]) from public, anon;
grant execute on function public.set_question_draft_skill_tags(uuid, text[]) to authenticated;

drop function if exists public.create_question_draft(
  uuid, integer, public.jlpt_level, text, text, text, jsonb, jsonb, text, jsonb, jsonb, smallint, text, text, text
);

create function public.create_question_draft(
  p_content_key uuid,
  p_revision integer,
  p_level public.jlpt_level,
  p_test_section_code text,
  p_score_category_code text,
  p_item_type_code text,
  p_prompt jsonb,
  p_options jsonb,
  p_correct_option_id text,
  p_explanation jsonb,
  p_distractor_rationales jsonb,
  p_difficulty_estimate smallint,
  p_source_type text,
  p_source_reference text,
  p_rights_notes text,
  p_stimulus jsonb default null,
  p_metadata jsonb default '{}'::jsonb
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor_id uuid := (select auth.uid());
  created_question_id uuid;
  revision_value integer := p_revision;
  option_count integer;
  distinct_option_count integer;
  stimulus_value jsonb := p_stimulus;
  metadata_value jsonb := coalesce(p_metadata, '{}'::jsonb);
begin
  if actor_id is null or not (select private.has_any_role(array['content_editor'::public.app_role, 'admin'::public.app_role])) then raise exception 'Content editor role required'; end if;
  if p_content_key is null then raise exception 'A question-family UUID is required'; end if;
  if p_revision is null or p_revision < 1 then raise exception 'Revision must be a positive integer'; end if;
  if length(trim(coalesce(p_test_section_code, ''))) = 0 or length(trim(coalesce(p_score_category_code, ''))) = 0 or length(trim(coalesce(p_item_type_code, ''))) = 0 then raise exception 'Section, score category and item type are required'; end if;
  if p_prompt is null or jsonb_typeof(p_prompt) <> 'array' or jsonb_array_length(p_prompt) = 0 then raise exception 'Prompt must be a non-empty content array'; end if;
  if p_options is null or jsonb_typeof(p_options) <> 'array' or jsonb_array_length(p_options) < 2 or jsonb_array_length(p_options) > 20 then raise exception 'At least two answer options are required'; end if;
  if p_explanation is null or jsonb_typeof(p_explanation) <> 'object' then raise exception 'Explanation must be a JSON object'; end if;
  if p_distractor_rationales is null or jsonb_typeof(p_distractor_rationales) <> 'object' then raise exception 'Distractor rationales must be a JSON object'; end if;
  if stimulus_value is not null and (jsonb_typeof(stimulus_value) not in ('array', 'object') or pg_column_size(stimulus_value) > 65536) then
    raise exception 'Stimulus must be a JSON array or object under 64 KB';
  end if;
  if jsonb_typeof(metadata_value) <> 'object' or pg_column_size(metadata_value) > 16384 then
    raise exception 'Question metadata must be a JSON object under 16 KB';
  end if;
  if p_difficulty_estimate is not null and p_difficulty_estimate not between 1 and 5 then raise exception 'Difficulty must be between 1 and 5'; end if;
  if p_source_type is null or p_source_type not in ('original', 'licensed', 'public_domain', 'permission_granted', 'unconfirmed_reference') then raise exception 'Unsupported content source type'; end if;
  if length(coalesce(p_source_reference, '')) > 500 or length(coalesce(p_rights_notes, '')) > 2000 then raise exception 'Source reference or rights notes exceed the allowed length'; end if;
  if p_source_type <> 'original' and (length(trim(coalesce(p_source_reference, ''))) = 0 or length(trim(coalesce(p_rights_notes, ''))) = 0) then raise exception 'Third-party or unconfirmed source content needs a source reference and rights notes'; end if;

  select count(*), count(distinct option_row.value ->> 'id') into option_count, distinct_option_count
  from jsonb_array_elements(p_options) as option_row(value);
  if option_count <> distinct_option_count or exists (select 1 from jsonb_array_elements(p_options) option_row(value) where length(trim(coalesce(option_row.value ->> 'id', ''))) = 0) then raise exception 'Each answer option must have a unique non-empty ID'; end if;
  if nullif(trim(coalesce(p_correct_option_id, '')), '') is null or not exists (select 1 from jsonb_array_elements(p_options) option_row(value) where option_row.value ->> 'id' = p_correct_option_id) then raise exception 'The correct answer must match one listed option'; end if;

  loop
    insert into public.questions (
      content_key, revision, level, test_section_code, score_category_code, item_type_code,
      difficulty_estimate, prompt, options, stimulus, metadata, status, authored_by,
      source_type, source_reference, rights_notes
    ) values (
      p_content_key, revision_value, p_level, trim(p_test_section_code), trim(p_score_category_code), trim(p_item_type_code),
      p_difficulty_estimate, p_prompt, p_options, stimulus_value, metadata_value, 'draft', actor_id,
      p_source_type, nullif(trim(p_source_reference), ''), nullif(trim(p_rights_notes), '')
    )
    on conflict (content_key, revision) do nothing
    returning id into created_question_id;
    exit when created_question_id is not null;
    select coalesce(max(q.revision), 0) + 1 into revision_value from public.questions q where q.content_key = p_content_key;
  end loop;

  insert into public.question_answer_keys (question_id, correct_option_id, explanation, distractor_rationales)
  values (created_question_id, trim(p_correct_option_id), p_explanation, p_distractor_rationales);

  insert into public.admin_audit_events (actor_user_id, action, entity_type, entity_id, after_state)
  values (actor_id, 'question.draft_created', 'question', created_question_id, jsonb_build_object('status', 'draft', 'level', p_level, 'revision', revision_value, 'source_type', p_source_type));
  return created_question_id;
end;
$$;

revoke all on function public.create_question_draft(
  uuid, integer, public.jlpt_level, text, text, text, jsonb, jsonb, text, jsonb, jsonb, smallint, text, text, text, jsonb, jsonb
) from public, anon;
grant execute on function public.create_question_draft(
  uuid, integer, public.jlpt_level, text, text, text, jsonb, jsonb, text, jsonb, jsonb, smallint, text, text, text, jsonb, jsonb
) to authenticated;

drop function if exists public.update_question_draft(
  uuid, public.jlpt_level, text, text, text, jsonb, jsonb, text, jsonb, jsonb, smallint, text, text, text
);

create function public.update_question_draft(
  p_question_id uuid,
  p_level public.jlpt_level,
  p_test_section_code text,
  p_score_category_code text,
  p_item_type_code text,
  p_prompt jsonb,
  p_options jsonb,
  p_correct_option_id text,
  p_explanation jsonb,
  p_distractor_rationales jsonb,
  p_difficulty_estimate smallint,
  p_source_type text,
  p_source_reference text,
  p_rights_notes text,
  p_stimulus jsonb default null,
  p_metadata jsonb default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor_id uuid := (select auth.uid());
  question_row public.questions%rowtype;
  option_count integer;
  distinct_option_count integer;
  answer_update_count integer;
  actor_is_admin boolean;
begin
  if actor_id is null or not (select private.has_any_role(array['content_editor'::public.app_role, 'admin'::public.app_role])) then raise exception 'Content editor role required'; end if;
  if p_level is null then raise exception 'Choose a JLPT level'; end if;
  if length(trim(coalesce(p_test_section_code, ''))) not between 1 and 80 or length(trim(coalesce(p_score_category_code, ''))) not between 1 and 80 or length(trim(coalesce(p_item_type_code, ''))) not between 1 and 80 then raise exception 'Section, score category and item type are required'; end if;
  if p_prompt is null or jsonb_typeof(p_prompt) <> 'array' or jsonb_array_length(p_prompt) = 0 or pg_column_size(p_prompt) > 65536 then raise exception 'Prompt must be a non-empty content array under 64 KB'; end if;
  if p_options is null or jsonb_typeof(p_options) <> 'array' or jsonb_array_length(p_options) < 2 or jsonb_array_length(p_options) > 20 or pg_column_size(p_options) > 65536 then raise exception 'Options must be an array of 2 to 20 choices under 64 KB'; end if;
  if p_explanation is null or jsonb_typeof(p_explanation) <> 'object' or pg_column_size(p_explanation) > 16384 or p_distractor_rationales is null or jsonb_typeof(p_distractor_rationales) <> 'object' or pg_column_size(p_distractor_rationales) > 32768 then raise exception 'Explanation and option notes must be valid JSON objects'; end if;
  if p_stimulus is not null and (jsonb_typeof(p_stimulus) not in ('array', 'object') or pg_column_size(p_stimulus) > 65536) then raise exception 'Stimulus must be a JSON array or object under 64 KB'; end if;
  if p_metadata is not null and (jsonb_typeof(p_metadata) <> 'object' or pg_column_size(p_metadata) > 16384) then raise exception 'Question metadata must be a JSON object under 16 KB'; end if;
  if p_difficulty_estimate is not null and p_difficulty_estimate not between 1 and 5 then raise exception 'Difficulty must be between 1 and 5'; end if;
  if p_source_type is null or p_source_type not in ('original', 'licensed', 'public_domain', 'permission_granted', 'unconfirmed_reference') then raise exception 'Unsupported content source type'; end if;
  if length(coalesce(p_source_reference, '')) > 500 or length(coalesce(p_rights_notes, '')) > 2000 then raise exception 'Source reference or rights notes exceed the allowed length'; end if;
  if p_source_type <> 'original' and (length(trim(coalesce(p_source_reference, ''))) = 0 or length(trim(coalesce(p_rights_notes, ''))) = 0) then raise exception 'Third-party or unconfirmed source content needs a source reference and rights notes'; end if;

  select count(*), count(distinct option_row.value ->> 'id') into option_count, distinct_option_count from jsonb_array_elements(p_options) option_row(value);
  if option_count <> distinct_option_count or exists (select 1 from jsonb_array_elements(p_options) option_row(value) where length(trim(coalesce(option_row.value ->> 'id', ''))) = 0) then raise exception 'Each answer option must have a unique non-empty ID'; end if;
  if nullif(trim(coalesce(p_correct_option_id, '')), '') is null or not exists (select 1 from jsonb_array_elements(p_options) option_row(value) where option_row.value ->> 'id' = p_correct_option_id) then raise exception 'The correct answer must match one listed option'; end if;

  actor_is_admin := (select private.has_role('admin'::public.app_role));
  select * into question_row from public.questions where id = p_question_id for update;
  if not found or question_row.status <> 'draft' or (question_row.authored_by <> actor_id and not actor_is_admin) then raise exception 'Only the author or an administrator may update this draft'; end if;

  update public.questions
  set level = p_level,
      test_section_code = trim(p_test_section_code),
      score_category_code = trim(p_score_category_code),
      item_type_code = trim(p_item_type_code),
      prompt = p_prompt,
      options = p_options,
      stimulus = case when p_stimulus is null then null when p_stimulus = '[]'::jsonb then null else p_stimulus end,
      metadata = coalesce(p_metadata, question_row.metadata, '{}'::jsonb),
      difficulty_estimate = p_difficulty_estimate,
      source_type = p_source_type,
      source_reference = nullif(trim(p_source_reference), ''),
      rights_notes = nullif(trim(p_rights_notes), '')
  where id = p_question_id;

  update public.question_answer_keys
  set correct_option_id = trim(p_correct_option_id),
      explanation = p_explanation,
      distractor_rationales = p_distractor_rationales
  where question_id = p_question_id;
  get diagnostics answer_update_count = row_count;
  if answer_update_count <> 1 then raise exception 'The draft answer key is unavailable'; end if;

  insert into public.admin_audit_events (actor_user_id, action, entity_type, entity_id, before_state, after_state)
  values (actor_id, 'question.draft_updated', 'question', p_question_id,
    jsonb_build_object('status', 'draft', 'revision', question_row.revision, 'source_type', question_row.source_type),
    jsonb_build_object('status', 'draft', 'revision', question_row.revision, 'source_type', p_source_type));
  return jsonb_build_object('id', p_question_id, 'updated', true, 'status', 'draft');
end;
$$;

revoke all on function public.update_question_draft(
  uuid, public.jlpt_level, text, text, text, jsonb, jsonb, text, jsonb, jsonb, smallint, text, text, text, jsonb, jsonb
) from public, anon;
grant execute on function public.update_question_draft(
  uuid, public.jlpt_level, text, text, text, jsonb, jsonb, text, jsonb, jsonb, smallint, text, text, text, jsonb, jsonb
) to authenticated;

create or replace function public.create_question_revision_draft(p_question_id uuid, p_duplicate boolean default false)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor_id uuid := (select auth.uid());
  source_row public.questions%rowtype;
  source_answer public.question_answer_keys%rowtype;
  next_key uuid;
  next_revision integer;
  draft_id uuid;
  copied_assets integer;
begin
  if actor_id is null or not (select private.has_any_role(array['content_editor'::public.app_role, 'admin'::public.app_role])) then raise exception 'Content editor role required'; end if;
  select q.* into source_row from public.questions q where q.id = p_question_id for update;
  if not found then raise exception 'Question revision not found'; end if;
  if source_row.authored_by <> actor_id and not (select private.has_role('admin'::public.app_role)) then raise exception 'Only the author or an administrator can branch this question'; end if;
  select ak.* into source_answer from public.question_answer_keys ak where ak.question_id = p_question_id;
  if not found then raise exception 'Question answer key not found'; end if;
  if coalesce(p_duplicate, false) then
    next_key := gen_random_uuid(); next_revision := 1;
  else
    perform q.id from public.questions q where q.content_key = source_row.content_key for update;
    select coalesce(max(q.revision), 0) + 1 into next_revision from public.questions q where q.content_key = source_row.content_key;
    next_key := source_row.content_key;
  end if;
  insert into public.questions (
    content_key, revision, level, test_section_code, score_category_code, item_type_code,
    difficulty_estimate, stimulus_group_id, stimulus, metadata, prompt, options, status,
    authored_by, source_type, source_reference, rights_notes
  ) values (
    next_key, next_revision, source_row.level, source_row.test_section_code, source_row.score_category_code, source_row.item_type_code,
    source_row.difficulty_estimate, source_row.stimulus_group_id, source_row.stimulus, source_row.metadata,
    source_row.prompt, source_row.options, 'draft', actor_id, source_row.source_type, source_row.source_reference, source_row.rights_notes
  ) returning id into draft_id;
  insert into public.question_answer_keys (question_id, correct_option_id, explanation, distractor_rationales)
  values (draft_id, source_answer.correct_option_id, source_answer.explanation, source_answer.distractor_rationales);
  insert into public.question_tags (question_id, tag_id)
  select draft_id, qt.tag_id from public.question_tags qt where qt.question_id = p_question_id;
  insert into public.question_assets (question_id, asset_id, purpose)
  select draft_id, qa.asset_id, qa.purpose from public.question_assets qa join public.content_assets ca on ca.id = qa.asset_id
  where qa.question_id = p_question_id and ca.status <> 'retired'
  on conflict (question_id, asset_id, purpose) do nothing;
  get diagnostics copied_assets = row_count;
  insert into public.admin_audit_events (actor_user_id, action, entity_type, entity_id, before_state, after_state)
  values (actor_id, case when coalesce(p_duplicate, false) then 'question.duplicated_as_draft' else 'question.revision_created' end, 'question', draft_id,
    jsonb_build_object('source_question_id', p_question_id, 'source_revision', source_row.revision),
    jsonb_build_object('content_key', next_key, 'revision', next_revision, 'status', 'draft', 'copied_media_links', copied_assets));
  return draft_id;
end;
$$;

revoke all on function public.create_question_revision_draft(uuid, boolean) from public, anon;
grant execute on function public.create_question_revision_draft(uuid, boolean) to authenticated;

create or replace function public.create_question_drafts_batch(p_questions jsonb)
returns uuid[]
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor_id uuid := (select auth.uid());
  item jsonb;
  question_data jsonb;
  answer_data jsonb;
  raw_tags jsonb;
  tag_values text[];
  created_ids uuid[] := array[]::uuid[];
  created_question_id uuid;
  imported_count integer;
begin
  if actor_id is null or not (select private.has_any_role(array['content_editor'::public.app_role, 'admin'::public.app_role])) then
    raise exception 'Content editor role required';
  end if;
  if p_questions is null or jsonb_typeof(p_questions) <> 'array' then
    raise exception 'Import payload must be an array of questions';
  end if;
  imported_count := jsonb_array_length(p_questions);
  if imported_count < 1 or imported_count > 100 then
    raise exception 'Import between 1 and 100 questions at a time';
  end if;

  for item in select value from jsonb_array_elements(p_questions)
  loop
    question_data := coalesce(item -> 'question', item);
    answer_data := item -> 'answer_key';
    if answer_data is null or jsonb_typeof(question_data) <> 'object' then
      raise exception 'Each item needs a question object and answer_key object';
    end if;

    created_question_id := public.create_question_draft(
      nullif(question_data ->> 'content_key', '')::uuid,
      coalesce(nullif(question_data ->> 'revision', '')::integer, 1),
      (question_data ->> 'level')::public.jlpt_level,
      question_data ->> 'test_section_code',
      question_data ->> 'score_category_code',
      question_data ->> 'item_type_code',
      question_data -> 'prompt',
      question_data -> 'options',
      answer_data ->> 'correct_option_id',
      answer_data -> 'explanation',
      coalesce(answer_data -> 'distractor_rationales', answer_data -> 'option_explanations', '{}'::jsonb),
      nullif(question_data ->> 'difficulty_estimate', '')::smallint,
      coalesce(item ->> 'source_type', 'original'),
      item ->> 'source_reference',
      item ->> 'rights_notes',
      coalesce(question_data -> 'stimulus', item -> 'stimulus'),
      coalesce(question_data -> 'metadata', item -> 'metadata', '{}'::jsonb)
    );

    raw_tags := coalesce(item -> 'tags', question_data -> 'tags');
    if raw_tags is not null and jsonb_typeof(raw_tags) = 'array' and jsonb_array_length(raw_tags) > 0 then
      select array_agg(tag.value order by tag.ordinality) into tag_values
      from jsonb_array_elements_text(raw_tags) with ordinality tag(value, ordinality);
      perform public.set_question_draft_skill_tags(created_question_id, tag_values);
    end if;

    created_ids := array_append(created_ids, created_question_id);
  end loop;

  insert into public.admin_audit_events (actor_user_id, action, entity_type, after_state)
  values (actor_id, 'question.batch_imported', 'question_batch',
    jsonb_build_object('count', imported_count, 'question_ids', to_jsonb(created_ids), 'status', 'draft'));
  return created_ids;
end;
$$;

revoke all on function public.create_question_drafts_batch(jsonb) from public, anon;
grant execute on function public.create_question_drafts_batch(jsonb) to authenticated;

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
      coalesce(answer_data -> 'distractor_rationales', answer_data -> 'option_explanations', '{}'::jsonb),
      nullif(question_data ->> 'difficulty_estimate', '')::smallint,
      coalesce(item ->> 'source_type', 'original'),
      item ->> 'source_reference',
      item ->> 'rights_notes',
      coalesce(question_data -> 'stimulus', item -> 'stimulus'),
      coalesce(question_data -> 'metadata', item -> 'metadata', '{}'::jsonb)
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

revoke all on function public.create_question_set_with_questions(text, public.jlpt_level, uuid, text, jsonb, jsonb, boolean) from public, anon;
grant execute on function public.create_question_set_with_questions(text, public.jlpt_level, uuid, text, jsonb, jsonb, boolean) to authenticated;

drop function if exists public.get_question_review_queue();

create function public.get_question_review_queue()
returns table (
  id uuid,
  level public.jlpt_level,
  test_section_code text,
  score_category_code text,
  item_type_code text,
  stimulus jsonb,
  metadata jsonb,
  prompt jsonb,
  options jsonb,
  correct_option_id text,
  explanation jsonb,
  distractor_rationales jsonb,
  source_type text,
  source_reference text,
  rights_notes text,
  authored_by uuid,
  created_at timestamptz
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
  select q.id, q.level, q.test_section_code, q.score_category_code, q.item_type_code,
    coalesce(pg.content, q.stimulus), coalesce(q.metadata, '{}'::jsonb),
    q.prompt, q.options, ak.correct_option_id, ak.explanation, ak.distractor_rationales,
    q.source_type, q.source_reference, q.rights_notes, q.authored_by, q.created_at
  from public.questions q
  join public.question_answer_keys ak on ak.question_id = q.id
  left join public.passage_groups pg on pg.id = q.stimulus_group_id
  where q.status = 'needs_review'
  order by q.created_at asc;
end;
$$;

revoke all on function public.get_question_review_queue() from public, anon;
grant execute on function public.get_question_review_queue() to authenticated;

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
    'source_files', coalesce((select jsonb_agg(jsonb_build_object('id', f.id, 'file_name', f.file_name, 'media_type', f.media_type, 'file_size_bytes', f.file_size_bytes, 'document_role', f.document_role, 'section_code', f.section_code, 'storage_path', f.storage_path, 'created_at', f.created_at) order by f.created_at, f.file_name)
      from public.demo_source_packet_files f where f.source_packet_id = set_row.source_packet_id and f.archived_at is null), '[]'::jsonb),
    'items', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', q.id, 'position', si.position, 'part_label', si.part_label, 'level', q.level,
        'test_section_code', q.test_section_code, 'score_category_code', q.score_category_code,
        'item_type_code', q.item_type_code, 'difficulty_estimate', q.difficulty_estimate,
        'stimulus', coalesce(pg.content, q.stimulus), 'metadata', coalesce(q.metadata, '{}'::jsonb),
        'prompt', q.prompt, 'options', q.options, 'status', q.status, 'authored_by', q.authored_by,
        'created_at', q.created_at, 'source_type', q.source_type, 'source_reference', q.source_reference,
        'rights_notes', q.rights_notes,
        'answer_key', (select jsonb_build_object('correct_option_id', ak.correct_option_id, 'explanation', ak.explanation, 'distractor_rationales', ak.distractor_rationales) from public.question_answer_keys ak where ak.question_id = q.id),
        'tags', coalesce((select jsonb_agg(t.slug order by t.slug) from public.question_tags qt join public.tags t on t.id = qt.tag_id where qt.question_id = q.id), '[]'::jsonb),
        'assets', coalesce((select jsonb_agg(jsonb_build_object(
            'id', ca.id, 'file_name', ca.file_name, 'media_type', ca.media_type, 'status', ca.status, 'purpose', qa.purpose,
            'duration_seconds', ca.duration_seconds, 'file_size_bytes', ca.file_size_bytes, 'storage_path', ca.storage_path,
            'uploaded_by', ca.uploaded_by, 'created_at', ca.created_at, 'processing_status', ca.processing_status,
            'questions', coalesce((select jsonb_agg(jsonb_build_object('id', q2.id, 'level', q2.level::text, 'section', q2.test_section_code, 'status', q2.status::text, 'authored_by', q2.authored_by, 'purpose', qa2.purpose) order by q2.created_at, q2.id)
              from public.question_assets qa2 join public.questions q2 on q2.id = qa2.question_id where qa2.asset_id = ca.id), '[]'::jsonb),
            'exams', coalesce((select jsonb_agg(jsonb_build_object('form_code', ef.form_code, 'status', ef.status::text) order by ef.created_at desc, ef.id)
              from public.question_assets qa3 join public.exam_form_items efi on efi.question_id = qa3.question_id
              join public.exam_forms ef on ef.id = efi.exam_form_id where qa3.asset_id = ca.id), '[]'::jsonb)
          ) order by ca.file_name)
          from public.question_assets qa join public.content_assets ca on ca.id = qa.asset_id where qa.question_id = q.id and ca.status <> 'retired'), '[]'::jsonb)
      ) order by si.position)
      from public.question_set_items si
      join public.questions q on q.id = si.question_id
      left join public.passage_groups pg on pg.id = q.stimulus_group_id
      where si.set_id = p_set_id
    ), '[]'::jsonb)
  );
end;
$$;

revoke all on function public.get_question_set_detail(uuid) from public, anon;
grant execute on function public.get_question_set_detail(uuid) to authenticated;

drop function if exists public.get_attempt_review(uuid);

create function public.get_attempt_review(p_attempt_id uuid)
returns table (
  question_id uuid,
  level public.jlpt_level,
  test_section_code text,
  score_category_code text,
  item_type_code text,
  stimulus jsonb,
  metadata jsonb,
  prompt jsonb,
  options jsonb,
  selected_option_id text,
  correct_option_id text,
  explanation jsonb,
  distractor_rationales jsonb,
  assets jsonb
)
language sql
stable
security definer
set search_path = ''
as $$
  select
    q.id,
    q.level,
    q.test_section_code,
    q.score_category_code,
    q.item_type_code,
    coalesce(pg.content, q.stimulus),
    coalesce(q.metadata, '{}'::jsonb),
    q.prompt,
    q.options,
    aa.selected_option_id,
    ak.correct_option_id,
    ak.explanation,
    ak.distractor_rationales,
    coalesce((
      select jsonb_agg(jsonb_build_object(
        'storage_path', ca.storage_path,
        'media_type', ca.media_type,
        'purpose', qa.purpose
      ) order by ca.storage_path)
      from public.question_assets qa
      join public.content_assets ca on ca.id = qa.asset_id
      where qa.question_id = q.id
        and ca.status in ('approved'::public.content_status, 'eligible_for_exam'::public.content_status)
    ), '[]'::jsonb)
  from public.exam_attempts a
  join public.exam_form_items fi on fi.exam_form_id = a.exam_form_id
  join public.questions q on q.id = fi.question_id
  left join public.passage_groups pg on pg.id = q.stimulus_group_id
  join public.question_answer_keys ak on ak.question_id = q.id
  left join public.attempt_answers aa on aa.attempt_id = a.id and aa.question_id = q.id
  where a.id = p_attempt_id
    and a.user_id = (select auth.uid())
    and a.status in ('submitted'::public.attempt_status, 'expired'::public.attempt_status)
  order by fi.position;
$$;

revoke all on function public.get_attempt_review(uuid) from public, anon;
grant execute on function public.get_attempt_review(uuid) to authenticated;

drop function if exists public.get_targeted_practice_review(uuid);

create function public.get_targeted_practice_review(p_session_id uuid)
returns table (
  question_id uuid,
  item_position smallint,
  item_type_code text,
  stimulus jsonb,
  metadata jsonb,
  prompt jsonb,
  options jsonb,
  selected_option_id text,
  correct_option_id text,
  explanation jsonb,
  distractor_rationales jsonb,
  is_correct boolean
)
language sql
stable
security definer
set search_path = ''
as $$
  select q.id, psi.position, q.item_type_code,
    coalesce(pg.content, q.stimulus), coalesce(q.metadata, '{}'::jsonb),
    q.prompt, q.options,
    psi.selected_option_id, ak.correct_option_id, ak.explanation,
    ak.distractor_rationales,
    (psi.selected_option_id is not null and psi.selected_option_id = ak.correct_option_id)
  from public.practice_sessions s
  join public.practice_session_items psi on psi.session_id = s.id
  join public.questions q on q.id = psi.question_id
  left join public.passage_groups pg on pg.id = q.stimulus_group_id
  join public.question_answer_keys ak on ak.question_id = q.id
  where s.id = p_session_id and s.user_id = (select auth.uid()) and s.status = 'submitted'
  order by psi.position;
$$;

revoke all on function public.get_targeted_practice_review(uuid) from public, anon;
grant execute on function public.get_targeted_practice_review(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 2. Single-level premium purchase & entitlement enforcement
-- ---------------------------------------------------------------------------

alter table public.payment_submissions
  add column if not exists target_level public.jlpt_level;

alter table public.user_entitlements
  add column if not exists target_level public.jlpt_level;

update public.payment_submissions ps
set target_level = coalesce(
      nullif(upper(ps.plan_snapshot ->> 'target_level'), '')::public.jlpt_level,
      nullif(upper(pl.features ->> 'allowed_level'), '')::public.jlpt_level,
      (select p.target_level from public.profiles p where p.user_id = ps.user_id),
      'N5'::public.jlpt_level
    ),
    plan_snapshot = ps.plan_snapshot || jsonb_build_object(
      'target_level',
      coalesce(
        nullif(upper(ps.plan_snapshot ->> 'target_level'), ''),
        nullif(upper(pl.features ->> 'allowed_level'), ''),
        (select p.target_level::text from public.profiles p where p.user_id = ps.user_id),
        'N5'
      )
    )
from public.plans pl
where pl.id = ps.plan_id
  and ps.target_level is null;

update public.user_entitlements ue
set target_level = coalesce(
      ps.target_level,
      nullif(upper(ps.plan_snapshot ->> 'target_level'), '')::public.jlpt_level,
      nullif(upper(pl.features ->> 'allowed_level'), '')::public.jlpt_level,
      (select p.target_level from public.profiles p where p.user_id = ue.user_id),
      'N5'::public.jlpt_level
    )
from public.plans pl
left join public.payment_submissions ps on ps.plan_id = pl.id
where pl.id = ue.plan_id
  and ue.target_level is null
  and (ue.source_payment_submission_id is null or ps.id = ue.source_payment_submission_id);

update public.user_entitlements ue
set target_level = coalesce(
      (select ps.target_level from public.payment_submissions ps where ps.id = ue.source_payment_submission_id),
      (select p.target_level from public.profiles p where p.user_id = ue.user_id),
      'N5'::public.jlpt_level
    )
where ue.target_level is null;

create index if not exists user_entitlements_user_level_status_idx
  on public.user_entitlements (user_id, target_level, status, ends_at);

-- Paid periods for one learner stack only within the SAME chosen JLPT level.
create or replace function private.serialize_paid_entitlement_window()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  previous_paid_end timestamptz;
  entitlement_duration interval;
  window_start timestamptz := clock_timestamp();
begin
  if new.status <> 'active' or new.source_payment_submission_id is null then
    return new;
  end if;

  if new.target_level is null then
    select coalesce(ps.target_level, 'N5'::public.jlpt_level) into new.target_level
    from public.payment_submissions ps
    where ps.id = new.source_payment_submission_id;
  end if;

  entitlement_duration := new.ends_at - new.starts_at;
  if entitlement_duration <= interval '0 seconds' then
    raise exception 'The paid entitlement duration must be positive';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(new.user_id::text || ':' || coalesce(new.target_level::text, 'N5'), 70419));

  select max(ue.ends_at) into previous_paid_end
  from public.user_entitlements ue
  where ue.user_id = new.user_id
    and ue.status = 'active'
    and ue.target_level = new.target_level
    and ue.ends_at > clock_timestamp();

  window_start := greatest(window_start, coalesce(previous_paid_end, window_start));
  new.starts_at := window_start;
  new.ends_at := window_start + entitlement_duration;
  return new;
end;
$$;

revoke all on function private.serialize_paid_entitlement_window() from public, anon, authenticated;

create or replace function public.start_exam_attempt_before_preparation(p_exam_form_id uuid, p_idempotency_key uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor_id uuid := (select auth.uid());
  form_row public.exam_forms%rowtype;
  existing_attempt public.exam_attempts%rowtype;
  new_attempt_id uuid;
  next_attempt_number integer;
  invalid_sections integer;
  total_duration_seconds bigint;
  start_time timestamptz := clock_timestamp();
begin
  if actor_id is null then raise exception 'Sign in before starting an exam'; end if;
  if p_idempotency_key is null then raise exception 'An idempotency key is required'; end if;

  perform pg_advisory_xact_lock(hashtextextended(actor_id::text, 0));

  select a.* into existing_attempt
  from public.exam_attempts a
  where a.user_id = actor_id and a.start_request_key = p_idempotency_key;
  if found then return existing_attempt.id; end if;

  select a.* into existing_attempt
  from public.exam_attempts a
  where a.user_id = actor_id and a.status = 'in_progress'
  order by a.created_at desc limit 1
  for update;
  if found then
    if existing_attempt.exam_form_id = p_exam_form_id then return existing_attempt.id; end if;
    raise exception 'Finish or submit your active exam before starting another';
  end if;

  select f.* into form_row
  from public.exam_forms f
  where f.id = p_exam_form_id and f.status = 'published' and f.is_frozen;
  if not found then raise exception 'This exam is not published'; end if;
  if not exists (
    select 1 from public.exam_blueprints b
    where b.id = form_row.blueprint_id
      and b.level = form_row.level
      and b.status in ('approved', 'eligible_for_exam')
  ) then
    raise exception 'The exam form must use an approved blueprint for the same JLPT level';
  end if;

  if form_row.access_tier = 'premium' and not exists (
    select 1
    from public.user_entitlements ue
    join public.plans p on p.id = ue.plan_id
    where ue.user_id = actor_id
      and ue.status = 'active'
      and ue.target_level = form_row.level
      and ue.starts_at <= start_time
      and ue.ends_at > start_time
      and p.features ->> 'published_full_mocks' = 'true'
  ) then
    raise exception 'Premium access for % is required for this exam', form_row.level;
  end if;

  if exists (
    with required_slots as (
      select bs.test_section_code, bs.score_category_code, bs.item_type_code,
        sum(bs.question_quota)::integer as question_quota
      from public.blueprint_slots bs
      where bs.blueprint_id = form_row.blueprint_id
      group by bs.test_section_code, bs.score_category_code, bs.item_type_code
    ), actual_slots as (
      select q.test_section_code, q.score_category_code, q.item_type_code, count(*)::integer as item_count
      from public.exam_form_items fi
      join public.questions q on q.id = fi.question_id
      where fi.exam_form_id = p_exam_form_id
      group by q.test_section_code, q.score_category_code, q.item_type_code
    )
    select 1 from required_slots required
    left join actual_slots actual using (test_section_code, score_category_code, item_type_code)
    where coalesce(actual.item_count, 0) <> required.question_quota
  ) or exists (
    select 1 from public.exam_form_items fi
    join public.questions q on q.id = fi.question_id
    where fi.exam_form_id = p_exam_form_id
      and (q.level <> form_row.level or not exists (
        select 1 from public.blueprint_slots bs
        where bs.blueprint_id = form_row.blueprint_id
          and bs.test_section_code = q.test_section_code
          and bs.score_category_code = q.score_category_code
          and bs.item_type_code = q.item_type_code
      ))
  ) then
    raise exception 'The published exam must match the blueprint question quotas and JLPT level';
  end if;

  if exists (
    select 1 from public.exam_form_items fi
    join public.questions q on q.id = fi.question_id
    left join public.question_answer_keys ak on ak.question_id = q.id
    where fi.exam_form_id = p_exam_form_id
      and (ak.question_id is null or not exists (
        select 1 from jsonb_array_elements(q.options) opt
        where opt.value ->> 'id' = ak.correct_option_id
      ))
  ) then
    raise exception 'Every exam question needs a valid reviewed answer key';
  end if;

  if exists (
    select 1
    from public.blueprint_slots bs
    cross join lateral unnest(bs.required_asset_types) as required(asset_type)
    join public.exam_form_items fi on fi.exam_form_id = p_exam_form_id
    join public.questions q on q.id = fi.question_id
      and q.test_section_code = bs.test_section_code
      and q.score_category_code = bs.score_category_code
      and q.item_type_code = bs.item_type_code
    where bs.blueprint_id = form_row.blueprint_id
      and not exists (
        select 1
        from public.question_assets qa
        join public.content_assets ca on ca.id = qa.asset_id
        where qa.question_id = q.id
          and ca.status in ('approved', 'eligible_for_exam')
          and (
            lower(ca.media_type) = lower(required.asset_type)
            or split_part(lower(ca.media_type), '/', 1) = lower(required.asset_type)
          )
      )
  ) then
    raise exception 'A required exam question image or audio asset is missing';
  end if;

  select count(*) into invalid_sections
  from (
    select bs.test_section_code,
      min(bs.section_duration_seconds) as minimum_duration,
      max(bs.section_duration_seconds) as maximum_duration
    from public.blueprint_slots bs
    where bs.blueprint_id = form_row.blueprint_id
    group by bs.test_section_code
  ) sections
  where sections.minimum_duration <= 0 or sections.minimum_duration <> sections.maximum_duration;
  if invalid_sections > 0 then
    raise exception 'Each exam section must have one consistent positive duration';
  end if;

  select sum(section_duration_seconds)::bigint into total_duration_seconds
  from (
    select max(bs.section_duration_seconds) as section_duration_seconds
    from public.blueprint_slots bs
    where bs.blueprint_id = form_row.blueprint_id
    group by bs.test_section_code
  ) durations;
  if coalesce(total_duration_seconds, 0) <= 0 then raise exception 'The exam has no valid section timing'; end if;

  select coalesce(max(a.attempt_number), 0) + 1 into next_attempt_number
  from public.exam_attempts a
  where a.user_id = actor_id and a.exam_form_id = p_exam_form_id;

  insert into public.exam_attempts (
    user_id, exam_form_id, level, status, attempt_number,
    started_at, deadline_at, start_request_key
  ) values (
    actor_id, p_exam_form_id, form_row.level, 'in_progress', next_attempt_number,
    start_time, start_time + (total_duration_seconds * interval '1 second'), p_idempotency_key
  ) returning id into new_attempt_id;

  insert into public.attempt_sections (attempt_id, section_code, section_order, status, duration_seconds, started_at, deadline_at)
  select new_attempt_id, section_code, section_order,
    case when section_order = 1 then 'active'::public.section_status else 'locked'::public.section_status end,
    duration_seconds,
    case when section_order = 1 then start_time else null end,
    case when section_order = 1 then start_time + (duration_seconds * interval '1 second') else null end
  from (
    select bs.test_section_code as section_code,
      row_number() over (order by min(bs.slot_order))::integer as section_order,
      max(bs.section_duration_seconds) as duration_seconds
    from public.blueprint_slots bs
    where bs.blueprint_id = form_row.blueprint_id
    group by bs.test_section_code
  ) section_rows
  order by section_order;

  return new_attempt_id;
end;
$$;

revoke all on function public.start_exam_attempt_before_preparation(uuid, uuid) from public, anon, authenticated;

drop function if exists public.create_payment_request(
  uuid, text, text, text, text, timestamptz, text, boolean, uuid
);

create function public.create_payment_request(
  p_plan_id uuid,
  p_sender_name text,
  p_sender_number text,
  p_transaction_id text,
  p_reference_number text,
  p_payment_at timestamptz,
  p_request_note text,
  p_terms_confirmed boolean,
  p_idempotency_key uuid,
  p_target_level public.jlpt_level default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor_id uuid := (select auth.uid());
  settings_row public.manual_payment_settings%rowtype;
  plan_row public.plans%rowtype;
  existing_id uuid;
  payment_id uuid;
  name_value text := trim(coalesce(p_sender_name, ''));
  sender_value text := trim(coalesce(p_sender_number, ''));
  transaction_value text := upper(regexp_replace(trim(coalesce(p_transaction_id, '')), '[[:space:]]+', '', 'g'));
  reference_value text := nullif(trim(coalesce(p_reference_number, '')), '');
  note_value text := nullif(trim(coalesce(p_request_note, '')), '');
  plan_allowed_level text;
  resolved_level public.jlpt_level;
  ui_language_value text;
begin
  if actor_id is null then raise exception 'Sign in before submitting a payment request'; end if;
  if p_idempotency_key is null then raise exception 'A request key is required'; end if;

  perform pg_advisory_xact_lock(hashtext(actor_id::text));
  select ps.id into existing_id
  from public.payment_submissions ps
  where ps.user_id = actor_id and ps.idempotency_key = p_idempotency_key;
  if existing_id is not null then return existing_id; end if;

  select * into settings_row from public.manual_payment_settings where id = 1;
  if not found or not settings_row.is_enabled then raise exception 'Payment checkout is not available'; end if;
  if p_terms_confirmed is distinct from true then raise exception 'Confirm that the payment details are accurate'; end if;
  if char_length(name_value) not between 2 and 120 then raise exception 'Sender name must be between 2 and 120 characters'; end if;
  if char_length(sender_value) not between 6 and 32 or sender_value !~ '^[+0-9 -]+$' then raise exception 'Enter a valid sender bKash number'; end if;
  if char_length(transaction_value) not between 4 and 80 or transaction_value !~ '^[A-Z0-9_-]+$' then raise exception 'Enter a valid transaction ID'; end if;
  if settings_row.reference_required and (reference_value is null or char_length(reference_value) not between 1 and 120) then
    raise exception 'Enter the required payment reference';
  end if;
  if reference_value is not null and char_length(reference_value) > 120 then raise exception 'Payment reference must be at most 120 characters'; end if;
  if note_value is not null and char_length(note_value) > 500 then raise exception 'Note must be at most 500 characters'; end if;
  if p_payment_at is null then raise exception 'Payment date is required'; end if;
  if p_payment_at > now() + interval '10 minutes' then raise exception 'Payment date and time cannot be in the future'; end if;

  select * into plan_row from public.plans where id = p_plan_id for share;
  if not found or not plan_row.is_active or plan_row.price <= 0 or plan_row.currency <> 'BDT' then
    raise exception 'This plan is not available for purchase';
  end if;

  plan_allowed_level := nullif(upper(trim(coalesce(plan_row.features ->> 'allowed_level', ''))), '');
  if plan_allowed_level is not null and plan_allowed_level not in ('N1', 'N2', 'N3', 'N4', 'N5') then
    plan_allowed_level := null;
  end if;

  if p_target_level is not null then
    if plan_allowed_level is not null and p_target_level::text <> plan_allowed_level then
      raise exception 'This plan is restricted to JLPT %', plan_allowed_level;
    end if;
    resolved_level := p_target_level;
  else
    select coalesce(
      plan_allowed_level::public.jlpt_level,
      (select p.target_level from public.profiles p where p.user_id = actor_id),
      'N5'::public.jlpt_level
    ) into resolved_level;
  end if;

  if exists (
    select 1 from public.payment_submissions ps
    where ps.user_id = actor_id and ps.cancelled_at is null and ps.status in ('pending', 'needs_review')
  ) then raise exception 'Resolve or cancel the existing payment request before submitting another'; end if;
  if exists (
    select 1 from public.payment_submissions ps
    where ps.provider = settings_row.provider and upper(ps.transaction_reference) = transaction_value
  ) then raise exception 'This transaction ID has already been submitted'; end if;

  insert into public.payment_submissions (
    user_id, plan_id, target_level, provider, payment_method, amount, currency, expected_amount_snapshot,
    sender_name, sender_identifier, transaction_reference, reference_number, payment_at,
    plan_snapshot, request_note, terms_confirmed_at, idempotency_key, status
  ) values (
    actor_id, plan_row.id, resolved_level, settings_row.provider, settings_row.payment_method, plan_row.price, plan_row.currency, plan_row.price,
    name_value, sender_value, transaction_value, reference_value, p_payment_at,
    jsonb_build_object(
      'code', plan_row.code,
      'name', plan_row.name,
      'name_bn', plan_row.name_bn,
      'duration_days', plan_row.duration_days,
      'price', plan_row.price,
      'currency', plan_row.currency,
      'target_level', resolved_level::text,
      'features', plan_row.features
    ),
    note_value, now(), p_idempotency_key, 'pending'
  ) returning id into payment_id;

  insert into public.payment_audit_events (payment_submission_id, actor_user_id, action, after_state)
  values (
    payment_id,
    actor_id,
    'payment_request.submitted',
    jsonb_build_object(
      'status', 'pending',
      'plan_code', plan_row.code,
      'target_level', resolved_level::text,
      'amount', plan_row.price,
      'currency', plan_row.currency
    )
  );

  select coalesce(p.ui_language, 'en') into ui_language_value from public.profiles p where p.user_id = actor_id;
  insert into public.notifications (user_id, notification_type, title, body, href)
  values (
    actor_id,
    'payment_submitted',
    case when ui_language_value = 'bn' then 'পেমেন্টের অনুরোধ পাওয়া গেছে' else 'Payment request received' end,
    case when ui_language_value = 'bn'
      then 'JLPT ' || resolved_level::text || ' প্রিমিয়াম প্রবেশাধিকারের জন্য আপনার পেমেন্ট অনুরোধ যাচাইয়ের অপেক্ষায় আছে।'
      else 'Your payment request for JLPT ' || resolved_level::text || ' premium access is waiting for verification.' end,
    '/payments'
  );

  return payment_id;
end;
$$;

revoke all on function public.create_payment_request(uuid, text, text, text, text, timestamptz, text, boolean, uuid, public.jlpt_level) from public, anon;
grant execute on function public.create_payment_request(uuid, text, text, text, text, timestamptz, text, boolean, uuid, public.jlpt_level) to authenticated;

create or replace function public.get_own_payment_request_confirmation(p_payment_submission_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'id', ps.id,
    'amount', ps.amount,
    'currency', ps.currency,
    'target_level', coalesce(ps.target_level::text, ps.plan_snapshot ->> 'target_level', 'N5'),
    'transaction_reference', ps.transaction_reference,
    'plan_snapshot', ps.plan_snapshot
  )
  from public.payment_submissions ps
  where ps.id = p_payment_submission_id
    and ps.user_id = (select auth.uid());
$$;

revoke all on function public.get_own_payment_request_confirmation(uuid) from public, anon;
grant execute on function public.get_own_payment_request_confirmation(uuid) to authenticated;

create or replace function public.review_payment_request(
  p_payment_submission_id uuid,
  p_action text,
  p_internal_note text,
  p_rejection_category text default null,
  p_student_message_en text default null,
  p_student_message_bn text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor_id uuid := (select auth.uid());
  payment_row public.payment_submissions%rowtype;
  new_status public.payment_status;
  action_value text := lower(trim(coalesce(p_action, '')));
  internal_note_value text := trim(coalesce(p_internal_note, ''));
  student_message_en_value text := trim(coalesce(p_student_message_en, ''));
  student_message_bn_value text := trim(coalesce(p_student_message_bn, ''));
  plan_duration integer;
  resolved_level public.jlpt_level;
  starts_at_value timestamptz;
  ends_at_value timestamptz;
  entitlement_id uuid;
  ui_language_value text;
  before_json jsonb;
  after_json jsonb;
begin
  if actor_id is null or not (select private.has_any_role(array['admin'::public.app_role, 'payment_reviewer'::public.app_role])) then
    raise exception 'Payment review access is required';
  end if;
  if action_value not in ('under_review', 'return_to_pending', 'approve', 'reject', 'cancel') then raise exception 'Choose a valid review action'; end if;
  if char_length(internal_note_value) not between 5 and 1000 then raise exception 'Add an internal review note between 5 and 1000 characters'; end if;

  select * into payment_row from public.payment_submissions where id = p_payment_submission_id for update;
  if not found then raise exception 'Payment request is unavailable'; end if;
  if payment_row.user_id = actor_id then raise exception 'A reviewer cannot review their own payment request'; end if;

  if payment_row.cancelled_at is not null then
    if action_value = 'cancel' then return jsonb_build_object('id', payment_row.id, 'status', 'cancelled', 'idempotent', true); end if;
    raise exception 'This payment request is already cancelled';
  end if;
  if payment_row.status = 'verified' then
    if action_value = 'approve' then return jsonb_build_object('id', payment_row.id, 'status', 'verified', 'idempotent', true); end if;
    raise exception 'Verified payment requests cannot be changed';
  end if;
  if payment_row.status = 'rejected' then
    if action_value = 'reject' then return jsonb_build_object('id', payment_row.id, 'status', 'rejected', 'idempotent', true); end if;
    raise exception 'Rejected payment requests cannot be changed';
  end if;

  resolved_level := coalesce(
    payment_row.target_level,
    nullif(upper(payment_row.plan_snapshot ->> 'target_level'), '')::public.jlpt_level,
    'N5'::public.jlpt_level
  );

  if action_value = 'under_review' then
    if payment_row.status = 'needs_review' then return jsonb_build_object('id', payment_row.id, 'status', 'needs_review', 'idempotent', true); end if;
    if payment_row.status <> 'pending' then raise exception 'Only pending requests can enter review'; end if;
    new_status := 'needs_review';
  elsif action_value = 'return_to_pending' then
    if payment_row.status <> 'needs_review' or payment_row.cancellation_requested_at is not null then raise exception 'This request cannot return to pending'; end if;
    new_status := 'pending';
  elsif action_value = 'approve' then
    if payment_row.status not in ('pending', 'needs_review') then raise exception 'This request is not eligible for approval'; end if;
    if payment_row.transaction_reference is null then raise exception 'A transaction ID is required before approval'; end if;
    if payment_row.amount <> coalesce(payment_row.expected_amount_snapshot, (payment_row.plan_snapshot ->> 'price')::numeric) then raise exception 'Submitted amount does not match the saved plan price'; end if;
    if exists (
      select 1 from public.payment_submissions duplicate
      where duplicate.id <> payment_row.id and duplicate.provider = payment_row.provider
        and duplicate.transaction_reference = payment_row.transaction_reference
        and duplicate.status = 'verified'
    ) then raise exception 'This transaction ID was already verified on another request'; end if;
    plan_duration := (payment_row.plan_snapshot ->> 'duration_days')::integer;
    if plan_duration is null or plan_duration < 1 or plan_duration > 3650 then raise exception 'The saved plan snapshot is unavailable'; end if;

    select max(ue.ends_at) into starts_at_value
    from public.user_entitlements ue
    where ue.user_id = payment_row.user_id
      and ue.status = 'active'
      and ue.target_level = resolved_level
      and ue.ends_at > now();
    starts_at_value := coalesce(starts_at_value, now());
    ends_at_value := starts_at_value + make_interval(days => plan_duration);
    insert into public.user_entitlements (user_id, plan_id, target_level, status, starts_at, ends_at, source_payment_submission_id)
    values (payment_row.user_id, payment_row.plan_id, resolved_level, 'active', starts_at_value, ends_at_value, payment_row.id)
    returning id into entitlement_id;
    new_status := 'verified';
  elsif action_value = 'reject' then
    if payment_row.status not in ('pending', 'needs_review') then raise exception 'This request cannot be rejected'; end if;
    if p_rejection_category not in ('amount_mismatch', 'transaction_not_found', 'duplicate_transaction', 'recipient_mismatch', 'invalid_details', 'other') then raise exception 'Choose a rejection reason category'; end if;
    if char_length(student_message_en_value) not between 5 and 500 or char_length(student_message_bn_value) not between 5 and 500 then
      raise exception 'Provide a safe rejection explanation in English and Bangla';
    end if;
    new_status := 'rejected';
  elsif action_value = 'cancel' then
    if payment_row.cancellation_requested_at is null then raise exception 'A student cancellation request is required before closing this payment request'; end if;
    update public.payment_submissions
    set cancelled_at = now(), cancellation_resolution_note = internal_note_value,
        reviewed_by = actor_id, reviewed_at = now(), review_note = internal_note_value, updated_at = now()
    where id = payment_row.id;
    after_json := jsonb_build_object('status', 'cancelled', 'cancelled_at', now(), 'target_level', resolved_level::text);
    before_json := jsonb_build_object('status', payment_row.status::text, 'cancellation_requested_at', payment_row.cancellation_requested_at);
    insert into public.payment_audit_events (payment_submission_id, actor_user_id, action, before_state, after_state)
    values (payment_row.id, actor_id, 'payment_request.cancelled', before_json, after_json);
    insert into public.admin_audit_events (actor_user_id, action, entity_type, entity_id, before_state, after_state)
    values (actor_id, 'payment_request.cancelled', 'payment_submission', payment_row.id, before_json, after_json);
    select coalesce(p.ui_language, 'en') into ui_language_value from public.profiles p where p.user_id = payment_row.user_id;
    insert into public.notifications (user_id, notification_type, title, body, href)
    values (payment_row.user_id, 'generic',
      case when ui_language_value = 'bn' then 'পেমেন্টের অনুরোধ বাতিল হয়েছে' else 'Payment request cancelled' end,
      case when ui_language_value = 'bn' then 'আপনার অনুরোধ যাচাই করে বন্ধ করা হয়েছে।' else 'Your request was reviewed and closed.' end,
      '/payments');
    return jsonb_build_object('id', payment_row.id, 'status', 'cancelled', 'entitlement_id', null);
  end if;

  update public.payment_submissions
  set status = new_status,
      target_level = coalesce(target_level, resolved_level),
      reviewed_by = actor_id,
      reviewed_at = case when new_status in ('verified', 'rejected') then now() else reviewed_at end,
      review_note = internal_note_value,
      cancellation_requested_at = case when new_status = 'verified' then null else cancellation_requested_at end,
      cancellation_resolution_note = case when new_status = 'verified' and payment_row.cancellation_requested_at is not null then internal_note_value else cancellation_resolution_note end,
      rejection_category = case when new_status = 'rejected' then p_rejection_category else null end,
      student_message_en = case when new_status = 'rejected' then student_message_en_value else null end,
      student_message_bn = case when new_status = 'rejected' then student_message_bn_value else null end,
      updated_at = now()
  where id = payment_row.id;

  before_json := jsonb_build_object('status', payment_row.status::text, 'reviewed_at', payment_row.reviewed_at);
  after_json := jsonb_build_object('status', new_status::text, 'target_level', resolved_level::text,
    'reviewed_at', case when new_status in ('verified', 'rejected') then now() else null end,
    'rejection_category', case when new_status = 'rejected' then p_rejection_category else null end,
    'cancellation_request_resolved', new_status = 'verified' and payment_row.cancellation_requested_at is not null);
  insert into public.payment_audit_events (payment_submission_id, actor_user_id, action, before_state, after_state)
  values (payment_row.id, actor_id, 'payment_request.' || action_value, before_json, after_json);
  insert into public.admin_audit_events (actor_user_id, action, entity_type, entity_id, before_state, after_state)
  values (actor_id, 'payment_request.' || action_value, 'payment_submission', payment_row.id, before_json, after_json);

  if new_status in ('verified', 'rejected') then
    select coalesce(p.ui_language, 'en') into ui_language_value from public.profiles p where p.user_id = payment_row.user_id;
    if new_status = 'verified' then
      insert into public.notifications (user_id, notification_type, title, body, href)
      values (
        payment_row.user_id, 'payment_approved',
        case when ui_language_value = 'bn' then 'পেমেন্ট যাচাই হয়েছে' else 'Payment verified' end,
        case when ui_language_value = 'bn'
          then 'আপনার পেমেন্ট যাচাই হয়েছে এবং JLPT ' || resolved_level::text || ' প্রিমিয়াম প্রবেশাধিকার চালু হয়েছে। মেয়াদ দেখতে অ্যাকাউন্ট দেখুন।'
          else 'Your payment was verified for JLPT ' || resolved_level::text || ' premium access. Check your account for the access period.' end,
        '/subscription'
      );
    else
      insert into public.notifications (user_id, notification_type, title, body, href)
      values (
        payment_row.user_id, 'payment_rejected',
        case when ui_language_value = 'bn' then 'পেমেন্টে মনোযোগ প্রয়োজন' else 'Payment needs attention' end,
        case when ui_language_value = 'bn' then student_message_bn_value else student_message_en_value end,
        '/payments'
      );
    end if;
  end if;

  return jsonb_build_object('id', payment_row.id, 'status', new_status::text, 'target_level', resolved_level::text, 'entitlement_id', entitlement_id, 'idempotent', false);
end;
$$;

revoke all on function public.review_payment_request(uuid, text, text, text, text, text) from public, anon;
grant execute on function public.review_payment_request(uuid, text, text, text, text, text) to authenticated;

drop function if exists public.get_admin_payment_review_queue(text, date, date, text);

create function public.get_admin_payment_review_queue(
  p_status text default null,
  p_from_date date default null,
  p_to_date date default null,
  p_search text default null
)
returns table (
  id uuid,
  user_id uuid,
  learner_name text,
  learner_email text,
  plan_code text,
  plan_name text,
  plan_name_bn text,
  plan_duration_days integer,
  target_level public.jlpt_level,
  expected_amount numeric,
  amount numeric,
  currency text,
  status text,
  sender_number_masked text,
  transaction_reference text,
  submitted_at timestamptz,
  age_hours numeric,
  cancellation_requested_at timestamptz,
  cancelled_at timestamptz,
  reviewed_at timestamptz
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  actor_id uuid := (select auth.uid());
  search_value text := nullif(trim(coalesce(p_search, '')), '');
begin
  if actor_id is null or not (select private.has_any_role(array['admin'::public.app_role, 'payment_reviewer'::public.app_role])) then
    raise exception 'Payment review access is required';
  end if;
  if p_from_date is not null and p_to_date is not null and p_to_date < p_from_date then raise exception 'Choose a valid date range'; end if;
  if p_to_date is not null and p_from_date is null then raise exception 'Provide both dates for a date filter'; end if;
  if p_from_date is not null and p_to_date is null then raise exception 'Provide both dates for a date filter'; end if;
  if p_from_date is not null and p_to_date - p_from_date > 365 then raise exception 'Date filter cannot exceed 366 days'; end if;
  if p_status is not null and p_status not in ('pending', 'needs_review', 'verified', 'rejected', 'cancelled') then raise exception 'Choose a valid payment status'; end if;

  return query
  select
    ps.id,
    ps.user_id,
    coalesce(nullif(trim(pr.display_name), ''), nullif(au.raw_user_meta_data ->> 'full_name', ''), au.raw_user_meta_data ->> 'name'),
    au.email::text,
    coalesce(ps.plan_snapshot ->> 'code', pl.code),
    coalesce(ps.plan_snapshot ->> 'name', pl.name),
    coalesce(ps.plan_snapshot ->> 'name_bn', pl.name_bn),
    coalesce((ps.plan_snapshot ->> 'duration_days')::integer, pl.duration_days),
    coalesce(ps.target_level, nullif(upper(ps.plan_snapshot ->> 'target_level'), '')::public.jlpt_level, 'N5'::public.jlpt_level),
    coalesce(ps.expected_amount_snapshot, (ps.plan_snapshot ->> 'price')::numeric, pl.price),
    ps.amount,
    ps.currency,
    case when ps.cancelled_at is not null then 'cancelled' else ps.status::text end,
    case when ps.sender_identifier is null then null else '••••' || right(regexp_replace(ps.sender_identifier, '\D', '', 'g'), 4) end,
    ps.transaction_reference,
    ps.submitted_at,
    round(extract(epoch from (now() - ps.submitted_at)) / 3600.0, 1),
    ps.cancellation_requested_at,
    ps.cancelled_at,
    ps.reviewed_at
  from public.payment_submissions ps
  join public.plans pl on pl.id = ps.plan_id
  join auth.users au on au.id = ps.user_id
  left join public.profiles pr on pr.user_id = ps.user_id
  where (p_status is null or case when ps.cancelled_at is not null then 'cancelled' else ps.status::text end = p_status)
    and (p_from_date is null or (ps.submitted_at >= p_from_date::timestamp at time zone 'UTC' and ps.submitted_at < (p_to_date + 1)::timestamp at time zone 'UTC'))
    and (search_value is null or ps.id::text ilike '%' || search_value || '%'
      or ps.user_id::text ilike '%' || search_value || '%'
      or coalesce(au.email::text, '') ilike '%' || search_value || '%'
      or coalesce(ps.transaction_reference, '') ilike '%' || search_value || '%'
      or coalesce(pl.code, '') ilike '%' || search_value || '%'
      or coalesce(ps.target_level::text, '') ilike '%' || search_value || '%')
  order by case when ps.cancelled_at is not null then 4 when ps.status = 'pending' then 1 when ps.status = 'needs_review' then 2 when ps.status = 'verified' then 3 else 5 end,
    ps.submitted_at asc
  limit 500;
end;
$$;

revoke all on function public.get_admin_payment_review_queue(text, date, date, text) from public, anon;
grant execute on function public.get_admin_payment_review_queue(text, date, date, text) to authenticated;

create or replace function public.get_admin_payment_detail(
  p_payment_submission_id uuid,
  p_reveal_sender boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor_id uuid := (select auth.uid());
  payment_row public.payment_submissions%rowtype;
  profile_row public.profiles%rowtype;
  auth_row record;
  plan_row public.plans%rowtype;
  resolved_level public.jlpt_level;
  entitlement_json jsonb;
  audit_json jsonb;
  prior_count integer;
  sender_value text;
begin
  if actor_id is null or not (select private.has_any_role(array['admin'::public.app_role, 'payment_reviewer'::public.app_role])) then
    raise exception 'Payment review access is required';
  end if;
  select * into payment_row from public.payment_submissions where id = p_payment_submission_id;
  if not found then raise exception 'Payment request is unavailable'; end if;
  if payment_row.user_id = actor_id then raise exception 'A reviewer cannot review their own payment request'; end if;

  resolved_level := coalesce(payment_row.target_level, nullif(upper(payment_row.plan_snapshot ->> 'target_level'), '')::public.jlpt_level, 'N5'::public.jlpt_level);

  select * into profile_row from public.profiles where user_id = payment_row.user_id;
  select au.email::text as email, au.banned_until, au.created_at
    into auth_row from auth.users au where au.id = payment_row.user_id;
  select * into plan_row from public.plans where id = payment_row.plan_id;
  select jsonb_build_object('status', ue.status, 'target_level', ue.target_level, 'starts_at', ue.starts_at, 'ends_at', ue.ends_at, 'plan_id', ue.plan_id)
    into entitlement_json
  from public.user_entitlements ue
  where ue.user_id = payment_row.user_id and ue.status = 'active' and ue.target_level = resolved_level
  order by ue.ends_at desc limit 1;
  select count(*)::integer into prior_count
  from public.payment_submissions previous
  where previous.user_id = payment_row.user_id and previous.id <> payment_row.id;
  select coalesce(jsonb_agg(jsonb_build_object('action', pae.action, 'actor_user_id', pae.actor_user_id, 'created_at', pae.created_at, 'after_state', pae.after_state) order by pae.created_at), '[]'::jsonb)
    into audit_json
  from public.payment_audit_events pae where pae.payment_submission_id = payment_row.id;

  sender_value := case
    when p_reveal_sender then payment_row.sender_identifier
    when payment_row.sender_identifier is null then null
    else '••••' || right(regexp_replace(payment_row.sender_identifier, '\D', '', 'g'), 4)
  end;

  insert into public.admin_audit_events (actor_user_id, action, entity_type, entity_id, after_state)
  values (actor_id, 'payment_detail.viewed', 'payment_submission', payment_row.id,
    jsonb_build_object('sender_number_revealed', coalesce(p_reveal_sender, false)));

  return jsonb_build_object(
    'id', payment_row.id,
    'user_id', payment_row.user_id,
    'learner_name', coalesce(nullif(trim(profile_row.display_name), ''), auth_row.email),
    'learner_email', auth_row.email,
    'account_created_at', auth_row.created_at,
    'account_banned_until', auth_row.banned_until,
    'target_level', resolved_level::text,
    'plan', coalesce(payment_row.plan_snapshot, jsonb_build_object('code', plan_row.code, 'name', plan_row.name, 'name_bn', plan_row.name_bn, 'duration_days', plan_row.duration_days, 'price', plan_row.price, 'currency', plan_row.currency, 'target_level', resolved_level::text, 'features', plan_row.features)),
    'expected_amount', coalesce(payment_row.expected_amount_snapshot, (payment_row.plan_snapshot ->> 'price')::numeric, plan_row.price),
    'submitted_amount', payment_row.amount,
    'currency', payment_row.currency,
    'provider', payment_row.provider,
    'payment_method', payment_row.payment_method,
    'sender_name', payment_row.sender_name,
    'sender_number', sender_value,
    'sender_number_revealed', coalesce(p_reveal_sender, false),
    'transaction_reference', payment_row.transaction_reference,
    'reference_number', payment_row.reference_number,
    'payment_at', payment_row.payment_at,
    'request_note', payment_row.request_note,
    'status', case when payment_row.cancelled_at is not null then 'cancelled' else payment_row.status::text end,
    'cancellation_requested_at', payment_row.cancellation_requested_at,
    'cancelled_at', payment_row.cancelled_at,
    'cancellation_resolution_note', payment_row.cancellation_resolution_note,
    'reviewed_at', payment_row.reviewed_at,
    'review_note', payment_row.review_note,
    'rejection_category', payment_row.rejection_category,
    'student_message_en', payment_row.student_message_en,
    'student_message_bn', payment_row.student_message_bn,
    'active_entitlement', entitlement_json,
    'previous_request_count', prior_count,
    'audit_history', audit_json
  );
end;
$$;

revoke all on function public.get_admin_payment_detail(uuid, boolean) from public, anon;
grant execute on function public.get_admin_payment_detail(uuid, boolean) to authenticated;

drop function if exists public.get_admin_entitlement_directory(text, text);

create function public.get_admin_entitlement_directory(
  p_status text default null,
  p_search text default null
)
returns table (
  entitlement_id uuid,
  user_id uuid,
  learner_email text,
  learner_name text,
  plan_id uuid,
  plan_code text,
  plan_name text,
  target_level public.jlpt_level,
  status text,
  starts_at timestamptz,
  ends_at timestamptz,
  source_payment_submission_id uuid,
  created_at timestamptz
)
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor_id uuid := (select auth.uid());
  status_value text := nullif(lower(trim(coalesce(p_status, ''))), '');
  search_value text := nullif(trim(coalesce(p_search, '')), '');
begin
  if actor_id is null or not (select private.has_role('admin'::public.app_role)) then
    raise exception 'Administrator role required';
  end if;
  if status_value is not null and status_value not in ('active', 'scheduled', 'expired', 'cancelled', 'revoked') then
    raise exception 'Choose a valid entitlement status';
  end if;
  if search_value is not null and char_length(search_value) > 120 then
    raise exception 'Search text must be at most 120 characters';
  end if;

  insert into public.admin_audit_events (actor_user_id, action, entity_type, after_state)
  values (
    actor_id,
    'entitlement_directory.viewed',
    'user_entitlements',
    jsonb_build_object('status_filter', status_value, 'search_used', search_value is not null)
  );

  return query
  select
    ue.id,
    ue.user_id,
    au.email::text,
    coalesce(nullif(trim(pr.display_name), ''), au.email::text),
    pl.id,
    pl.code,
    pl.name,
    ue.target_level,
    case
      when ue.status <> 'active' then ue.status::text
      when ue.starts_at > now() then 'scheduled'
      when ue.ends_at <= now() then 'expired'
      else 'active'
    end,
    ue.starts_at,
    ue.ends_at,
    ue.source_payment_submission_id,
    ue.created_at
  from public.user_entitlements ue
  join public.plans pl on pl.id = ue.plan_id
  join auth.users au on au.id = ue.user_id
  left join public.profiles pr on pr.user_id = ue.user_id
  where (status_value is null or case
      when ue.status <> 'active' then ue.status::text
      when ue.starts_at > now() then 'scheduled'
      when ue.ends_at <= now() then 'expired'
      else 'active'
    end = status_value)
    and (search_value is null
      or ue.user_id::text ilike '%' || search_value || '%'
      or coalesce(au.email::text, '') ilike '%' || search_value || '%'
      or pl.code ilike '%' || search_value || '%'
      or pl.name ilike '%' || search_value || '%'
      or coalesce(ue.target_level::text, '') ilike '%' || search_value || '%')
  order by ue.created_at desc
  limit 1000;
end;
$$;

revoke all on function public.get_admin_entitlement_directory(text, text) from public, anon;
grant execute on function public.get_admin_entitlement_directory(text, text) to authenticated;

create or replace function public.get_admin_user_detail(p_user_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor_id uuid := (select auth.uid());
  account_row record;
begin
  if actor_id is null or not (select private.has_role('admin'::public.app_role)) then
    raise exception 'Administrator role required';
  end if;
  if p_user_id is null then raise exception 'Choose a valid account'; end if;

  select u.id, u.email::text as email, u.phone::text as phone, u.created_at,
    u.last_sign_in_at, u.email_confirmed_at, u.phone_confirmed_at, u.banned_until
  into account_row
  from auth.users u where u.id = p_user_id;
  if not found then raise exception 'The account is unavailable'; end if;

  insert into public.admin_audit_events (actor_user_id, action, entity_type, entity_id, after_state)
  values (actor_id, 'user_detail.viewed', 'user_account', p_user_id,
    jsonb_build_object('sections', jsonb_build_array('profile', 'roles', 'attempts', 'payments', 'entitlements', 'support', 'audit')));

  return jsonb_build_object(
    'account', jsonb_build_object(
      'user_id', account_row.id,
      'email', account_row.email,
      'phone', account_row.phone,
      'registered_at', account_row.created_at,
      'last_sign_in_at', account_row.last_sign_in_at,
      'email_confirmed_at', account_row.email_confirmed_at,
      'phone_confirmed_at', account_row.phone_confirmed_at,
      'banned_until', account_row.banned_until,
      'state', case when account_row.banned_until > now() then 'suspended' else 'active' end
    ),
    'profile', (
      select jsonb_build_object('display_name', p.display_name, 'target_level', p.target_level,
        'explanation_language', p.explanation_language, 'ui_language', p.ui_language, 'updated_at', p.updated_at)
      from public.profiles p where p.user_id = p_user_id
    ),
    'roles', coalesce((select jsonb_agg(ur.role::text order by ur.role::text) from public.user_roles ur where ur.user_id = p_user_id), '[]'::jsonb),
    'attempt_summary', (
      select jsonb_build_object('total', count(*), 'in_progress', count(*) filter (where ea.status = 'in_progress'),
        'submitted', count(*) filter (where ea.status = 'submitted'), 'expired', count(*) filter (where ea.status = 'expired'),
        'raw_correct', coalesce(sum(er.raw_correct), 0), 'raw_incorrect', coalesce(sum(er.raw_incorrect), 0),
        'raw_unanswered', coalesce(sum(er.raw_unanswered), 0))
      from public.exam_attempts ea left join public.exam_results er on er.attempt_id = ea.id where ea.user_id = p_user_id
    ),
    'recent_attempts', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'id', recent.id, 'form_code', recent.form_code, 'level', recent.level, 'status', recent.status,
        'attempt_number', recent.attempt_number, 'started_at', recent.started_at, 'submitted_at', recent.submitted_at,
        'raw_correct', recent.raw_correct, 'raw_incorrect', recent.raw_incorrect, 'raw_unanswered', recent.raw_unanswered
      ) order by recent.sort_at desc), '[]'::jsonb)
      from (
        select ea.id, ef.form_code, ea.level::text as level, ea.status::text as status, ea.attempt_number,
          ea.started_at, ea.submitted_at, er.raw_correct, er.raw_incorrect, er.raw_unanswered,
          coalesce(ea.submitted_at, ea.started_at, ea.created_at) as sort_at
        from public.exam_attempts ea
        join public.exam_forms ef on ef.id = ea.exam_form_id
        left join public.exam_results er on er.attempt_id = ea.id
        where ea.user_id = p_user_id
        order by coalesce(ea.submitted_at, ea.started_at, ea.created_at) desc limit 25
      ) recent
    ),
    'payments', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'id', recent.id, 'provider', recent.provider, 'payment_method', recent.payment_method,
        'amount', recent.amount, 'currency', recent.currency, 'status', recent.status,
        'target_level', recent.target_level, 'submitted_at', recent.submitted_at, 'reviewed_at', recent.reviewed_at, 'plan', recent.plan_snapshot
      ) order by recent.submitted_at desc), '[]'::jsonb)
      from (
        select ps.id, ps.provider, ps.payment_method, ps.amount, ps.currency,
          case when ps.cancelled_at is not null then 'cancelled' else ps.status::text end as status,
          ps.target_level::text as target_level, ps.submitted_at, ps.reviewed_at, ps.plan_snapshot
        from public.payment_submissions ps where ps.user_id = p_user_id order by ps.submitted_at desc limit 25
      ) recent
    ),
    'entitlements', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'id', recent.id, 'plan_code', recent.plan_code, 'plan_name', recent.plan_name,
        'target_level', recent.target_level, 'status', recent.status,
        'starts_at', recent.starts_at, 'ends_at', recent.ends_at, 'source_payment_submission_id', recent.source_payment_submission_id
      ) order by recent.created_at desc), '[]'::jsonb)
      from (
        select ue.id, pl.code as plan_code, pl.name as plan_name, ue.target_level::text as target_level,
          ue.status::text as status, ue.starts_at, ue.ends_at, ue.source_payment_submission_id, ue.created_at
        from public.user_entitlements ue join public.plans pl on pl.id = ue.plan_id
        where ue.user_id = p_user_id order by ue.created_at desc limit 25
      ) recent
    ),
    'support_tickets', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'id', recent.id, 'category', recent.category, 'subject', recent.subject,
        'status', recent.status, 'created_at', recent.created_at, 'updated_at', recent.updated_at
      ) order by recent.updated_at desc), '[]'::jsonb)
      from (
        select st.id, st.category, st.subject, st.status, st.created_at, st.updated_at
        from public.support_tickets st where st.user_id = p_user_id order by st.updated_at desc limit 25
      ) recent
    ),
    'audit_history', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'action', recent.action, 'actor_user_id', recent.actor_user_id,
        'before_state', recent.before_state, 'after_state', recent.after_state, 'created_at', recent.created_at
      ) order by recent.created_at desc), '[]'::jsonb)
      from (
        select ae.action, ae.actor_user_id, ae.before_state, ae.after_state, ae.created_at
        from public.admin_audit_events ae where ae.entity_id = p_user_id order by ae.created_at desc limit 50
      ) recent
    )
  );
end;
$$;

revoke all on function public.get_admin_user_detail(uuid) from public, anon;
grant execute on function public.get_admin_user_detail(uuid) to authenticated;

drop function if exists public.get_admin_payment_export_rows(date, date, text, boolean);

create function public.get_admin_payment_export_rows(
  p_from_date date, p_to_date date, p_format text, p_unmask boolean default false
)
returns table (
  payment_request_id uuid, submitted_at_utc timestamptz, submitted_at_bangladesh text,
  student_id uuid, student_name text, student_email text, plan_code text, plan_name text,
  target_level text, expected_amount numeric, submitted_amount numeric, currency text, payment_method text,
  sender_name text, sender_number text, transaction_id text, reference_number text,
  payment_at timestamptz, status public.payment_status, reviewer text, reviewed_at timestamptz,
  rejection_reason text, entitlement_start timestamptz, entitlement_expiry timestamptz,
  spreadsheet_sync_status text
)
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor_id uuid := (select auth.uid());
  can_unmask boolean := false;
  exported_rows integer := 0;
begin
  if actor_id is null or not (select private.has_any_role(array['admin'::public.app_role, 'payment_reviewer'::public.app_role])) then
    raise exception 'Payment report access is required';
  end if;
  if p_from_date is null or p_to_date is null or p_to_date < p_from_date or p_to_date - p_from_date > 365 then
    raise exception 'Choose a valid date range of 366 days or less';
  end if;
  if p_format is null or p_format not in ('csv', 'xlsx') then raise exception 'Choose CSV or XLSX format'; end if;
  can_unmask := coalesce(p_unmask, false) and (select private.has_any_role(array['admin'::public.app_role]));
  return query
  select ps.id, ps.submitted_at,
    to_char(ps.submitted_at at time zone 'Asia/Dhaka', 'YYYY-MM-DD HH24:MI:SS') || ' Asia/Dhaka',
    ps.user_id,
    coalesce(nullif(trim(pr.display_name), ''), nullif(au.raw_user_meta_data ->> 'full_name', ''), au.raw_user_meta_data ->> 'name'),
    au.email::text, pl.code, pl.name,
    coalesce(ps.target_level::text, ps.plan_snapshot ->> 'target_level', ''),
    coalesce(ps.expected_amount_snapshot, pl.price), ps.amount,
    ps.currency, ps.payment_method, ps.sender_name,
    case when can_unmask then ps.sender_identifier when ps.sender_identifier is null then null
      else '••••' || right(regexp_replace(ps.sender_identifier, '\D', '', 'g'), 4) end,
    ps.transaction_reference, ps.reference_number, ps.payment_at, ps.status, reviewer.email::text,
    ps.reviewed_at,
    case when ps.status = 'rejected'::public.payment_status then ps.rejection_category else null end,
    ue.starts_at, ue.ends_at, coalesce(sync.status, 'not_configured')
  from public.payment_submissions ps
  join public.plans pl on pl.id = ps.plan_id
  join auth.users au on au.id = ps.user_id
  left join public.profiles pr on pr.user_id = ps.user_id
  left join auth.users reviewer on reviewer.id = ps.reviewed_by
  left join public.user_entitlements ue on ue.source_payment_submission_id = ps.id
  left join private.payment_sheet_sync_jobs sync on sync.payment_submission_id = ps.id
  where ps.submitted_at >= (p_from_date::timestamp at time zone 'UTC')
    and ps.submitted_at < ((p_to_date + 1)::timestamp at time zone 'UTC')
  order by ps.submitted_at, ps.id limit 20001;
  get diagnostics exported_rows = row_count;
  if exported_rows > 20000 then raise exception 'The report exceeds 20000 rows; narrow the date range'; end if;
  insert into public.admin_exports (actor_user_id, export_type, format, date_from, date_to, row_count, unmasked_sensitive_fields)
  values (actor_id, 'payment_submissions', p_format, p_from_date, p_to_date, exported_rows, can_unmask);
  insert into public.admin_audit_events (actor_user_id, action, entity_type, after_state)
  values (actor_id, 'payment_report.exported', 'payment_export', jsonb_build_object(
    'format', p_format, 'date_from', p_from_date, 'date_to', p_to_date,
    'row_count', exported_rows, 'unmasked_sensitive_fields', can_unmask
  ));
end;
$$;

revoke all on function public.get_admin_payment_export_rows(date, date, text, boolean) from public, anon;
grant execute on function public.get_admin_payment_export_rows(date, date, text, boolean) to authenticated;

drop function if exists public.claim_payment_sheet_sync_batch(integer);

create function public.claim_payment_sheet_sync_batch(p_limit integer default 10)
returns table (
  payment_submission_id uuid, revision bigint, lease_token uuid,
  submitted_at_utc timestamptz, submitted_at_bangladesh text,
  student_id uuid, student_name text, student_email text,
  plan_code text, plan_name text, target_level text, expected_amount numeric, submitted_amount numeric,
  currency text, payment_method text, sender_name text, sender_number_masked text,
  transaction_id text, reference_number text, payment_at timestamptz,
  payment_status text, reviewer text, reviewed_at timestamptz, rejection_reason text,
  entitlement_start timestamptz, entitlement_expiry timestamptz
)
language plpgsql
security definer
set search_path = ''
as $$
begin
  return query
  with due as (
    select j.payment_submission_id
    from private.payment_sheet_sync_jobs j
    where (j.status = 'queued' and j.next_attempt_at <= now())
       or (j.status = 'syncing' and j.lease_expires_at < now())
    order by j.next_attempt_at, j.updated_at
    limit greatest(1, least(coalesce(p_limit, 10), 25))
    for update skip locked
  ), claimed as (
    update private.payment_sheet_sync_jobs j
    set status = 'syncing', claimed_revision = j.revision,
        attempt_count = j.attempt_count + 1, lease_token = gen_random_uuid(),
        lease_expires_at = now() + interval '2 minutes', last_attempt_at = now(), updated_at = now()
    from due
    where j.payment_submission_id = due.payment_submission_id
    returning j.payment_submission_id, j.revision, j.lease_token
  )
  select c.payment_submission_id, c.revision, c.lease_token, ps.submitted_at,
    to_char(ps.submitted_at at time zone 'Asia/Dhaka', 'YYYY-MM-DD HH24:MI:SS') || ' Asia/Dhaka',
    ps.user_id,
    coalesce(nullif(trim(pr.display_name), ''), nullif(au.raw_user_meta_data ->> 'full_name', ''), au.raw_user_meta_data ->> 'name'),
    au.email::text, pl.code, pl.name,
    coalesce(ps.target_level::text, ps.plan_snapshot ->> 'target_level', ''),
    coalesce(ps.expected_amount_snapshot, (ps.plan_snapshot ->> 'price')::numeric, pl.price),
    ps.amount, ps.currency, ps.payment_method, ps.sender_name,
    case when ps.sender_identifier is null then null
      else '••••' || right(regexp_replace(ps.sender_identifier, '\D', '', 'g'), 4) end,
    ps.transaction_reference, ps.reference_number, ps.payment_at,
    case when ps.cancelled_at is not null then 'cancelled'
      when ps.cancellation_requested_at is not null then 'cancellation_requested'
      when ps.status = 'needs_review'::public.payment_status then 'under_review'
      when ps.status = 'verified'::public.payment_status then 'approved'
      else ps.status::text end,
    reviewer.email::text, ps.reviewed_at,
    case when ps.status = 'rejected'::public.payment_status then ps.rejection_category else null end,
    ue.starts_at, ue.ends_at
  from claimed c
  join public.payment_submissions ps on ps.id = c.payment_submission_id
  join public.plans pl on pl.id = ps.plan_id
  join auth.users au on au.id = ps.user_id
  left join public.profiles pr on pr.user_id = ps.user_id
  left join auth.users reviewer on reviewer.id = ps.reviewed_by
  left join public.user_entitlements ue on ue.source_payment_submission_id = ps.id;
end;
$$;

revoke all on function public.claim_payment_sheet_sync_batch(integer) from public, anon, authenticated;
grant execute on function public.claim_payment_sheet_sync_batch(integer) to service_role;

commit;
