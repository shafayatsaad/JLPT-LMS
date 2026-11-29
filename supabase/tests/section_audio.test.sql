begin;

select plan(10);

select has_table('public', 'exam_form_section_audio', 'form-level full recordings have a dedicated table');
select has_table('public', 'attempt_section_audio_playbacks', 'attempts keep one-time playback state per listening section');
select has_table('public', 'attempt_section_audio_events', 'playback interruptions and recovery are audited');

select ok((select relrowsecurity from pg_class where oid = 'public.exam_form_section_audio'::regclass), 'section recordings enforce RLS');
select ok((select relrowsecurity from pg_class where oid = 'public.attempt_section_audio_playbacks'::regclass), 'playback state enforces RLS');
select ok((select relrowsecurity from pg_class where oid = 'public.attempt_section_audio_events'::regclass), 'playback events enforce RLS');

select ok(not has_table_privilege('authenticated', 'public.exam_form_section_audio', 'INSERT'), 'staff cannot bypass the audited section audio RPC');
select ok(not has_table_privilege('authenticated', 'public.attempt_section_audio_playbacks', 'SELECT'), 'learners cannot read playback records directly');
select ok(not has_table_privilege('authenticated', 'public.attempt_section_audio_events', 'SELECT'), 'learners cannot read the internal playback event log');
select ok(not has_function_privilege('anon', 'public.claim_exam_section_audio_playback(uuid,text,boolean)', 'EXECUTE'), 'anonymous callers cannot claim an exam recording');

select * from finish();
rollback;
