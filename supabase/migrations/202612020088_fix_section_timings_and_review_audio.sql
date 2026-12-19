-- Align generated blueprint section durations to the official JLPT timing matrix (N5-N1)
-- across all section code variants and expose section listening audio on attempt reviews.

begin;

create or replace function private.jlpt_section_duration_seconds(
  p_level public.jlpt_level,
  p_section_code text
)
returns integer
language sql
immutable
set search_path = ''
as $$
  select case p_level
    when 'N5'::public.jlpt_level then
      case
        when lower(replace(trim(coalesce(p_section_code, '')), '-', '_')) like 'listening%' then 1800
        when lower(replace(trim(coalesce(p_section_code, '')), '-', '_')) in ('vocabulary', 'language_knowledge_vocabulary') then 1200
        else 2400
      end
    when 'N4'::public.jlpt_level then
      case
        when lower(replace(trim(coalesce(p_section_code, '')), '-', '_')) like 'listening%' then 2100
        when lower(replace(trim(coalesce(p_section_code, '')), '-', '_')) in ('vocabulary', 'language_knowledge_vocabulary') then 1500
        else 3300
      end
    when 'N3'::public.jlpt_level then
      case
        when lower(replace(trim(coalesce(p_section_code, '')), '-', '_')) like 'listening%' then 2400
        when lower(replace(trim(coalesce(p_section_code, '')), '-', '_')) in ('vocabulary', 'language_knowledge_vocabulary') then 1800
        else 4200
      end
    when 'N2'::public.jlpt_level then
      case
        when lower(replace(trim(coalesce(p_section_code, '')), '-', '_')) like 'listening%' then 3000
        else 6300
      end
    else
      case
        when lower(replace(trim(coalesce(p_section_code, '')), '-', '_')) like 'listening%' then 3300
        else 6600
      end
  end;
$$;

revoke all on function private.jlpt_section_duration_seconds(public.jlpt_level, text) from public, anon, authenticated;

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
  new_blueprint_id uuid;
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
  values (set_row.level, blueprint_version, 'needs_review', actor_id) returning id into new_blueprint_id;

  insert into public.blueprint_slots (blueprint_id, slot_order, test_section_code, score_category_code,
    item_type_code, question_quota, difficulty_targets, required_asset_types, section_duration_seconds)
  with grouped as (
    select q.test_section_code, q.score_category_code, q.item_type_code, count(*)::integer as quota,
      min(si.position) as first_position
    from public.question_set_items si join public.questions q on q.id = si.question_id
    where si.set_id = p_set_id group by q.test_section_code, q.score_category_code, q.item_type_code
  )
  select new_blueprint_id,
    row_number() over (order by case lower(replace(trim(g.test_section_code), '-', '_'))
      when 'vocabulary' then 1
      when 'language_knowledge_vocabulary' then 1
      when 'grammar_reading' then 2
      when 'language_knowledge_grammar_reading' then 2
      when 'language_knowledge_reading' then 2
      when 'listening' then 3
      else 4 end,
      g.first_position, g.test_section_code, g.score_category_code, g.item_type_code)::integer,
    g.test_section_code, g.score_category_code, g.item_type_code, g.quota, '{}'::jsonb, array[]::text[],
    private.jlpt_section_duration_seconds(set_row.level, g.test_section_code)
  from grouped g;

  perform public.review_exam_blueprint(new_blueprint_id, 'approved', 'Generated from a complete, approved question set.');

  select coalesce(max(f.version), 0) + 1 into form_version from public.exam_forms f where f.form_code = form_code_value;
  insert into public.exam_forms (blueprint_id, level, form_code, version, status, assembly_seed, manifest,
    is_frozen, created_by, access_tier)
  values (new_blueprint_id, set_row.level, form_code_value, form_version, 'draft', gen_random_uuid()::text,
    jsonb_build_object('blueprint_id', new_blueprint_id, 'blueprint_version', blueprint_version,
      'source_question_set_id', p_set_id, 'source_question_set_title', set_row.title,
      'slots', (select jsonb_agg(jsonb_build_object('slot_order', bs.slot_order, 'test_section_code', bs.test_section_code,
        'score_category_code', bs.score_category_code, 'item_type_code', bs.item_type_code,
        'question_quota', bs.question_quota, 'section_duration_seconds', bs.section_duration_seconds,
        'required_asset_types', bs.required_asset_types) order by bs.slot_order)
        from public.blueprint_slots bs where bs.blueprint_id = new_blueprint_id)),
    false, actor_id, p_access_tier) returning id into form_id;
  insert into public.exam_form_items (exam_form_id, question_id, position)
  select form_id, si.question_id, row_number() over (order by si.position, si.question_id)::integer
  from public.question_set_items si where si.set_id = p_set_id;

  select bs.test_section_code into listening_section_code from public.blueprint_slots bs
  where bs.blueprint_id = new_blueprint_id and bs.test_section_code like 'listening%'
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
  values (actor_id, 'exam_blueprint.approved_from_question_set', 'exam_blueprint', new_blueprint_id,
    jsonb_build_object('level', set_row.level, 'version', blueprint_version, 'question_set_id', p_set_id,
      'admin_self_review_override', true));
  insert into public.admin_audit_events (actor_user_id, action, entity_type, entity_id, after_state)
  values (actor_id, 'exam_form.draft_created_from_question_set', 'exam_form', form_id,
    jsonb_build_object('blueprint_id', new_blueprint_id, 'question_set_id', p_set_id,
      'form_code', form_code_value, 'version', form_version, 'access_tier', p_access_tier,
      'question_count', question_count));
  return form_id;
