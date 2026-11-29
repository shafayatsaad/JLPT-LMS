begin;

select plan(16);

insert into auth.users (id, email)
values
  ('91000000-0000-4000-8000-000000000001', 'source-ingestion-editor@example.test'),
  ('91000000-0000-4000-8000-000000000002', 'source-ingestion-reviewer@example.test');

insert into public.user_roles (user_id, role)
values ('91000000-0000-4000-8000-000000000001', 'content_editor');
insert into public.user_roles (user_id, role)
values ('91000000-0000-4000-8000-000000000002', 'reviewer');

insert into storage.objects (bucket_id, name, owner, metadata)
values
  ('jlpt-demo-source-materials', '91000000-0000-4000-8000-000000000001/source/source-a.pdf', '91000000-0000-4000-8000-000000000001', '{"mimetype":"application/pdf","size":1024}'::jsonb),
  ('jlpt-demo-source-materials', '91000000-0000-4000-8000-000000000001/source/source-b.pdf', '91000000-0000-4000-8000-000000000001', '{"mimetype":"application/pdf","size":2048}'::jsonb),
  ('jlpt-demo-source-materials', '91000000-0000-4000-8000-000000000001/source/full-listening.mp3', '91000000-0000-4000-8000-000000000001', '{"mimetype":"audio/mpeg","size":4096}'::jsonb),
  ('jlpt-demo-source-materials', '91000000-0000-4000-8000-000000000001/source/answer-key.pdf', '91000000-0000-4000-8000-000000000001', '{"mimetype":"application/pdf","size":1536}'::jsonb);

set local role authenticated;
set local request.jwt.claim.sub = '91000000-0000-4000-8000-000000000001';
set local request.jwt.claims = '{"sub":"91000000-0000-4000-8000-000000000001","aal":"aal2"}';

select ok(public.create_demo_source_packet_with_files(
  'N5 sample source packet', 'N5', '2013年7月', 'practice_paper', 'listening', 'unconfirmed',
  'Owner-provided for private local testing; public redistribution is not confirmed.',
  '[
    {"storage_path":"91000000-0000-4000-8000-000000000001/source/source-a.pdf","file_name":"source-a.pdf","media_type":"application/pdf","file_size_bytes":1024,"document_role":"paper","section_code":"vocabulary"},
    {"storage_path":"91000000-0000-4000-8000-000000000001/source/source-b.pdf","file_name":"source-b.pdf","media_type":"application/pdf","file_size_bytes":2048,"document_role":"listening_paper","section_code":"listening"},
    {"storage_path":"91000000-0000-4000-8000-000000000001/source/full-listening.mp3","file_name":"full-listening.mp3","media_type":"audio/mpeg","file_size_bytes":4096,"document_role":"audio","section_code":"listening"},
    {"storage_path":"91000000-0000-4000-8000-000000000001/source/answer-key.pdf","file_name":"answer-key.pdf","media_type":"application/pdf","file_size_bytes":1536,"document_role":"answer_key"}
  ]'::jsonb
) is not null, 'an editor can save a complete private multi-file source packet');

select is((
  select count(*)::integer from public.demo_source_packet_files
  where source_packet_id = (select id from public.demo_source_packets where title = 'N5 sample source packet')
), 4, 'all original PDFs and full listening audio are registered to the packet');

select is((
  select count(*)::integer from public.demo_source_packet_files
  where source_packet_id = (select id from public.demo_source_packets where title = 'N5 sample source packet')
    and document_role = 'audio' and section_code = 'listening'
), 1, 'complete audio remains one private original mapped to its section');

select is((
  select count(*)::integer from public.demo_source_packet_files f
  join public.demo_source_packets p on p.id = f.source_packet_id
  where p.title = 'N5 sample source packet' and p.rights_status = 'unconfirmed'
), 4, 'unconfirmed rights remain attached to every private original');

select is((
  select public.create_question_drafts_batch('[
    {
      "question":{"content_key":"92000000-0000-4000-8000-000000000001","revision":1,"level":"N5","test_section_code":"vocabulary","score_category_code":"language-knowledge-reading","item_type_code":"kanji_reading","prompt":[{"type":"text","text":"山（　　　）に行きます。"}],"options":[{"id":"A","content":[{"type":"text","text":"やま"}]},{"id":"B","content":[{"type":"text","text":"かわ"}]}]},
      "tags":["n5-vocabulary"],"answer_key":{"correct_option_id":"A","explanation":{"en":"Human-confirmed demo explanation."}},
      "source_type":"unconfirmed_reference","source_reference":"N5 sample source packet · source-a.pdf · page 1","rights_notes":"Unconfirmed owner-provided source; keep private until rights are reviewed.","assets":[]
    }
  ]'::jsonb) is not null
), true, 'the package importer accepts an explicitly unconfirmed source as draft content');

