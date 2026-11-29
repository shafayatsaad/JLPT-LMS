begin;

select plan(24);

insert into auth.users (id, email)
values
  ('81000000-0000-4000-8000-000000000001', 'section-audio-learner@example.test'),
  ('81000000-0000-4000-8000-000000000002', 'section-audio-editor@example.test'),
  ('81000000-0000-4000-8000-000000000003', 'section-audio-reviewer@example.test');

insert into public.user_roles (user_id, role)
values
  ('81000000-0000-4000-8000-000000000002', 'content_editor'),
  ('81000000-0000-4000-8000-000000000003', 'reviewer');

insert into storage.objects (bucket_id, name, owner, metadata)
values (
  'jlpt-question-assets',
  '81000000-0000-4000-8000-000000000002/exam-audio/workflow-test.mp3',
  '81000000-0000-4000-8000-000000000002',
  '{"mimetype":"audio/mpeg","size":1024}'::jsonb
);

insert into public.content_assets (
  id, storage_path, media_type, duration_seconds, status, uploaded_by,
  file_name, file_size_bytes, processing_status
)
values (
  '82000000-0000-4000-8000-000000000001',
  '81000000-0000-4000-8000-000000000002/exam-audio/workflow-test.mp3',
  'audio/mpeg', 10, 'draft', '81000000-0000-4000-8000-000000000002',
  'workflow-test.mp3', 1024, 'stored'
);

insert into public.exam_blueprints (id, level, version, status, created_by)
values ('83000000-0000-4000-8000-000000000001', 'N5', 997, 'draft', '81000000-0000-4000-8000-000000000002');

insert into public.blueprint_slots (
  id, blueprint_id, slot_order, test_section_code, score_category_code,
  item_type_code, question_quota, section_duration_seconds
)
values (
  '84000000-0000-4000-8000-000000000001',
  '83000000-0000-4000-8000-000000000001', 1, 'listening', 'listening',
  'quick-response', 1, 60
);

update public.exam_blueprints set status = 'approved'
where id = '83000000-0000-4000-8000-000000000001';

insert into public.questions (
  id, content_key, revision, level, test_section_code, score_category_code,
  item_type_code, prompt, options, status, authored_by
)
values (
  '85000000-0000-4000-8000-000000000001',
  '86000000-0000-4000-8000-000000000001', 1, 'N5', 'listening', 'listening',
  'quick-response', '[{"type":"text","text":"会話を聞いてください。"}]'::jsonb,
  '[{"id":"A","content":[{"type":"text","text":"答え一"}]},{"id":"B","content":[{"type":"text","text":"答え二"}]}]'::jsonb,
  'eligible_for_exam', '81000000-0000-4000-8000-000000000001'
);

insert into public.question_answer_keys (question_id, correct_option_id, explanation)
values ('85000000-0000-4000-8000-000000000001', 'A', '{}'::jsonb);

insert into public.exam_forms (
  id, blueprint_id, level, form_code, version, status, is_frozen,
  access_tier, created_by
)
values (
  '87000000-0000-4000-8000-000000000001',
  '83000000-0000-4000-8000-000000000001', 'N5', 'N5-AUDIO-WORKFLOW-TEST', 997,
  'draft', false, 'free', '81000000-0000-4000-8000-000000000002'
);

insert into public.exam_form_items (id, exam_form_id, question_id, position)
values (
  '88000000-0000-4000-8000-000000000001',
  '87000000-0000-4000-8000-000000000001',
  '85000000-0000-4000-8000-000000000001', 1
);

set local role authenticated;
set local request.jwt.claim.sub = '81000000-0000-4000-8000-000000000002';
set local request.jwt.claims = '{"sub":"81000000-0000-4000-8000-000000000002","aal":"aal2"}';

select is(public.submit_content_asset_for_review('82000000-0000-4000-8000-000000000001'), 'needs_review'::public.content_status,
  'a registered complete listening recording can enter independent media review without a question link');

reset role;
reset request.jwt.claim.sub;
reset request.jwt.claims;
set local role authenticated;
set local request.jwt.claim.sub = '81000000-0000-4000-8000-000000000003';
set local request.jwt.claims = '{"sub":"81000000-0000-4000-8000-000000000003","aal":"aal2"}';

select is((select queue.purpose from public.get_content_asset_review_queue() queue
  where queue.id = '82000000-0000-4000-8000-000000000001'), 'full_section_audio',
  'the existing media review queue exposes unlinked full-section recordings');

select is(public.review_content_asset('82000000-0000-4000-8000-000000000001', 'approved', 'QA verified the complete original recording.'), 'approved'::public.content_status,
  'a different reviewer can approve the private complete recording');