end;
$$;

revoke all on function public.create_exam_form_from_question_set_draft(uuid, text, text) from public, anon;
grant execute on function public.create_exam_form_from_question_set_draft(uuid, text, text) to authenticated;

create or replace function public.get_attempt_review_section_audio(p_attempt_id uuid)
returns table (
  section_code text,
  storage_path text,
  media_type text,
  file_name text,
  duration_seconds numeric,
  cue_map jsonb
)
language sql
stable
security definer
set search_path = ''
as $$
  with target_attempt as (
    select a.*
    from public.exam_attempts a
    where a.id = p_attempt_id
      and a.user_id = (select auth.uid())
      and a.status in ('submitted'::public.attempt_status, 'expired'::public.attempt_status)
  ),
  snapshot_audio as (
    select
      section_audio.section_code,
      section_audio.audio ->> 'storage_path' as storage_path,
      coalesce(section_audio.audio ->> 'media_type', 'audio/mpeg') as media_type,
      section_audio.audio ->> 'file_name' as file_name,
      nullif(section_audio.audio ->> 'duration_seconds', '')::numeric as duration_seconds,
      coalesce(section_audio.audio -> 'cue_map', '[]'::jsonb) as cue_map,
      a.form_snapshot
    from target_attempt a
    cross join lateral jsonb_each(coalesce(a.form_snapshot -> 'section_audio', '{}'::jsonb)) section_audio(section_code, audio)
    where nullif(section_audio.audio ->> 'storage_path', '') is not null
  ),
  fallback_audio as (
    select
      fa.section_code,
      ca.storage_path,
      ca.media_type,
      ca.file_name,
      ca.duration_seconds,
      coalesce(fa.cue_map, '[]'::jsonb) as cue_map,
      a.form_snapshot
    from target_attempt a
    join public.exam_form_section_audio fa on fa.exam_form_id = a.exam_form_id
    join public.content_assets ca on ca.id = fa.asset_id
    where not exists (select 1 from snapshot_audio)
      and ca.status in ('approved'::public.content_status, 'eligible_for_exam'::public.content_status)
      and ca.media_type like 'audio/%'
  ),
  combined as (
    select * from snapshot_audio
    union all
    select * from fallback_audio
  )
  select
    c.section_code,
    c.storage_path,
    c.media_type,
    c.file_name,
    c.duration_seconds,
    coalesce((
      select jsonb_agg(
        cue.value || coalesce((
          select jsonb_build_object('question_id', item.value ->> 'question_id')
          from jsonb_array_elements(coalesce(c.form_snapshot -> 'items', '[]'::jsonb)) item
          where item.value ->> 'form_item_id' = cue.value ->> 'form_item_id'
          limit 1
        ), '{}'::jsonb)
        order by coalesce((cue.value ->> 'start_ms')::integer, 0)
      )
      from jsonb_array_elements(c.cue_map) cue(value)
    ), '[]'::jsonb) as cue_map
  from combined c
  order by c.section_code;
$$;

revoke all on function public.get_attempt_review_section_audio(uuid) from public, anon;
grant execute on function public.get_attempt_review_section_audio(uuid) to authenticated;

commit;
