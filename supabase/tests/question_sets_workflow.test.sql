begin;

select plan(21);

insert into auth.users (id, email) values
  ('18000000-0000-4000-8000-000000000001', 'question-set-editor@example.test'),
  ('18000000-0000-4000-8000-000000000002', 'question-set-reviewer@example.test');
insert into public.user_roles (user_id, role) values
  ('18000000-0000-4000-8000-000000000001', 'content_editor'),
  ('18000000-0000-4000-8000-000000000001', 'admin'),
  ('18000000-0000-4000-8000-000000000002', 'reviewer');

set local request.jwt.claim.sub = '18000000-0000-4000-8000-000000000001';
set local request.jwt.claims = '{"sub":"18000000-0000-4000-8000-000000000001","aal":"aal2"}';
set local role authenticated;

create temporary table question_set_test_result as
select public.create_question_set_with_questions(
  'N5 Set Workflow Test',
  'N5',
  null,
  'Created by the database workflow test.',
  '[
    {
      "question": {
        "content_key": "88000000-0000-4000-8000-000000000001",
        "revision": 1,
        "level": "N5",
        "test_section_code": "vocabulary",
        "score_category_code": "language-knowledge-reading",
        "item_type_code": "kanji-reading",
        "prompt": [{"type":"text","text":"先生 の よみ を えらんでください。"}],
        "options": [
          {"id":"A","content":[{"type":"text","text":"せんし"}]},
          {"id":"B","content":[{"type":"text","text":"せんせい"}]}
        ]
      },
      "answer_key": {"correct_option_id":"B","explanation":{"en":"Choose the matching reading."},"distractor_rationales":{}},
      "tags": ["vocabulary"],
      "source_type": "original",
      "source_reference": "fixture.json",
      "rights_notes": "Original test fixture.",
      "part_label": "Vocabulary · Kanji reading"
    },
    {
      "question": {
        "content_key": "88000000-0000-4000-8000-000000000002",
        "revision": 1,
        "level": "N5",
        "test_section_code": "grammar_reading",
        "score_category_code": "language-knowledge-reading",
        "item_type_code": "sentential-grammar-form",
        "prompt": [{"type":"text","text":"ただしい ぶんを えらんでください。"}],
        "options": [
          {"id":"A","content":[{"type":"text","text":"あした いきます。"}]},
          {"id":"B","content":[{"type":"text","text":"あした いきました。"}]}
        ]
      },
      "answer_key": {"correct_option_id":"A","explanation":{"en":"Choose the sentence matching the prompt."},"distractor_rationales":{}},
      "tags": ["vocabulary"],
      "source_type": "original",
      "source_reference": "fixture.json",
      "rights_notes": "Original test fixture.",
      "part_label": "Grammar · Sentence patterns"
    }
  ]'::jsonb,
  '[]'::jsonb,
  false
) as result;

select is((select result ->> 'question_count' from question_set_test_result), '2', 'one upload creates a set with its questions in one workflow');
select is((select result ->> 'asset_count' from question_set_test_result), '0', 'asset-free sets record an empty asset list');
select is((select count(*) from public.question_set_items where set_id = (select (result ->> 'set_id')::uuid from question_set_test_result)), 2::bigint, 'both questions are linked to the new set');
select is((select status from public.list_question_sets(p_search => 'N5 Set Workflow Test') limit 1), 'draft', 'the new set is visible with a draft status');
select is((select jsonb_array_length(public.get_question_set_detail((select (result ->> 'set_id')::uuid from question_set_test_result)) -> 'items')), 2, 'set detail returns its organized question contents');

select is(public.submit_question_set_for_review((select (result ->> 'set_id')::uuid from question_set_test_result)), 2, 'the complete set enters review together');
reset role;
reset request.jwt.claim.sub;
reset request.jwt.claims;
set local request.jwt.claim.sub = '18000000-0000-4000-8000-000000000002';
set local request.jwt.claims = '{"sub":"18000000-0000-4000-8000-000000000002","aal":"aal2"}';
set local role authenticated;

