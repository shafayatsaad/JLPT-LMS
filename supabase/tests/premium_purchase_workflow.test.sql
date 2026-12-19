begin;

select plan(21);

insert into auth.users (id, email)
values
  ('99000000-0000-4000-8000-000000000001', 'premium-workflow-learner@example.test'),
  ('99000000-0000-4000-8000-000000000002', 'premium-workflow-admin@example.test');

insert into public.user_roles (user_id, role)
values
  ('99000000-0000-4000-8000-000000000001', 'student'),
  ('99000000-0000-4000-8000-000000000002', 'admin')
on conflict (user_id, role) do nothing;

insert into public.plans (id, code, name, name_bn, price, currency, duration_days, features, is_active)
values (
  '99000000-0000-4000-8000-000000000003', 'premium_workflow_test', 'Premium workflow test', 'প্রিমিয়াম পরীক্ষা',
  10, 'BDT', 30, '{"published_full_mocks":true,"full_practice":true}'::jsonb, true
);

update public.manual_payment_settings
set is_enabled = true,
    recipient_display_name = 'Local workflow test',
    recipient_number = '00000000000',
    recipient_account_type = 'Local test only',
    instructions_en = 'Test checkout only; no funds will be collected.',
    instructions_bn = 'শুধু পরীক্ষা; কোনো অর্থ নেওয়া হবে না.'
where id = 1;

insert into public.exam_blueprints (id, level, version, status, created_by)
values ('99000000-0000-4000-8000-000000000004', 'N5', 990, 'draft', '99000000-0000-4000-8000-000000000002');

insert into public.blueprint_slots (
  id, blueprint_id, slot_order, test_section_code, score_category_code, item_type_code,
  question_quota, section_duration_seconds
)
values (
  '99000000-0000-4000-8000-000000000005', '99000000-0000-4000-8000-000000000004',
  1, 'vocabulary', 'language-knowledge-reading', 'kanji_reading', 1, 120
);

update public.exam_blueprints set status = 'approved'
where id = '99000000-0000-4000-8000-000000000004';

insert into public.questions (
  id, content_key, revision, level, test_section_code, score_category_code, item_type_code,
  prompt, options, status, authored_by, rights_notes
)
values (
  '99000000-0000-4000-8000-000000000006', '99000000-0000-4000-8000-000000000007', 1,
  'N5', 'vocabulary', 'language-knowledge-reading', 'kanji_reading',
  '[{"type":"text","text":"「水」は何と読みますか。"}]'::jsonb,
  '[{"id":"A","content":[{"type":"text","text":"みず"}]},{"id":"B","content":[{"type":"text","text":"みせ"}]}]'::jsonb,
  'eligible_for_exam', '99000000-0000-4000-8000-000000000002', 'Original test fixture.'
);

insert into public.question_answer_keys (question_id, correct_option_id, explanation)
values ('99000000-0000-4000-8000-000000000006', 'A', '{"correctAnswer":"水 is read みず."}'::jsonb);

insert into public.exam_forms (
  id, blueprint_id, level, form_code, version, status, is_frozen, published_at, access_tier, created_by
)
values (
  '99000000-0000-4000-8000-000000000008', '99000000-0000-4000-8000-000000000004',
  'N5', 'N5-PREMIUM-WORKFLOW-TEST', 990, 'draft', false, null, 'premium',
  '99000000-0000-4000-8000-000000000002'
);

insert into public.exam_form_items (id, exam_form_id, question_id, position)
values (
  '99000000-0000-4000-8000-000000000009', '99000000-0000-4000-8000-000000000008',
  '99000000-0000-4000-8000-000000000006', 1
);

update public.exam_forms
set status = 'published', is_frozen = true, published_at = now()
where id = '99000000-0000-4000-8000-000000000008';

insert into public.exam_blueprints (id, level, version, status, created_by)
values ('99000000-0000-4000-8000-000000000024', 'N4', 990, 'draft', '99000000-0000-4000-8000-000000000002');

insert into public.blueprint_slots (
  id, blueprint_id, slot_order, test_section_code, score_category_code, item_type_code,
  question_quota, section_duration_seconds
)
values (
  '99000000-0000-4000-8000-000000000025', '99000000-0000-4000-8000-000000000024',
  1, 'vocabulary', 'language-knowledge-reading', 'kanji_reading', 1, 120
);

update public.exam_blueprints set status = 'approved'
where id = '99000000-0000-4000-8000-000000000024';

insert into public.questions (
  id, content_key, revision, level, test_section_code, score_category_code, item_type_code,
  prompt, options, status, authored_by, rights_notes
)
values (
  '99000000-0000-4000-8000-000000000026', '99000000-0000-4000-8000-000000000027', 1,
  'N4', 'vocabulary', 'language-knowledge-reading', 'kanji_reading',
  '[{"type":"text","text":"「山」は何と読みますか。"}]'::jsonb,
  '[{"id":"A","content":[{"type":"text","text":"やま"}]},{"id":"B","content":[{"type":"text","text":"かわ"}]}]'::jsonb,
  'eligible_for_exam', '99000000-0000-4000-8000-000000000002', 'Original test fixture.'
);