reset role;
reset request.jwt.claim.sub;
reset request.jwt.claims;
set local role authenticated;
set local request.jwt.claim.sub = '81000000-0000-4000-8000-000000000002';
set local request.jwt.claims = '{"sub":"81000000-0000-4000-8000-000000000002","aal":"aal2"}';

select is(public.set_exam_form_section_audio(
  '87000000-0000-4000-8000-000000000001', 'listening', '82000000-0000-4000-8000-000000000001',
  '[{"start_ms":0,"end_ms":1000,"target_type":"instruction","label":"Listen to the instructions"},{"start_ms":1200,"end_ms":2500,"target_type":"question","form_item_id":"88000000-0000-4000-8000-000000000001","label":"Question 1"}]'::jsonb,
  'one_recovery'
), true, 'an editor assigns one complete approved recording and optional timestamp cues');

reset role;
reset request.jwt.claim.sub;
reset request.jwt.claims;
update public.content_assets set status = 'retired'
where id = '82000000-0000-4000-8000-000000000001';
set local role authenticated;
set local request.jwt.claim.sub = '81000000-0000-4000-8000-000000000002';
set local request.jwt.claims = '{"sub":"81000000-0000-4000-8000-000000000002","aal":"aal2"}';
select throws_ok(
  $$select public.request_question_asset_delete('82000000-0000-4000-8000-000000000001')$$,
  'P0001', 'This media is referenced by an exam form and cannot be deleted',
  'an exam-linked full recording cannot be deleted even if its asset is retired'
);
reset role;
reset request.jwt.claim.sub;
reset request.jwt.claims;
update public.content_assets set status = 'approved'
where id = '82000000-0000-4000-8000-000000000001';
set local role authenticated;
set local request.jwt.claim.sub = '81000000-0000-4000-8000-000000000002';
set local request.jwt.claims = '{"sub":"81000000-0000-4000-8000-000000000002","aal":"aal2"}';

select throws_ok(
  $$select public.set_exam_form_section_audio(
    '87000000-0000-4000-8000-000000000001', 'listening', '82000000-0000-4000-8000-000000000001',
    '[{"start_ms":0,"end_ms":11000,"target_type":"instruction","label":"Too long"}]'::jsonb,
    'no_replay'
  )$$,
  'P0001', 'Cue timestamps must be positive, increasing, and inside the recording',
  'timestamps outside the full recording are rejected');

reset role;
reset request.jwt.claim.sub;
reset request.jwt.claims;

update public.exam_forms
set status = 'published', is_frozen = true, published_at = now()
where id = '87000000-0000-4000-8000-000000000001';

set local role authenticated;
set local request.jwt.claim.sub = '81000000-0000-4000-8000-000000000001';
set local request.jwt.claims = '{"sub":"81000000-0000-4000-8000-000000000001","aal":"aal1"}';

select ok(public.start_exam_attempt(
  '87000000-0000-4000-8000-000000000001', '89000000-0000-4000-8000-000000000001'
) is not null, 'a learner can start the published exam');

select ok((
  select form_snapshot -> 'section_audio' -> 'listening' ->> 'storage_path'
    = '81000000-0000-4000-8000-000000000002/exam-audio/workflow-test.mp3'
    and jsonb_array_length(form_snapshot -> 'section_audio' -> 'listening' -> 'cue_map') = 2
  from public.exam_attempts
  where user_id = auth.uid() and exam_form_id = '87000000-0000-4000-8000-000000000001'
), 'a new attempt freezes the approved source and cue map into its snapshot');

set local role authenticated;
set local request.jwt.claim.sub = '81000000-0000-4000-8000-000000000001';
set local request.jwt.claims = '{"sub":"81000000-0000-4000-8000-000000000001","aal":"aal1"}';

select ok(public.begin_exam_preparation(
  (select id from public.exam_attempts where user_id = auth.uid() and exam_form_id = '87000000-0000-4000-8000-000000000001'),
  'Audio Candidate', 'N5-A1'
) is not null, 'candidate details start the timed exam preparation flow');

reset role;
reset request.jwt.claim.sub;
reset request.jwt.claims;
update public.exam_attempts
set preparation_deadline_at = clock_timestamp() - interval '1 second'
where user_id = '81000000-0000-4000-8000-000000000001'
  and exam_form_id = '87000000-0000-4000-8000-000000000001';

set local role authenticated;
set local request.jwt.claim.sub = '81000000-0000-4000-8000-000000000001';
set local request.jwt.claims = '{"sub":"81000000-0000-4000-8000-000000000001","aal":"aal1"}';

select is(
  public.get_exam_attempt_payload((select id from public.exam_attempts where user_id = auth.uid() and exam_form_id = '87000000-0000-4000-8000-000000000001')) -> 'section_audio' -> 'listening' ->> 'playback_status',
  'not_started', 'the active section payload exposes its full recording and playback status');