select is(public.review_question_set_section((select (result ->> 'set_id')::uuid from question_set_test_result), 'vocabulary', 'approved', null), 1, 'a reviewer can approve one paper section at a time');
select is((select q.status::text from public.questions q join public.question_set_items si on si.question_id = q.id where si.set_id = (select (result ->> 'set_id')::uuid from question_set_test_result) and q.test_section_code = 'vocabulary'), 'approved', 'the reviewed section is approved');
select is((select q.status::text from public.questions q join public.question_set_items si on si.question_id = q.id where si.set_id = (select (result ->> 'set_id')::uuid from question_set_test_result) and q.test_section_code = 'grammar_reading'), 'needs_review', 'other sections remain in the review queue');
select is(public.review_question_set_section((select (result ->> 'set_id')::uuid from question_set_test_result), 'grammar_reading', 'needs_changes', 'Correct and verify this answer text.'), 1, 'a reviewer can return one section for focused revision');
select is((select q.status::text from public.questions q join public.question_set_items si on si.question_id = q.id where si.set_id = (select (result ->> 'set_id')::uuid from question_set_test_result) and q.test_section_code = 'grammar_reading'), 'draft', 'a returned section goes back to draft');

reset role;
reset request.jwt.claim.sub;
reset request.jwt.claims;
set local request.jwt.claim.sub = '18000000-0000-4000-8000-000000000001';
set local request.jwt.claims = '{"sub":"18000000-0000-4000-8000-000000000001","aal":"aal2"}';
set local role authenticated;
select is(public.submit_question_set_section_for_review((select (result ->> 'set_id')::uuid from question_set_test_result), 'grammar_reading'), 1, 'an editor can resubmit only the returned section');
select is((select q.status::text from public.questions q join public.question_set_items si on si.question_id = q.id where si.set_id = (select (result ->> 'set_id')::uuid from question_set_test_result) and q.test_section_code = 'vocabulary'), 'approved', 'resubmitting another section leaves the already approved section unchanged');
select is(public.review_question_set_section((select (result ->> 'set_id')::uuid from question_set_test_result), 'grammar_reading', 'approved', null), 1, 'an admin who authored a set can approve its remaining section');
select is((select q.status::text from public.questions q join public.question_set_items si on si.question_id = q.id where si.set_id = (select (result ->> 'set_id')::uuid from question_set_test_result) and q.test_section_code = 'grammar_reading'), 'approved', 'the admin self-review updates the authored section');
select is((select e.after_state ->> 'admin_self_review_override' from public.admin_audit_events e join public.question_set_items si on si.question_id = e.entity_id join public.questions q on q.id = si.question_id where si.set_id = (select (result ->> 'set_id')::uuid from question_set_test_result) and q.test_section_code = 'grammar_reading' and e.action = 'question_review.approved' order by e.created_at desc limit 1), 'true', 'admin self-review is explicitly recorded in the audit log');
select is((select status from public.list_question_sets(p_search => 'N5 Set Workflow Test') limit 1), 'approved', 'the complete paper verifies only after all sections pass review');
reset role;
update public.questions q set status = 'needs_review' where q.id = (select si.question_id from public.question_set_items si where si.set_id = (select (result ->> 'set_id')::uuid from question_set_test_result) order by si.position limit 1);
set local role authenticated;
select ok(public.archive_question_set((select (result ->> 'set_id')::uuid from question_set_test_result)), 'the set author can archive the test set safely');
select is((select count(*) from public.admin_audit_events where entity_type = 'question_set' and entity_id = (select (result ->> 'set_id')::uuid from question_set_test_result) and action = 'question_set.review_items_returned_for_removal'), 1::bigint, 'removing an in-review set records its pending questions as returned');
select ok((select archived_at is not null from public.question_sets where id = (select (result ->> 'set_id')::uuid from question_set_test_result)), 'approved set removal retains the set as archived history');
select is((select count(*) from public.list_question_sets(p_search => 'N5 Set Workflow Test', p_status => 'retired', p_include_archived => true)), 1::bigint, 'removed reviewed sets remain available in the archived inventory');

select * from finish();
rollback;