insert into public.question_answer_keys (question_id, correct_option_id, explanation)
values ('99000000-0000-4000-8000-000000000026', 'A', '{"correctAnswer":"山 is read やま."}'::jsonb);

insert into public.exam_forms (
  id, blueprint_id, level, form_code, version, status, is_frozen, published_at, access_tier, created_by
)
values (
  '99000000-0000-4000-8000-000000000028', '99000000-0000-4000-8000-000000000024',
  'N4', 'N4-PREMIUM-WORKFLOW-TEST', 990, 'draft', false, null, 'premium',
  '99000000-0000-4000-8000-000000000002'
);

insert into public.exam_form_items (id, exam_form_id, question_id, position)
values (
  '99000000-0000-4000-8000-000000000029', '99000000-0000-4000-8000-000000000028',
  '99000000-0000-4000-8000-000000000026', 1
);

update public.exam_forms
set status = 'published', is_frozen = true, published_at = now()
where id = '99000000-0000-4000-8000-000000000028';

set local role authenticated;
set local request.jwt.claims = '{"sub":"99000000-0000-4000-8000-000000000001","role":"authenticated"}';
set local request.jwt.claim.sub = '99000000-0000-4000-8000-000000000001';

select throws_ok(
  $$select public.start_exam_attempt('99000000-0000-4000-8000-000000000008', '99000000-0000-4000-8000-000000000010')$$,
  'P0001', 'Premium access is required for this exam',
  'the premium mock remains locked before purchase approval'
);

create temporary table premium_first_request on commit drop as
select public.create_payment_request(
  '99000000-0000-4000-8000-000000000003', 'Workflow Learner', '00000000000',
  'PREMIUM-WORKFLOW-001', null, now(), 'Local test purchase', true,
  '99000000-0000-4000-8000-000000000011', 'N5'::public.jlpt_level
) as id;

select is(
  (select status::text from public.payment_submissions where id = (select id from premium_first_request)),
  'pending', 'checkout creates a pending payment request'
);
select is(
  (select (plan_snapshot ->> 'duration_days')::integer from public.payment_submissions where id = (select id from premium_first_request)),
  30, 'the request snapshots the selected plan duration'
);
select is(
  public.create_payment_request(
    '99000000-0000-4000-8000-000000000003', 'Workflow Learner', '00000000000',
    'PREMIUM-WORKFLOW-IGNORED', null, now(), 'Retry same key', true,
    '99000000-0000-4000-8000-000000000011', 'N5'::public.jlpt_level
  ), (select id from premium_first_request), 'retrying checkout with its idempotency key returns one request'
);

reset role;
set local role authenticated;
set local request.jwt.claims = '{"sub":"99000000-0000-4000-8000-000000000002","role":"authenticated","aal":"aal2"}';
set local request.jwt.claim.sub = '99000000-0000-4000-8000-000000000002';
select ok(private.has_any_role(array['admin'::public.app_role]), 'the review fixture is authorized as staff');
select public.review_payment_request(
  (select id from premium_first_request), 'approve', 'Verified local test purchase', null, null, null
);

reset role;
select is(
  (select status::text from public.payment_submissions where id = (select id from premium_first_request)),
  'verified', 'staff approval verifies the payment request'
);
select is(
  (select count(*)::integer from public.user_entitlements where source_payment_submission_id = (select id from premium_first_request) and status = 'active'),
  1, 'approval creates one active entitlement'
);
select is(
  (select extract(epoch from (ends_at - starts_at))::integer from public.user_entitlements where source_payment_submission_id = (select id from premium_first_request)),
  30 * 86400, 'the premium entitlement lasts the full selected 30 days'
);
set local role authenticated;
set local request.jwt.claims = '{"sub":"99000000-0000-4000-8000-000000000002","role":"authenticated","aal":"aal2"}';
set local request.jwt.claim.sub = '99000000-0000-4000-8000-000000000002';
select is(
  (public.review_payment_request(
    (select id from premium_first_request), 'approve', 'Idempotent approval retry', null, null, null
  ) ->> 'idempotent'), 'true', 'repeating an approval is idempotent'
);
reset role;
select is(
  (select count(*)::integer from public.user_entitlements where source_payment_submission_id = (select id from premium_first_request)),
  1, 'an approval retry does not grant duplicate premium time'
);

reset role;
set local role authenticated;
set local request.jwt.claims = '{"sub":"99000000-0000-4000-8000-000000000001","role":"authenticated"}';
set local request.jwt.claim.sub = '99000000-0000-4000-8000-000000000001';

