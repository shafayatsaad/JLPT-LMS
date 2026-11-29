begin;

create or replace function public.create_question_draft(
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
  p_rights_notes text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor_id uuid := (select auth.uid());
  created_question_id uuid;
  option_count integer;
  distinct_option_count integer;
begin
  if actor_id is null or not (select private.has_any_role(array['content_editor'::public.app_role, 'admin'::public.app_role])) then raise exception 'Content editor role required'; end if;
  if p_content_key is null then raise exception 'A question-family UUID is required'; end if;
  if p_revision is null or p_revision < 1 then raise exception 'Revision must be a positive integer'; end if;
  if length(trim(coalesce(p_test_section_code, ''))) = 0 or length(trim(coalesce(p_score_category_code, ''))) = 0 or length(trim(coalesce(p_item_type_code, ''))) = 0 then raise exception 'Section, score category and item type are required'; end if;
  if p_prompt is null or jsonb_typeof(p_prompt) <> 'array' or jsonb_array_length(p_prompt) = 0 then raise exception 'Prompt must be a non-empty content array'; end if;
  if p_options is null or jsonb_typeof(p_options) <> 'array' or jsonb_array_length(p_options) < 2 or jsonb_array_length(p_options) > 20 then raise exception 'At least two answer options are required'; end if;
  if p_explanation is null or jsonb_typeof(p_explanation) <> 'object' then raise exception 'Explanation must be a JSON object'; end if;
  if p_distractor_rationales is null or jsonb_typeof(p_distractor_rationales) <> 'object' then raise exception 'Distractor rationales must be a JSON object'; end if;
  if p_difficulty_estimate is not null and p_difficulty_estimate not between 1 and 5 then raise exception 'Difficulty must be between 1 and 5'; end if;
  if p_source_type is null or p_source_type not in ('original', 'licensed', 'public_domain', 'permission_granted', 'unconfirmed_reference') then raise exception 'Unsupported content source type'; end if;
  if length(coalesce(p_source_reference, '')) > 500 or length(coalesce(p_rights_notes, '')) > 2000 then raise exception 'Source reference or rights notes exceed the allowed length'; end if;
  if p_source_type <> 'original' and (length(trim(coalesce(p_source_reference, ''))) = 0 or length(trim(coalesce(p_rights_notes, ''))) = 0) then raise exception 'Third-party or unconfirmed source content needs a source reference and rights notes'; end if;

  select count(*), count(distinct option_row.value ->> 'id') into option_count, distinct_option_count
  from jsonb_array_elements(p_options) as option_row(value);
  if option_count <> distinct_option_count or exists (select 1 from jsonb_array_elements(p_options) option_row(value) where length(trim(coalesce(option_row.value ->> 'id', ''))) = 0) then raise exception 'Each answer option must have a unique non-empty ID'; end if;
  if nullif(trim(coalesce(p_correct_option_id, '')), '') is null or not exists (select 1 from jsonb_array_elements(p_options) option_row(value) where option_row.value ->> 'id' = p_correct_option_id) then raise exception 'The correct answer must match one listed option'; end if;

  insert into public.questions (content_key, revision, level, test_section_code, score_category_code, item_type_code, difficulty_estimate, prompt, options, status, authored_by, source_type, source_reference, rights_notes)
  values (p_content_key, p_revision, p_level, trim(p_test_section_code), trim(p_score_category_code), trim(p_item_type_code), p_difficulty_estimate, p_prompt, p_options, 'draft', actor_id, p_source_type, nullif(trim(p_source_reference), ''), nullif(trim(p_rights_notes), ''))
  returning id into created_question_id;

  insert into public.question_answer_keys (question_id, correct_option_id, explanation, distractor_rationales)
  values (created_question_id, trim(p_correct_option_id), p_explanation, p_distractor_rationales);
  insert into public.admin_audit_events (actor_user_id, action, entity_type, entity_id, after_state)
  values (actor_id, 'question.draft_created', 'question', created_question_id, jsonb_build_object('status', 'draft', 'level', p_level, 'source_type', p_source_type));
  return created_question_id;
end;
$$;

create or replace function public.update_question_draft(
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
  p_rights_notes text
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
  if p_explanation is null or jsonb_typeof(p_explanation) <> 'object' or pg_column_size(p_explanation) > 16384 or p_distractor_rationales is null or jsonb_typeof(p_distractor_rationales) <> 'object' or pg_column_size(p_distractor_rationales) > 16384 then raise exception 'Explanation and distractor notes must be JSON objects under 16 KB'; end if;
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
  update public.questions set level = p_level, test_section_code = trim(p_test_section_code), score_category_code = trim(p_score_category_code), item_type_code = trim(p_item_type_code), prompt = p_prompt, options = p_options, difficulty_estimate = p_difficulty_estimate, source_type = p_source_type, source_reference = nullif(trim(p_source_reference), ''), rights_notes = nullif(trim(p_rights_notes), '') where id = p_question_id;
  update public.question_answer_keys set correct_option_id = trim(p_correct_option_id), explanation = p_explanation, distractor_rationales = p_distractor_rationales where question_id = p_question_id;
  get diagnostics answer_update_count = row_count;
  if answer_update_count <> 1 then raise exception 'The draft answer key is unavailable'; end if;
  insert into public.admin_audit_events (actor_user_id, action, entity_type, entity_id, before_state, after_state)
  values (actor_id, 'question.draft_updated', 'question', p_question_id,
    jsonb_build_object('status', 'draft', 'revision', question_row.revision, 'source_type', question_row.source_type),
    jsonb_build_object('status', 'draft', 'revision', question_row.revision, 'source_type', p_source_type));
  return jsonb_build_object('id', p_question_id, 'updated', true, 'status', 'draft');
end;
$$;

create or replace function public.submit_question_for_review(p_question_id uuid)
returns public.content_status
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor_id uuid := (select auth.uid());
  question_row public.questions%rowtype;
  answer_key public.question_answer_keys%rowtype;
begin
  if actor_id is null or not (select private.has_any_role(array['content_editor'::public.app_role, 'admin'::public.app_role])) then raise exception 'Content editor role required'; end if;
  select q.* into question_row from public.questions q where q.id = p_question_id and q.authored_by = actor_id for update;
  if not found or question_row.status <> 'draft' then raise exception 'Only your own draft can be submitted'; end if;
  if question_row.source_type = 'unconfirmed_reference' then raise exception 'Source rights are unconfirmed. Save the draft with a confirmed licensed, permission-granted, or public-domain status before review.'; end if;
  select ak.* into answer_key from public.question_answer_keys ak where ak.question_id = p_question_id;
  if not found or not exists (select 1 from jsonb_array_elements(question_row.options) option_row(value) where option_row.value ->> 'id' = answer_key.correct_option_id) then raise exception 'A valid answer key is required before review'; end if;
  if question_row.source_type <> 'original' and (length(trim(coalesce(question_row.source_reference, ''))) = 0 or length(trim(coalesce(question_row.rights_notes, ''))) = 0) then raise exception 'Content provenance and usage rights must be documented'; end if;
  update public.questions set status = 'needs_review' where id = p_question_id;
  insert into public.admin_audit_events (actor_user_id, action, entity_type, entity_id, before_state, after_state)
  values (actor_id, 'question.submitted_for_review', 'question', p_question_id, jsonb_build_object('status', question_row.status), jsonb_build_object('status', 'needs_review'));
  return 'needs_review'::public.content_status;
end;
$$;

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
  insert into public.questions (content_key, revision, level, test_section_code, score_category_code, item_type_code, difficulty_estimate, stimulus_group_id, prompt, options, status, authored_by, source_type, source_reference, rights_notes)
  values (next_key, next_revision, source_row.level, source_row.test_section_code, source_row.score_category_code, source_row.item_type_code, source_row.difficulty_estimate, source_row.stimulus_group_id, source_row.prompt, source_row.options, 'draft', actor_id, source_row.source_type, source_row.source_reference, source_row.rights_notes)
  returning id into draft_id;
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

create or replace function public.retire_question(p_question_id uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor_id uuid := (select auth.uid());
  question_row public.questions%rowtype;
begin
  if actor_id is null or not (select private.has_any_role(array['content_editor'::public.app_role, 'admin'::public.app_role])) then raise exception 'Content editor role required'; end if;
  select q.* into question_row from public.questions q where q.id = p_question_id for update;
  if not found or (question_row.authored_by <> actor_id and not (select private.has_role('admin'::public.app_role))) then raise exception 'Only the author or an administrator can retire this question'; end if;
  if question_row.status = 'retired' then return true; end if;
  if question_row.status not in ('draft', 'rejected', 'approved', 'eligible_for_exam') then raise exception 'A question in review cannot be retired. Return it to its author first.'; end if;
  if exists (
    select 1 from public.exam_form_items efi
    join public.exam_forms ef on ef.id = efi.exam_form_id
    where efi.question_id = p_question_id and (ef.status = 'published' or ef.is_frozen)
  ) then
    raise exception 'This revision is part of a published or frozen exam. Create a new revision; the frozen exam cannot be changed.';
  end if;
  update public.questions set status = 'retired' where id = p_question_id;
  insert into public.admin_audit_events (actor_user_id, action, entity_type, entity_id, before_state, after_state)
  values (actor_id, 'question.retired', 'question', p_question_id, jsonb_build_object('status', question_row.status), jsonb_build_object('status', 'retired', 'content_key', question_row.content_key, 'revision', question_row.revision));
  return true;
end;
$$;

revoke all on function public.create_question_revision_draft(uuid, boolean) from public, anon;
revoke all on function public.retire_question(uuid) from public, anon;
grant execute on function public.create_question_revision_draft(uuid, boolean) to authenticated;
grant execute on function public.retire_question(uuid) to authenticated;

commit;