select is((select status::text from public.questions where content_key = '92000000-0000-4000-8000-000000000001'), 'draft', 'imported source material remains a draft');

select throws_ok(
  $$select public.submit_question_for_review((select id from public.questions where content_key = '92000000-0000-4000-8000-000000000001'))$$,
  'P0001', 'Source rights are unconfirmed. Save the draft with a confirmed licensed, permission-granted, or public-domain status before review.',
  'unconfirmed source material cannot enter review');

reset role;
reset request.jwt.claim.sub;
reset request.jwt.claims;

insert into public.questions (id, content_key, revision, level, test_section_code, score_category_code, item_type_code, prompt, options, status, authored_by)
values (
  '93000000-0000-4000-8000-000000000001', '94000000-0000-4000-8000-000000000001', 1,
  'N5', 'vocabulary', 'language-knowledge-reading', 'kanji_reading',
  '[{"type":"text","text":"駅に行きます。"}]'::jsonb,
  '[{"id":"A","content":[{"type":"text","text":"えき"}]},{"id":"B","content":[{"type":"text","text":"いえ"}]}]'::jsonb,
  'eligible_for_exam', '91000000-0000-4000-8000-000000000001'
);
insert into public.question_answer_keys (question_id, correct_option_id, explanation)
values ('93000000-0000-4000-8000-000000000001', 'A', '{"en":"Station."}'::jsonb);
insert into public.question_tags (question_id, tag_id)
values ('93000000-0000-4000-8000-000000000001', (select id from public.tags where slug = 'n5-vocabulary'));

set local role authenticated;
set local request.jwt.claim.sub = '91000000-0000-4000-8000-000000000001';
set local request.jwt.claims = '{"sub":"91000000-0000-4000-8000-000000000001","aal":"aal2"}';

select ok(public.create_question_revision_draft('93000000-0000-4000-8000-000000000001', false) is not null, 'staff can create a new immutable-family revision from a reviewed record');
select is((select count(*)::integer from public.questions where content_key = '94000000-0000-4000-8000-000000000001'), 2, 'new revision increments within the same family');
select ok((select status = 'eligible_for_exam' from public.questions where id = '93000000-0000-4000-8000-000000000001'), 'the previous reviewed revision is not overwritten');
select ok((select status = 'draft' and revision = 2 from public.questions where content_key = '94000000-0000-4000-8000-000000000001' and id <> '93000000-0000-4000-8000-000000000001'), 'the new revision starts as a staff-correctable draft');
select ok(public.create_question_revision_draft('93000000-0000-4000-8000-000000000001', true) is not null, 'staff can duplicate content into an independent question family');
select is((select count(*)::integer from public.questions where content_key <> '94000000-0000-4000-8000-000000000001' and prompt = '[{"type":"text","text":"駅に行きます。"}]'::jsonb), 1, 'duplicate has its own family instead of reusing the original revision history');

reset role;
reset request.jwt.claim.sub;
reset request.jwt.claims;

insert into public.questions (id, content_key, revision, level, test_section_code, score_category_code, item_type_code, prompt, options, status, authored_by)
values (
  '95000000-0000-4000-8000-000000000001', '96000000-0000-4000-8000-000000000001', 1,
  'N5', 'vocabulary', 'language-knowledge-reading', 'kanji_reading',
  '[{"type":"text","text":"Review reason test."}]'::jsonb,
  '[{"id":"A","content":[{"type":"text","text":"A"}]},{"id":"B","content":[{"type":"text","text":"B"}]}]'::jsonb,
  'needs_review', '91000000-0000-4000-8000-000000000001'
);
insert into public.question_answer_keys (question_id, correct_option_id, explanation)
values ('95000000-0000-4000-8000-000000000001', 'A', '{}'::jsonb);

set local role authenticated;
set local request.jwt.claim.sub = '91000000-0000-4000-8000-000000000002';
set local request.jwt.claims = '{"sub":"91000000-0000-4000-8000-000000000002","aal":"aal2"}';

select throws_ok(
  $$select public.review_question('95000000-0000-4000-8000-000000000001', 'rejected', null)$$,
  'P0001', 'Explain why the question is being returned or rejected',
  'reviewers cannot return or reject content without an explanation');
select is(public.review_question('95000000-0000-4000-8000-000000000001', 'rejected', 'Answer key references the wrong option.'), 'rejected'::public.content_status, 'a reviewer can reject with a recorded correction reason');
select ok((select notes = 'Answer key references the wrong option.' from public.question_reviews where question_id = '95000000-0000-4000-8000-000000000001'), 'the required review reason is preserved in the review history');

select * from finish();
rollback;
