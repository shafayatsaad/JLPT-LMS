begin;

create or replace function public.review_question(p_question_id uuid, p_decision text, p_notes text default null)
returns public.content_status
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor_id uuid := (select auth.uid());
  question_row public.questions%rowtype;
  next_status public.content_status;
  admin_self_review boolean;
begin
  if actor_id is null or not (select private.has_any_role(array['reviewer'::public.app_role, 'admin'::public.app_role])) then raise exception 'Reviewer role required'; end if;
  if p_decision not in ('approved', 'rejected', 'needs_changes') then raise exception 'Unsupported question review decision'; end if;
  if length(coalesce(p_notes, '')) > 2000 then raise exception 'Review notes are limited to 2000 characters'; end if;
  if p_decision in ('rejected', 'needs_changes') and length(trim(coalesce(p_notes, ''))) < 5 then raise exception 'Explain why the question is being returned or rejected'; end if;

  select q.* into question_row from public.questions q where q.id = p_question_id for update;
  if not found or question_row.status <> 'needs_review'::public.content_status then raise exception 'Question is not awaiting review'; end if;
  admin_self_review := question_row.authored_by = actor_id and (select private.has_role('admin'::public.app_role));
  if question_row.authored_by = actor_id and not admin_self_review then raise exception 'Authors cannot review their own questions'; end if;
  if p_decision = 'approved' and not exists (
    select 1 from public.question_answer_keys ak where ak.question_id = p_question_id and exists (
      select 1 from jsonb_array_elements(question_row.options) option_rows(value) where value ->> 'id' = ak.correct_option_id
    )
  ) then raise exception 'A valid answer key is required before approval'; end if;

  next_status := case p_decision when 'approved' then 'approved'::public.content_status when 'rejected' then 'rejected'::public.content_status else 'draft'::public.content_status end;
  insert into public.question_reviews (question_id, reviewer_id, decision, notes) values (p_question_id, actor_id, p_decision, nullif(trim(p_notes), ''));
  update public.questions set status = next_status where id = p_question_id;
  insert into public.admin_audit_events (actor_user_id, action, entity_type, entity_id, before_state, after_state)
  values (actor_id, 'question_review.' || p_decision, 'question', p_question_id,
    jsonb_build_object('status', question_row.status),
    jsonb_build_object('status', next_status, 'notes', nullif(trim(p_notes), ''), 'admin_self_review_override', admin_self_review));
  return next_status;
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
    'source_files', coalesce((select jsonb_agg(jsonb_build_object('id', f.id, 'file_name', f.file_name, 'media_type', f.media_type, 'file_size_bytes', f.file_size_bytes, 'document_role', f.document_role, 'section_code', f.section_code, 'storage_path', f.storage_path, 'created_at', f.created_at) order by f.created_at, f.file_name)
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
      from public.question_set_items si join public.questions q on q.id = si.question_id where si.set_id = p_set_id
    ), '[]'::jsonb)
  );
end;
$$;

revoke all on function public.get_question_set_detail(uuid) from public, anon;
grant execute on function public.get_question_set_detail(uuid) to authenticated;

create or replace function public.review_question_set_section(
  p_set_id uuid,
  p_section_code text,
  p_decision text,
  p_notes text default null
)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor_id uuid := (select auth.uid());
  set_row public.question_sets%rowtype;
  item_row record;
  pending_count integer := 0;
  reviewed_count integer := 0;
  admin_self_review boolean := false;
begin
  if actor_id is null or not (select private.has_any_role(array['reviewer'::public.app_role, 'admin'::public.app_role])) then raise exception 'Question reviewer role required'; end if;
  if p_decision not in ('approved', 'rejected', 'needs_changes') then raise exception 'Unsupported section review decision'; end if;
  if nullif(trim(coalesce(p_section_code, '')), '') is null or length(p_section_code) > 80 then raise exception 'Choose a valid question section'; end if;
  if length(coalesce(p_notes, '')) > 2000 or (p_decision in ('rejected', 'needs_changes') and length(trim(coalesce(p_notes, ''))) < 5) then raise exception 'Explain why the section is being returned or rejected'; end if;

  select * into set_row from public.question_sets where id = p_set_id for update;
  if not found or set_row.archived_at is not null then raise exception 'Active question set not found'; end if;
  if set_row.is_legacy then raise exception 'Legacy groups are not complete exam papers'; end if;

  select count(*)::integer into pending_count
  from public.question_set_items si
  join public.questions q on q.id = si.question_id
  where si.set_id = p_set_id and q.test_section_code = p_section_code and q.status = 'needs_review';
  if pending_count = 0 then raise exception 'This section has no questions awaiting review'; end if;

  for item_row in
    select q.id, q.authored_by
    from public.question_set_items si
    join public.questions q on q.id = si.question_id
    where si.set_id = p_set_id and q.test_section_code = p_section_code and q.status = 'needs_review'
    order by si.position
    for update of q
  loop
    admin_self_review := admin_self_review or item_row.authored_by = actor_id;
    perform public.review_question(item_row.id, p_decision, p_notes);
    reviewed_count := reviewed_count + 1;
  end loop;

  update public.question_sets set updated_at = clock_timestamp() where id = p_set_id;
  insert into public.admin_audit_events (actor_user_id, action, entity_type, entity_id, after_state)
  values (actor_id, 'question_set.section_reviewed.' || p_decision, 'question_set', p_set_id,
    jsonb_build_object('section_code', p_section_code, 'question_count', reviewed_count,
      'notes', nullif(trim(p_notes), ''), 'admin_self_review_override', admin_self_review));
  return reviewed_count;
end;
$$;

revoke all on function public.review_question_set_section(uuid, text, text, text) from public, anon;
grant execute on function public.review_question_set_section(uuid, text, text, text) to authenticated;

-- Candidates may end a non-listening section early. Listening remains locked
-- until its complete approved recording has finished; every next section keeps
-- the configured break and its server-managed timing.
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
begin
  if actor_id is null then raise exception 'Sign in before changing sections'; end if;
  select a.* into attempt_row from public.exam_attempts a
  where a.id = p_attempt_id and a.user_id = actor_id for update;
  if not found then raise exception 'Exam attempt was not found'; end if;
  if attempt_row.status <> 'in_progress' then return jsonb_build_object('status', attempt_row.status, 'section_advanced', false); end if;
  perform private.catch_up_exam_sections(p_attempt_id, actor_id);
  select a.* into attempt_row from public.exam_attempts a where a.id = p_attempt_id;
  if attempt_row.status <> 'in_progress' then return jsonb_build_object('status', attempt_row.status, 'section_advanced', false); end if;
  if attempt_row.break_deadline_at is not null then
    return jsonb_build_object('status', 'in_progress', 'section_advanced', false, 'break_deadline_at', attempt_row.break_deadline_at);
  end if;
  select s.* into active_section from public.attempt_sections s
  where s.attempt_id = p_attempt_id and s.status = 'active' for update;
  if not found then return jsonb_build_object('status', 'in_progress', 'section_advanced', false); end if;

  if attempt_row.form_snapshot -> 'section_audio' -> active_section.section_code is not null
    and not exists (
      select 1 from public.attempt_section_audio_playbacks playback
      where playback.attempt_id = p_attempt_id and playback.section_code = active_section.section_code
        and playback.status = 'completed'
    ) then raise exception 'Finish the complete listening recording before advancing this section'; end if;

  return public.advance_exam_section_before_time_gate(p_attempt_id);
end;
$$;
revoke all on function public.advance_exam_section(uuid) from public, anon;
grant execute on function public.advance_exam_section(uuid) to authenticated;

commit;