select ok(public.claim_exam_section_audio_playback(
  (select id from public.exam_attempts where user_id = auth.uid() and exam_form_id = '87000000-0000-4000-8000-000000000001'), 'listening', false
), 'the learner explicitly claims the first playback');

select is(public.claim_exam_section_audio_playback(
  (select id from public.exam_attempts where user_id = auth.uid() and exam_form_id = '87000000-0000-4000-8000-000000000001'), 'listening', false
), false, 'refresh or repeated start does not silently restart the recording');

select ok(public.save_exam_answer(
  (select id from public.exam_attempts where user_id = auth.uid() and exam_form_id = '87000000-0000-4000-8000-000000000001'),
  '88000000-0000-4000-8000-000000000001', 'B', 3
) is not null, 'answers can be saved while the full recording plays');

select ok(public.record_exam_section_audio_event(
  (select id from public.exam_attempts where user_id = auth.uid() and exam_form_id = '87000000-0000-4000-8000-000000000001'),
  'listening', 'buffering', 2400
), 'buffering and current position are recorded without interrupting answer saving');

select throws_ok(
  $$select public.advance_exam_section((select id from public.exam_attempts where user_id = auth.uid() and exam_form_id = '87000000-0000-4000-8000-000000000001'))$$,
  'P0001', 'Finish the complete listening recording before advancing this section',
  'learners cannot skip a configured full recording');

select ok(public.record_exam_section_audio_event(
  (select id from public.exam_attempts where user_id = auth.uid() and exam_form_id = '87000000-0000-4000-8000-000000000001'),
  'listening', 'interrupted', 3200
), 'an interruption updates playback state and is audited');

select ok(public.claim_exam_section_audio_playback(
  (select id from public.exam_attempts where user_id = auth.uid() and exam_form_id = '87000000-0000-4000-8000-000000000001'), 'listening', true
), 'a configured one-time recovery must be explicitly claimed');

select is((
  public.get_exam_attempt_payload((select id from public.exam_attempts where user_id = auth.uid() and exam_form_id = '87000000-0000-4000-8000-000000000001'))
    -> 'section_audio' -> 'listening' ->> 'recovery_count'
), '1', 'the learner payload confirms that recovery is counted once per section');

select throws_ok(
  $$select public.complete_exam_section_audio_playback((select id from public.exam_attempts where user_id = auth.uid() and exam_form_id = '87000000-0000-4000-8000-000000000001'), 'listening', 10000)$$,
  'P0001', 'The full listening recording has not played for its verified duration',
  'the server rejects an early completion event');

reset role;
reset request.jwt.claim.sub;
reset request.jwt.claims;
update public.attempt_section_audio_playbacks
set last_started_at = clock_timestamp() - interval '10 seconds'
where attempt_id = (select id from public.exam_attempts where user_id = '81000000-0000-4000-8000-000000000001' and exam_form_id = '87000000-0000-4000-8000-000000000001')
  and section_code = 'listening';

set local role authenticated;
set local request.jwt.claim.sub = '81000000-0000-4000-8000-000000000001';
set local request.jwt.claims = '{"sub":"81000000-0000-4000-8000-000000000001","aal":"aal1"}';

select ok(public.complete_exam_section_audio_playback(
  (select id from public.exam_attempts where user_id = auth.uid() and exam_form_id = '87000000-0000-4000-8000-000000000001'), 'listening', 10000
), 'completion is accepted only after the configured recording duration has elapsed');

select throws_ok(
  $$select public.save_exam_answer((select id from public.exam_attempts where user_id = auth.uid() and exam_form_id = '87000000-0000-4000-8000-000000000001'), '88000000-0000-4000-8000-000000000001', 'A', 10)$$,
  'P0001', 'Answers are locked after the complete listening recording finishes',
  'answers lock when the full listening recording completes');

select throws_ok(
  $$select public.claim_exam_section_audio_playback((select id from public.exam_attempts where user_id = auth.uid() and exam_form_id = '87000000-0000-4000-8000-000000000001'), 'listening', true)$$,
  'P0001', 'This listening recording has already finished',
  'a completed section cannot be replayed');

select ok((public.advance_exam_section(
  (select id from public.exam_attempts where user_id = auth.uid() and exam_form_id = '87000000-0000-4000-8000-000000000001')
) ->> 'finished_sections')::boolean, 'the server advances only after full playback completion');

reset role;
reset request.jwt.claim.sub;
reset request.jwt.claims;

select is((
  select count(*)::integer from public.attempt_section_audio_events
  where attempt_id = (select id from public.exam_attempts where user_id = '81000000-0000-4000-8000-000000000001' and exam_form_id = '87000000-0000-4000-8000-000000000001')
), 5, 'start, buffering, interruption, recovery and completion leave an audit trail');

select * from finish();
rollback;