create temporary table premium_first_attempt on commit drop as
select public.start_exam_attempt(
  '99000000-0000-4000-8000-000000000008', '99000000-0000-4000-8000-000000000012'
) as id;
select ok(
  public.begin_exam_preparation((select id from premium_first_attempt), 'Workflow Learner', 'TEST-001') is not null,
  'approved premium access starts the published mock after candidate confirmation'
);
select is(
  (select count(*)::integer from public.attempt_sections where attempt_id = (select id from premium_first_attempt) and status = 'active'),
  1, 'the purchased learner enters the first timed exam section'
);

select throws_ok(
  $$select public.start_exam_attempt('99000000-0000-4000-8000-000000000028', '99000000-0000-4000-8000-000000000030')$$,
  'P0001', 'Premium access is required for this exam',
  'an N5 premium entitlement does not unlock N4 premium mocks'
);

create temporary table premium_second_request on commit drop as
select public.create_payment_request(
  '99000000-0000-4000-8000-000000000003', 'Workflow Learner', '00000000000',
  'PREMIUM-WORKFLOW-002', null, now(), 'Second local test purchase', true,
  '99000000-0000-4000-8000-000000000013', 'N5'::public.jlpt_level
) as id;

reset role;
set local role authenticated;
set local request.jwt.claims = '{"sub":"99000000-0000-4000-8000-000000000002","role":"authenticated","aal":"aal2"}';
set local request.jwt.claim.sub = '99000000-0000-4000-8000-000000000002';
select public.review_payment_request(
  (select id from premium_second_request), 'approve', 'Verified second local purchase', null, null, null
);

reset role;
select is(
  (select count(*)::integer from public.user_entitlements where user_id = '99000000-0000-4000-8000-000000000001' and status = 'active'),
  2, 'a second approved purchase is recorded as a second entitlement'
);
select is(
  (select second.starts_at = first.ends_at
   from public.user_entitlements first
   join public.user_entitlements second on second.source_payment_submission_id = (select id from premium_second_request)
   where first.source_payment_submission_id = (select id from premium_first_request)),
  true, 'a later same-level purchase begins when the existing entitlement for that level expires'
);
select is(
  (select extract(epoch from (ends_at - starts_at))::integer from public.user_entitlements where source_payment_submission_id = (select id from premium_second_request)),
  30 * 86400, 'the second purchase also retains its full selected duration'
);

set local role authenticated;
set local request.jwt.claims = '{"sub":"99000000-0000-4000-8000-000000000001","role":"authenticated"}';
set local request.jwt.claim.sub = '99000000-0000-4000-8000-000000000001';
create temporary table premium_n4_request on commit drop as
select public.create_payment_request(
  '99000000-0000-4000-8000-000000000003', 'Workflow Learner', '00000000000',
  'PREMIUM-WORKFLOW-N4', null, now(), 'Single-level N4 purchase', true,
  '99000000-0000-4000-8000-000000000031', 'N4'::public.jlpt_level
) as id;

reset role;
set local role authenticated;
set local request.jwt.claims = '{"sub":"99000000-0000-4000-8000-000000000002","role":"authenticated","aal":"aal2"}';
set local request.jwt.claim.sub = '99000000-0000-4000-8000-000000000002';
select public.review_payment_request(
  (select id from premium_n4_request), 'approve', 'Verified N4 purchase', null, null, null
);

reset role;
select is(
  (select target_level::text from public.user_entitlements where source_payment_submission_id = (select id from premium_n4_request)),
  'N4', 'approved purchase records its chosen single target level'
);
select is(
  (select n4.starts_at < n5.ends_at
   from public.user_entitlements n4
   join public.user_entitlements n5 on n5.source_payment_submission_id = (select id from premium_second_request)
   where n4.source_payment_submission_id = (select id from premium_n4_request)),
  true, 'unlocking a different JLPT level starts immediately rather than queuing behind another level'
);

set local role authenticated;
set local request.jwt.claims = '{"sub":"99000000-0000-4000-8000-000000000002","role":"authenticated","aal":"aal2"}';
set local request.jwt.claim.sub = '99000000-0000-4000-8000-000000000002';
select throws_ok(
  $$select public.save_admin_payment_plan(
    'premium_workflow_test', 'Premium workflow test', 'প্রিমিয়াম পরীক্ষা', 10, 30,
    '{"published_full_mocks":false,"full_practice":true}'::jsonb, true
  )$$,
  'P0001', 'Create a new plan code to change features while a purchase is active or pending',
  'staff cannot silently remove premium capabilities from current buyers'
);
select ok(
  public.save_admin_payment_plan(
    'premium_workflow_test', 'Premium workflow test updated', 'প্রিমিয়াম পরীক্ষা', 12, 45,
    '{"published_full_mocks":true,"full_practice":true}'::jsonb, true
  ) is not null,
  'staff may update price and future plan duration while preserving active buyer features'
);
reset role;
select is(
  (select extract(epoch from (ends_at - starts_at))::integer from public.user_entitlements where source_payment_submission_id = (select id from premium_second_request)),
  30 * 86400, 'editing future plan pricing and duration does not change a completed purchase term'
);

select * from finish();
rollback;
