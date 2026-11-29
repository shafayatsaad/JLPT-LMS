begin;

-- Re-importing an existing question family starts the next available revision
-- instead of failing the whole question-set transaction on the unique key.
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
  revision_value integer := p_revision;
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

  loop
    insert into public.questions (content_key, revision, level, test_section_code, score_category_code, item_type_code, difficulty_estimate, prompt, options, status, authored_by, source_type, source_reference, rights_notes)
    values (p_content_key, revision_value, p_level, trim(p_test_section_code), trim(p_score_category_code), trim(p_item_type_code), p_difficulty_estimate, p_prompt, p_options, 'draft', actor_id, p_source_type, nullif(trim(p_source_reference), ''), nullif(trim(p_rights_notes), ''))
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

-- Administrators can submit any draft and may confirm legacy rights metadata;
-- other editors retain the author-only submission and rights checks.
create or replace function public.submit_question_for_review(p_question_id uuid)
returns public.content_status
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor_id uuid := (select auth.uid());
  actor_is_admin boolean;
  question_row public.questions%rowtype;
  answer_key public.question_answer_keys%rowtype;
begin
  if actor_id is null or not (select private.has_any_role(array['content_editor'::public.app_role, 'admin'::public.app_role])) then raise exception 'Content editor role required'; end if;
  actor_is_admin := (select private.has_role('admin'::public.app_role));
  select q.* into question_row from public.questions q where q.id = p_question_id for update;
  if not found or question_row.status <> 'draft' or (question_row.authored_by <> actor_id and not actor_is_admin) then raise exception 'Only your own editable draft or an administrator-managed draft can be submitted'; end if;
  if question_row.source_type = 'unconfirmed_reference' and not actor_is_admin then raise exception 'Source rights are unconfirmed. Uploaders must confirm rights before submitting.'; end if;
  select ak.* into answer_key from public.question_answer_keys ak where ak.question_id = p_question_id;
  if not found or not exists (select 1 from jsonb_array_elements(question_row.options) option_row(value) where option_row.value ->> 'id' = answer_key.correct_option_id) then raise exception 'A valid answer key is required before review'; end if;
  if question_row.source_type <> 'original'
    and not (actor_is_admin and question_row.source_type = 'unconfirmed_reference')
    and (length(trim(coalesce(question_row.source_reference, ''))) = 0 or length(trim(coalesce(question_row.rights_notes, ''))) = 0) then
    raise exception 'Content provenance and usage rights must be documented';
  end if;
  update public.questions set status = 'needs_review' where id = p_question_id;
  insert into public.admin_audit_events (actor_user_id, action, entity_type, entity_id, before_state, after_state)
  values (actor_id, 'question.submitted_for_review', 'question', p_question_id,
    jsonb_build_object('status', question_row.status),
    jsonb_build_object('status', 'needs_review', 'admin_override', actor_is_admin and question_row.authored_by <> actor_id, 'rights_confirmation_override', actor_is_admin and question_row.source_type = 'unconfirmed_reference'));
  return 'needs_review'::public.content_status;
end;
$$;

-- Admins may submit an entire set even when another editor authored drafts in it.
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
  submitted_count integer := 0;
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
  update public.question_sets set updated_at = clock_timestamp() where id = p_set_id;
  insert into public.admin_audit_events (actor_user_id, action, entity_type, entity_id, after_state)
  values (actor_id, 'question_set.submitted_for_review', 'question_set', p_set_id,
    jsonb_build_object('question_count', submitted_count, 'admin_override', actor_is_admin and set_row.created_by <> actor_id));
  return submitted_count;
end;
$$;

-- Keep author self-review blocked for ordinary reviewers while giving admins
-- the audited override requested for local content administration.
create or replace function public.review_content_asset(p_asset_id uuid, p_decision text, p_notes text default null)
returns public.content_status
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor_id uuid := (select auth.uid());
  asset_row public.content_assets%rowtype;
  admin_self_review boolean := false;
  next_status public.content_status;
begin
  if actor_id is null or not (select private.has_any_role(array['reviewer'::public.app_role, 'admin'::public.app_role])) then raise exception 'Content reviewer role required'; end if;
  if p_decision not in ('approved', 'rejected', 'needs_changes') then raise exception 'Unsupported asset review decision'; end if;
  if length(coalesce(p_notes, '')) > 2000 then raise exception 'Review notes are limited to 2000 characters'; end if;
  if p_decision in ('rejected', 'needs_changes') and length(trim(coalesce(p_notes, ''))) < 5 then raise exception 'Explain why the asset is being returned or rejected'; end if;

  select ca.* into asset_row from public.content_assets ca where ca.id = p_asset_id for update;
  if not found or asset_row.status <> 'needs_review' then raise exception 'Asset is not awaiting review'; end if;
  admin_self_review := asset_row.uploaded_by = actor_id and (select private.has_role('admin'::public.app_role));
  if asset_row.uploaded_by = actor_id and not admin_self_review then raise exception 'Authors cannot review their own assets'; end if;
  if p_decision = 'approved' and not exists (select 1 from storage.objects o where o.bucket_id = 'jlpt-question-assets' and o.name = asset_row.storage_path) then raise exception 'The private asset file is missing from storage'; end if;

  next_status := case p_decision when 'approved' then 'approved'::public.content_status when 'rejected' then 'rejected'::public.content_status else 'draft'::public.content_status end;
  insert into public.content_asset_reviews (asset_id, reviewer_id, decision, notes) values (p_asset_id, actor_id, p_decision, nullif(trim(p_notes), ''));
  update public.content_assets set status = next_status, approved_by = case when next_status = 'approved' then actor_id else null end,
    approved_at = case when next_status = 'approved' then clock_timestamp() else null end where id = p_asset_id;
  insert into public.admin_audit_events (actor_user_id, action, entity_type, entity_id, before_state, after_state)
  values (actor_id, 'content_asset.review.' || p_decision, 'content_asset', p_asset_id,
    jsonb_build_object('status', asset_row.status),
    jsonb_build_object('status', next_status, 'notes', nullif(trim(p_notes), ''), 'admin_self_review_override', admin_self_review));
  return next_status;
end;
$$;

revoke all on function public.create_question_draft(uuid, integer, public.jlpt_level, text, text, text, jsonb, jsonb, text, jsonb, jsonb, smallint, text, text, text) from public, anon;
revoke all on function public.submit_question_for_review(uuid) from public, anon;
revoke all on function public.submit_question_set_for_review(uuid) from public, anon;
revoke all on function public.review_content_asset(uuid, text, text) from public, anon;
grant execute on function public.create_question_draft(uuid, integer, public.jlpt_level, text, text, text, jsonb, jsonb, text, jsonb, jsonb, smallint, text, text, text) to authenticated;
grant execute on function public.submit_question_for_review(uuid) to authenticated;
grant execute on function public.submit_question_set_for_review(uuid) to authenticated;
grant execute on function public.review_content_asset(uuid, text, text) to authenticated;

commit;
