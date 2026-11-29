begin;

-- Abandon a placeholder attempt only when the learner never entered the
-- preparation screen. This prevents an untouched click from locking the
-- account into the wrong mock while preserving every attempt that was begun.
create or replace function public.start_exam_attempt(p_exam_form_id uuid, p_idempotency_key uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor_id uuid := (select auth.uid());
  prior_attempt public.exam_attempts%rowtype;
  prior_attempt_id uuid;
  new_attempt_id uuid;
  account_name text;
begin
  if actor_id is null then raise exception 'Sign in before starting an exam'; end if;
  if p_idempotency_key is null then raise exception 'An idempotency key is required'; end if;

  perform pg_advisory_xact_lock(hashtextextended(actor_id::text, 0));

  select a.* into prior_attempt
  from public.exam_attempts a
  where a.user_id = actor_id and a.status = 'in_progress'
  order by a.created_at desc limit 1
  for update;
  if found then
    if prior_attempt.exam_form_id = p_exam_form_id then
      return public.start_exam_attempt_before_preparation(p_exam_form_id, p_idempotency_key);
    end if;

    perform private.catch_up_exam_sections(prior_attempt.id, actor_id);
    select a.* into prior_attempt from public.exam_attempts a where a.id = prior_attempt.id for update;
    if prior_attempt.status = 'in_progress' then
      if prior_attempt.preparation_required and prior_attempt.preparation_started_at is null and prior_attempt.started_at is null then
        update public.exam_attempts set status = 'expired' where id = prior_attempt.id;
        update public.attempt_sections
        set status = 'expired', completed_at = clock_timestamp()
        where attempt_id = prior_attempt.id and status = 'locked';
        insert into public.admin_audit_events (actor_user_id, action, entity_type, entity_id, before_state, after_state)
        values (actor_id, 'exam_attempt.abandoned_before_preparation', 'exam_attempt', prior_attempt.id,
          jsonb_build_object('status', 'in_progress', 'preparation_started_at', null),
          jsonb_build_object('status', 'expired', 'reason', 'learner selected a different mock before beginning'));
      else
        raise exception 'Finish or submit your active exam before starting another';
      end if;
    end if;
  end if;

  select a.id into prior_attempt_id
  from public.exam_attempts a
  where a.user_id = actor_id and a.start_request_key = p_idempotency_key;

  new_attempt_id := public.start_exam_attempt_before_preparation(p_exam_form_id, p_idempotency_key);
  if prior_attempt_id is null then
    select nullif(pg_catalog.btrim(p.display_name), '') into account_name
    from public.profiles p where p.user_id = actor_id;
    update public.exam_attempts
    set preparation_required = true, preparation_started_at = null,
        preparation_deadline_at = null, candidate_name = account_name,
        candidate_number = null, started_at = null, deadline_at = null
    where id = new_attempt_id and user_id = actor_id;
    update public.attempt_sections
    set status = 'locked', started_at = null, deadline_at = null, completed_at = null
    where attempt_id = new_attempt_id;
  end if;
  return new_attempt_id;
end;
$$;

-- Submitting a section also submits its attached media. Admins can do that
-- for an authorized account, and can make the final section decision once.
create or replace function public.submit_content_asset_for_review(p_asset_id uuid)
returns public.content_status
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor_id uuid := (select auth.uid());
  actor_is_admin boolean := (select private.has_role('admin'::public.app_role));
  asset_row public.content_assets%rowtype;
  has_question_link boolean;
  is_section_recording boolean;
begin
  if actor_id is null or not (select private.has_any_role(array['content_editor'::public.app_role, 'admin'::public.app_role])) then
    raise exception 'Content editor role required';
  end if;
  select ca.* into asset_row from public.content_assets ca
  where ca.id = p_asset_id and (ca.uploaded_by = actor_id or actor_is_admin) for update;
  if not found or asset_row.status <> 'draft' then raise exception 'Only an editable draft asset can be submitted'; end if;
  select exists (select 1 from public.question_assets qa where qa.asset_id = p_asset_id) into has_question_link;
  is_section_recording := asset_row.storage_path like '%/exam-audio/%'
    and asset_row.media_type like 'audio/%' and asset_row.processing_status = 'stored';
  if not has_question_link and not is_section_recording then
    raise exception 'Attach the asset to a draft question or upload it as a full section recording';
  end if;
  if not exists (select 1 from storage.objects o where o.bucket_id = 'jlpt-question-assets' and o.name = asset_row.storage_path) then
    raise exception 'The private asset file is missing from storage';
  end if;
  update public.content_assets set status = 'needs_review' where id = p_asset_id;
  insert into public.admin_audit_events (actor_user_id, action, entity_type, entity_id, before_state, after_state)
  values (actor_id, case when is_section_recording then 'exam_section_audio.submitted_for_review' else 'content_asset.submitted_for_review' end,
    'content_asset', p_asset_id, jsonb_build_object('status', asset_row.status),
    jsonb_build_object('status', 'needs_review', 'admin_override', actor_is_admin and asset_row.uploaded_by <> actor_id,
      'asset_kind', case when is_section_recording then 'full_section_audio' else 'question_media' end));
  return 'needs_review'::public.content_status;
end;
$$;

create or replace function public.submit_question_set_section_for_review(p_set_id uuid, p_section_code text)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor_id uuid := (select auth.uid());
  actor_is_admin boolean := (select private.has_role('admin'::public.app_role));
  set_row public.question_sets%rowtype;
  item_row record;
  asset_row record;
  draft_count integer := 0;
  draft_asset_count integer := 0;
  submitted_count integer := 0;
begin
  if actor_id is null or not (select private.has_any_role(array['content_editor'::public.app_role, 'admin'::public.app_role])) then raise exception 'Content editor role required'; end if;
  if nullif(trim(coalesce(p_section_code, '')), '') is null or length(p_section_code) > 80 then raise exception 'Choose a valid question section'; end if;
  select * into set_row from public.question_sets where id = p_set_id for update;
  if not found or set_row.archived_at is not null then raise exception 'Active question set not found'; end if;
  if set_row.created_by <> actor_id and not actor_is_admin then raise exception 'Only this set author or an administrator may submit it'; end if;
  if set_row.is_legacy then raise exception 'Legacy groups are not complete exam papers'; end if;

  select count(*)::integer into draft_count from public.question_set_items si
  join public.questions q on q.id = si.question_id
  where si.set_id = p_set_id and q.test_section_code = p_section_code and q.status = 'draft';
  select count(distinct ca.id)::integer into draft_asset_count
  from public.question_set_items si join public.questions q on q.id = si.question_id
  join public.question_assets qa on qa.question_id = q.id join public.content_assets ca on ca.id = qa.asset_id
  where si.set_id = p_set_id and q.test_section_code = p_section_code and ca.status = 'draft';
  if p_section_code like 'listening%' then
    select draft_asset_count + count(*)::integer into draft_asset_count from public.content_assets ca
    where ca.storage_path like '%/exam-audio/' || p_set_id::text || '/%' and ca.status = 'draft';
  end if;
  if draft_count = 0 and draft_asset_count = 0 then raise exception 'This section has no draft questions or media to submit'; end if;

  for item_row in
    select q.id from public.question_set_items si join public.questions q on q.id = si.question_id
    where si.set_id = p_set_id and q.test_section_code = p_section_code and q.status = 'draft'
    order by si.position for update of q
  loop
    perform public.submit_question_for_review(item_row.id);
    submitted_count := submitted_count + 1;
  end loop;

  for asset_row in
    select distinct ca.id from public.question_set_items si
    join public.questions q on q.id = si.question_id
    join public.question_assets qa on qa.question_id = q.id
    join public.content_assets ca on ca.id = qa.asset_id
    where si.set_id = p_set_id and q.test_section_code = p_section_code and ca.status = 'draft'
    union
    select ca.id from public.content_assets ca
    where p_section_code like 'listening%'
      and ca.storage_path like '%/exam-audio/' || p_set_id::text || '/%'
      and ca.status = 'draft'
    order by 1
  loop
    perform public.submit_content_asset_for_review(asset_row.id);
  end loop;

  update public.question_sets set updated_at = clock_timestamp() where id = p_set_id;
  insert into public.admin_audit_events (actor_user_id, action, entity_type, entity_id, after_state)
  values (actor_id, 'question_set.section_submitted_for_review', 'question_set', p_set_id,
    jsonb_build_object('section_code', p_section_code, 'question_count', submitted_count,
      'admin_override', actor_is_admin and set_row.created_by <> actor_id));
  return submitted_count;
end;
$$;

create or replace function public.review_question_set_section(p_set_id uuid, p_section_code text, p_decision text, p_notes text default null)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor_id uuid := (select auth.uid());
  set_row public.question_sets%rowtype;
  item_row record;
  asset_row record;
  pending_count integer := 0;
  pending_asset_count integer := 0;
  reviewed_count integer := 0;
  reviewed_asset_count integer := 0;
  admin_self_review boolean := false;
begin
  if actor_id is null or not (select private.has_any_role(array['reviewer'::public.app_role, 'admin'::public.app_role])) then raise exception 'Question reviewer role required'; end if;
  if p_decision not in ('approved', 'rejected', 'needs_changes') then raise exception 'Unsupported section review decision'; end if;
  if nullif(trim(coalesce(p_section_code, '')), '') is null or length(p_section_code) > 80 then raise exception 'Choose a valid question section'; end if;
  if length(coalesce(p_notes, '')) > 2000 or (p_decision in ('rejected', 'needs_changes') and length(trim(coalesce(p_notes, ''))) < 5) then raise exception 'Explain why the section is being returned or rejected'; end if;
  select * into set_row from public.question_sets where id = p_set_id for update;
  if not found or set_row.archived_at is not null then raise exception 'Active question set not found'; end if;
  if set_row.is_legacy then raise exception 'Legacy groups are not complete exam papers'; end if;

  select count(*)::integer into pending_count from public.question_set_items si
  join public.questions q on q.id = si.question_id
  where si.set_id = p_set_id and q.test_section_code = p_section_code and q.status = 'needs_review';
  select count(distinct ca.id)::integer into pending_asset_count
  from public.question_set_items si join public.questions q on q.id = si.question_id
  join public.question_assets qa on qa.question_id = q.id join public.content_assets ca on ca.id = qa.asset_id
  where si.set_id = p_set_id and q.test_section_code = p_section_code and ca.status = 'needs_review';
  if p_section_code like 'listening%' then
    select pending_asset_count + count(*)::integer into pending_asset_count from public.content_assets ca
    where ca.storage_path like '%/exam-audio/' || p_set_id::text || '/%' and ca.status = 'needs_review';
  end if;
  if pending_count = 0 and pending_asset_count = 0 then raise exception 'This section has no questions or media awaiting review'; end if;

  for item_row in
    select q.id, q.authored_by from public.question_set_items si join public.questions q on q.id = si.question_id
    where si.set_id = p_set_id and q.test_section_code = p_section_code and q.status = 'needs_review'
    order by si.position for update of q
  loop
    admin_self_review := admin_self_review or item_row.authored_by = actor_id;
    perform public.review_question(item_row.id, p_decision, p_notes);
    reviewed_count := reviewed_count + 1;
  end loop;

  for asset_row in
    select distinct ca.id, ca.uploaded_by from public.question_set_items si
    join public.questions q on q.id = si.question_id join public.question_assets qa on qa.question_id = q.id
    join public.content_assets ca on ca.id = qa.asset_id
    where si.set_id = p_set_id and q.test_section_code = p_section_code and ca.status = 'needs_review'
    union
    select ca.id, ca.uploaded_by from public.content_assets ca
    where p_section_code like 'listening%'
      and ca.storage_path like '%/exam-audio/' || p_set_id::text || '/%'
      and ca.status = 'needs_review'
    order by 1
  loop
    admin_self_review := admin_self_review or asset_row.uploaded_by = actor_id;
    perform public.review_content_asset(asset_row.id, p_decision, p_notes);
    reviewed_asset_count := reviewed_asset_count + 1;
  end loop;

  update public.question_sets set updated_at = clock_timestamp() where id = p_set_id;
  insert into public.admin_audit_events (actor_user_id, action, entity_type, entity_id, after_state)
  values (actor_id, 'question_set.section_reviewed.' || p_decision, 'question_set', p_set_id,
    jsonb_build_object('section_code', p_section_code, 'question_count', reviewed_count,
      'media_count', reviewed_asset_count, 'notes', nullif(trim(p_notes), ''),
      'admin_self_review_override', admin_self_review));
  return reviewed_count;
end;
$$;

-- Grouped question media is reviewed in its question-set section. Keep the
-- separate media inbox only for assets that are not part of an active set.
drop function public.get_content_asset_review_queue();
create function public.get_content_asset_review_queue()
returns table (
  id uuid, storage_path text, media_type text, status public.content_status,
  duration_seconds numeric, uploaded_by uuid, created_at timestamptz,
  question_id uuid, purpose text, question_prompt jsonb, file_name text, file_size_bytes bigint
)
language plpgsql
security definer
set search_path = ''
as $$
begin
  if (select auth.uid()) is null or not (select private.has_any_role(array['reviewer'::public.app_role, 'admin'::public.app_role])) then
    raise exception 'Content reviewer role required';
  end if;
  return query
  select ca.id, ca.storage_path, ca.media_type, ca.status, ca.duration_seconds,
    ca.uploaded_by, ca.created_at, qa.question_id,
    coalesce(qa.purpose, 'full_section_audio')::text, q.prompt, ca.file_name, ca.file_size_bytes
  from public.content_assets ca
  left join public.question_assets qa on qa.asset_id = ca.id
  left join public.questions q on q.id = qa.question_id
  where ca.status = 'needs_review'
    and (qa.asset_id is not null or (ca.storage_path like '%/exam-audio/%' and ca.media_type like 'audio/%'))
    and not exists (
      select 1 from public.question_assets linked
      join public.question_set_items si on si.question_id = linked.question_id
      join public.question_sets qs on qs.id = si.set_id
      where linked.asset_id = ca.id and qs.archived_at is null and not qs.is_legacy
    )
    and not exists (
      select 1 from public.question_sets qs
      where qs.archived_at is null and ca.storage_path like '%/exam-audio/' || qs.id::text || '/%'
    )
  order by ca.created_at asc limit 100;
end;
$$;

create or replace function public.review_exam_blueprint(p_blueprint_id uuid, p_decision text, p_notes text default null)
returns public.content_status
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor_id uuid := (select auth.uid());
  actor_is_admin boolean := (select private.has_role('admin'::public.app_role));
  blueprint_row public.exam_blueprints%rowtype;
  next_status public.content_status;
begin
  if actor_id is null or not (select private.has_any_role(array['reviewer'::public.app_role, 'admin'::public.app_role])) then raise exception 'Reviewer role required'; end if;
  if p_decision not in ('approved', 'rejected', 'needs_changes') then raise exception 'Unsupported blueprint decision'; end if;
  if length(coalesce(p_notes, '')) > 2000 then raise exception 'Review notes are limited to 2000 characters'; end if;
  select b.* into blueprint_row from public.exam_blueprints b where b.id = p_blueprint_id for update;
  if not found or blueprint_row.status <> 'needs_review' then raise exception 'Blueprint is not awaiting review'; end if;
  if blueprint_row.created_by = actor_id and not actor_is_admin then raise exception 'Authors cannot review their own blueprints'; end if;
  if p_decision = 'approved' and (not exists (select 1 from public.blueprint_slots s where s.blueprint_id = p_blueprint_id)
    or exists (select 1 from public.blueprint_slots s where s.blueprint_id = p_blueprint_id group by s.test_section_code
      having min(s.section_duration_seconds) <= 0 or min(s.section_duration_seconds) <> max(s.section_duration_seconds))) then
    raise exception 'Blueprint slots and section durations must be complete before approval';
  end if;
  next_status := case p_decision when 'approved' then 'approved'::public.content_status
    when 'rejected' then 'rejected'::public.content_status else 'draft'::public.content_status end;
  update public.exam_blueprints set status = next_status where id = p_blueprint_id;
  insert into public.admin_audit_events (actor_user_id, action, entity_type, entity_id, before_state, after_state)
  values (actor_id, 'exam_blueprint.review.' || p_decision, 'exam_blueprint', p_blueprint_id,
    jsonb_build_object('status', blueprint_row.status), jsonb_build_object('status', next_status,
      'notes', nullif(trim(p_notes), ''), 'admin_self_review_override', actor_is_admin and blueprint_row.created_by = actor_id));
  return next_status;
end;
$$;

create or replace function public.get_approved_question_sets_for_exam_assembly()
returns table (id uuid, title text, level public.jlpt_level, question_count integer)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if (select auth.uid()) is null or not (select private.has_any_role(array['content_editor'::public.app_role, 'admin'::public.app_role])) then
    raise exception 'Content editor role required';
  end if;
  return query
  select qs.id, qs.title, qs.level, count(*)::integer
  from public.question_sets qs join public.question_set_items si on si.set_id = qs.id
  join public.questions q on q.id = si.question_id
  left join public.question_answer_keys ak on ak.question_id = q.id
  where qs.archived_at is null and not qs.is_legacy and not qs.is_qa_fixture
  group by qs.id
  having bool_and(q.status in ('approved', 'eligible_for_exam') and q.source_type <> 'unconfirmed_reference'
    and ak.question_id is not null and exists (select 1 from jsonb_array_elements(q.options) option_row(value)
      where option_row.value ->> 'id' = ak.correct_option_id))
  order by qs.created_at desc;
end;
$$;

-- One action turns an approved, ordered question set into a usable draft. The
-- matching blueprint quotas come from its actual item types, with JLPT section
-- times prefilled. A complete listening recording is linked automatically if
-- one was uploaded and approved in the set.
create or replace function public.create_exam_form_from_question_set_draft(
  p_set_id uuid, p_form_code text, p_access_tier text default 'premium'
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor_id uuid := (select auth.uid());
  set_row public.question_sets%rowtype;
  actor_is_admin boolean := (select private.has_role('admin'::public.app_role));
  blueprint_id uuid;
  blueprint_version integer;
  form_id uuid;
  form_code_value text := upper(trim(coalesce(p_form_code, '')));
  form_version integer;
  question_count integer;
  listening_asset_id uuid;
  listening_section_code text;
begin
  if actor_id is null or not actor_is_admin then raise exception 'Administrator role required'; end if;
  if p_access_tier not in ('free', 'premium') then raise exception 'Access tier must be free or premium'; end if;
  if form_code_value !~ '^[A-Z0-9][A-Z0-9_-]{2,63}$' then raise exception 'Form code must be 3 to 64 letters, numbers, dashes or underscores'; end if;
  perform pg_advisory_xact_lock(hashtextextended('question-set-exam:' || p_set_id::text, 0));
  select * into set_row from public.question_sets qs where qs.id = p_set_id for share;
  if not found or set_row.archived_at is not null or set_row.is_legacy or set_row.is_qa_fixture then raise exception 'Choose an active, complete question set'; end if;
  select count(*)::integer into question_count from public.question_set_items si where si.set_id = p_set_id;
  if question_count = 0 then raise exception 'This question set is empty'; end if;
  if exists (select 1 from public.question_set_items si join public.questions q on q.id = si.question_id
    left join public.question_answer_keys ak on ak.question_id = q.id
    where si.set_id = p_set_id and (q.status not in ('approved', 'eligible_for_exam') or q.level <> set_row.level
      or q.source_type = 'unconfirmed_reference' or ak.question_id is null
      or not exists (select 1 from jsonb_array_elements(q.options) option_row(value) where option_row.value ->> 'id' = ak.correct_option_id))) then
    raise exception 'Approve every question and confirm its answer key before building a mock';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('exam-blueprint-level:' || set_row.level::text, 0));
  select coalesce(max(b.version), 0) + 1 into blueprint_version from public.exam_blueprints b where b.level = set_row.level;
  insert into public.exam_blueprints (level, version, status, created_by)
  values (set_row.level, blueprint_version, 'approved', actor_id) returning id into blueprint_id;

  insert into public.blueprint_slots (blueprint_id, slot_order, test_section_code, score_category_code,
    item_type_code, question_quota, difficulty_targets, required_asset_types, section_duration_seconds)
  with grouped as (
    select q.test_section_code, q.score_category_code, q.item_type_code, count(*)::integer as quota,
      min(si.position) as first_position
    from public.question_set_items si join public.questions q on q.id = si.question_id
    where si.set_id = p_set_id group by q.test_section_code, q.score_category_code, q.item_type_code
  )
  select blueprint_id,
    row_number() over (order by case g.test_section_code when 'vocabulary' then 1 when 'grammar_reading' then 2
      when 'grammar-reading' then 2 when 'language_knowledge_reading' then 2 when 'listening' then 3 else 4 end,
      g.first_position, g.test_section_code, g.score_category_code, g.item_type_code)::integer,
    g.test_section_code, g.score_category_code, g.item_type_code, g.quota, '{}'::jsonb, array[]::text[],
    case set_row.level
      when 'N5' then case when g.test_section_code = 'vocabulary' then 1200 when g.test_section_code like 'listening%' then 1800 else 2400 end
      when 'N4' then case when g.test_section_code = 'vocabulary' then 1500 when g.test_section_code like 'listening%' then 2100 else 3300 end
      when 'N3' then case when g.test_section_code = 'vocabulary' then 1800 when g.test_section_code like 'listening%' then 2400 else 4200 end
      when 'N2' then case when g.test_section_code like 'listening%' then 3000 else 6300 end
      else case when g.test_section_code like 'listening%' then 3300 else 6600 end
    end
  from grouped g;

  select coalesce(max(f.version), 0) + 1 into form_version from public.exam_forms f where f.form_code = form_code_value;
  insert into public.exam_forms (blueprint_id, level, form_code, version, status, assembly_seed, manifest,
    is_frozen, created_by, access_tier)
  values (blueprint_id, set_row.level, form_code_value, form_version, 'draft', gen_random_uuid()::text,
    jsonb_build_object('blueprint_id', blueprint_id, 'blueprint_version', blueprint_version,
      'source_question_set_id', p_set_id, 'source_question_set_title', set_row.title,
      'slots', (select jsonb_agg(jsonb_build_object('slot_order', bs.slot_order, 'test_section_code', bs.test_section_code,
        'score_category_code', bs.score_category_code, 'item_type_code', bs.item_type_code,
        'question_quota', bs.question_quota, 'section_duration_seconds', bs.section_duration_seconds,
        'required_asset_types', bs.required_asset_types) order by bs.slot_order)
        from public.blueprint_slots bs where bs.blueprint_id = blueprint_id)),
    false, actor_id, p_access_tier) returning id into form_id;
  insert into public.exam_form_items (exam_form_id, question_id, position)
  select form_id, si.question_id, row_number() over (order by si.position, si.question_id)::integer
  from public.question_set_items si where si.set_id = p_set_id;

  select bs.test_section_code into listening_section_code from public.blueprint_slots bs
  where bs.blueprint_id = blueprint_id and bs.test_section_code like 'listening%'
  order by bs.slot_order limit 1;
  if listening_section_code is not null then
    select ca.id into listening_asset_id from public.content_assets ca
    join storage.objects o on o.bucket_id = 'jlpt-question-assets' and o.name = ca.storage_path
    where ca.storage_path like '%/exam-audio/' || p_set_id::text || '/%'
      and ca.status in ('approved', 'eligible_for_exam') and ca.media_type like 'audio/%' and ca.duration_seconds > 0
    order by ca.created_at desc limit 1;
    if found then
      insert into public.exam_form_section_audio (exam_form_id, section_code, asset_id, updated_by)
      values (form_id, listening_section_code, listening_asset_id, actor_id)
      on conflict (exam_form_id, section_code) do update set asset_id = excluded.asset_id, updated_by = actor_id, updated_at = clock_timestamp();
    end if;
  end if;

  insert into public.admin_audit_events (actor_user_id, action, entity_type, entity_id, after_state)
  values (actor_id, 'exam_blueprint.approved_from_question_set', 'exam_blueprint', blueprint_id,
    jsonb_build_object('level', set_row.level, 'version', blueprint_version, 'question_set_id', p_set_id,
      'admin_self_review_override', true));
  insert into public.admin_audit_events (actor_user_id, action, entity_type, entity_id, after_state)
  values (actor_id, 'exam_form.draft_created_from_question_set', 'exam_form', form_id,
    jsonb_build_object('blueprint_id', blueprint_id, 'question_set_id', p_set_id,
      'form_code', form_code_value, 'version', form_version, 'access_tier', p_access_tier,
      'question_count', question_count));
  return form_id;
end;
$$;

create or replace function public.validate_exam_form(p_exam_form_id uuid, p_notes text default null)
returns public.form_status
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor_id uuid := (select auth.uid());
  actor_is_admin boolean := (select private.has_role('admin'::public.app_role));
  form_row public.exam_forms%rowtype;
begin
  if actor_id is null or not (select private.has_any_role(array['reviewer'::public.app_role, 'admin'::public.app_role])) then raise exception 'Reviewer role required'; end if;
  if length(coalesce(p_notes, '')) > 2000 then raise exception 'Review notes are limited to 2000 characters'; end if;
  select f.* into form_row from public.exam_forms f where f.id = p_exam_form_id for update;
  if not found or form_row.status <> 'draft' or form_row.is_frozen then raise exception 'Only an unfrozen draft can be validated'; end if;
  if form_row.created_by = actor_id and not actor_is_admin then raise exception 'Form authors cannot validate their own forms'; end if;
  perform private.assert_exam_form_publishable(p_exam_form_id);
  update public.exam_forms set status = 'validated' where id = p_exam_form_id;
  insert into public.admin_audit_events (actor_user_id, action, entity_type, entity_id, before_state, after_state)
  values (actor_id, 'exam_form.validated', 'exam_form', p_exam_form_id,
    jsonb_build_object('status', form_row.status), jsonb_build_object('status', 'validated',
      'notes', nullif(trim(p_notes), ''), 'admin_self_review_override', actor_is_admin and form_row.created_by = actor_id));
  return 'validated'::public.form_status;
end;
$$;

create or replace function public.publish_exam_form(p_exam_form_id uuid, p_notes text default null)
returns public.form_status
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor_id uuid := (select auth.uid());
  actor_is_admin boolean := (select private.has_role('admin'::public.app_role));
  form_row public.exam_forms%rowtype;
begin
  if actor_id is null or not (select private.has_any_role(array['reviewer'::public.app_role, 'admin'::public.app_role])) then raise exception 'Reviewer role required'; end if;
  if length(coalesce(p_notes, '')) > 2000 then raise exception 'Review notes are limited to 2000 characters'; end if;
  select f.* into form_row from public.exam_forms f where f.id = p_exam_form_id for update;
  if not found or form_row.status <> 'validated' or form_row.is_frozen then raise exception 'Only a validated, unfrozen form can be published'; end if;
  if form_row.created_by = actor_id and not actor_is_admin then raise exception 'Form authors cannot publish their own forms'; end if;
  perform private.assert_exam_form_publishable(p_exam_form_id);
  update public.exam_forms set status = 'published', is_frozen = true, published_at = clock_timestamp() where id = p_exam_form_id;
  insert into public.admin_audit_events (actor_user_id, action, entity_type, entity_id, before_state, after_state)
  values (actor_id, 'exam_form.published', 'exam_form', p_exam_form_id,
    jsonb_build_object('status', form_row.status, 'is_frozen', form_row.is_frozen),
    jsonb_build_object('status', 'published', 'is_frozen', true, 'access_tier', form_row.access_tier,
      'published_at', clock_timestamp(), 'notes', nullif(trim(p_notes), ''),
      'admin_self_review_override', actor_is_admin and form_row.created_by = actor_id));
  return 'published'::public.form_status;
end;
$$;

revoke all on function public.get_approved_question_sets_for_exam_assembly() from public, anon;
revoke all on function public.create_exam_form_from_question_set_draft(uuid, text, text) from public, anon;
grant execute on function public.get_approved_question_sets_for_exam_assembly() to authenticated;
grant execute on function public.create_exam_form_from_question_set_draft(uuid, text, text) to authenticated;

-- Keep generated local demo attempts out of the normal monitoring list while
-- preserving an explicit opt-in filter for support and QA investigations.
drop function public.get_admin_attempt_monitor(text, text, integer);
create function public.get_admin_attempt_monitor(
  p_status text default null,
  p_search text default null,
  p_limit integer default 100,
  p_include_demo boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor_id uuid := (select auth.uid());
  status_value text := nullif(trim(coalesce(p_status, '')), '');
  search_value text := nullif(trim(coalesce(p_search, '')), '');
  result_json jsonb;
  result_count integer;
begin
  if actor_id is null or not (select private.has_any_role(array['admin'::public.app_role, 'reviewer'::public.app_role])) then
    raise exception 'Exam operations access is required';
  end if;
  if status_value is not null and status_value not in ('created', 'in_progress', 'submitted', 'expired') then
    raise exception 'Attempt status filter is invalid';
  end if;
  if length(coalesce(search_value, '')) > 120 then raise exception 'Search text is too long'; end if;

  select coalesce(jsonb_agg(to_jsonb(page_row) order by page_row.created_at desc), '[]'::jsonb), count(*)::integer
  into result_json, result_count
  from (
    select a.id as attempt_id, a.user_id, p.display_name as learner_name, f.id as exam_form_id,
      f.form_code, a.level::text as level, a.status::text as status, a.attempt_number,
      a.created_at, a.started_at, a.deadline_at, a.submitted_at,
      (select count(*)::integer from public.attempt_sections s where s.attempt_id = a.id) as section_count,
      (select count(*)::integer from public.attempt_sections s where s.attempt_id = a.id and s.status = 'completed') as completed_sections,
      (select s.section_code from public.attempt_sections s where s.attempt_id = a.id and s.status = 'active' order by s.section_order limit 1) as active_section,
      (select count(*)::integer from public.attempt_answers aa where aa.attempt_id = a.id and aa.selected_option_id is not null) as answered_count,
      (select count(*)::integer from public.exam_form_items fi where fi.exam_form_id = f.id) as form_item_count
    from public.exam_attempts a join public.exam_forms f on f.id = a.exam_form_id
    left join public.profiles p on p.user_id = a.user_id
    where (status_value is null or a.status::text = status_value)
      and (coalesce(p_include_demo, false) or not exists (
        select 1 from auth.users u where u.id = a.user_id and lower(u.email) like '%@n5.test'
      ))
      and (search_value is null or f.form_code ilike '%' || search_value || '%'
        or a.user_id::text = search_value or coalesce(p.display_name, '') ilike '%' || search_value || '%')
    order by a.created_at desc limit least(greatest(coalesce(p_limit, 100), 1), 100)
  ) page_row;

  insert into public.admin_audit_events (actor_user_id, action, entity_type, after_state)
  values (actor_id, 'attempt_monitor.viewed', 'exam_attempt', jsonb_build_object(
    'status_filter', status_value, 'search_supplied', search_value is not null,
    'include_demo', coalesce(p_include_demo, false), 'row_count', result_count));
  return result_json;
end;
$$;
revoke all on function public.get_admin_attempt_monitor(text, text, integer, boolean) from public, anon;
grant execute on function public.get_admin_attempt_monitor(text, text, integer, boolean) to authenticated;

commit;
