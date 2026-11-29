-- Return localized per-option rationales to the owner after their attempt closes.
-- The answer key remains private while an attempt is active.

begin;

update public.plans
set features = coalesce(features, '{}'::jsonb) || '{"mistake_quiz":true}'::jsonb
where left(code, 8) = 'premium_';

drop function if exists public.get_attempt_review(uuid);

create function public.get_attempt_review(p_attempt_id uuid)
returns table (
  question_id uuid,
  level public.jlpt_level,
  test_section_code text,
  score_category_code text,
  item_type_code text,
  prompt jsonb,
  options jsonb,
  selected_option_id text,
  correct_option_id text,
  explanation jsonb,
  distractor_rationales jsonb,
  assets jsonb
)
language sql
stable
security definer
set search_path = ''
as $$
  select
    q.id,
    q.level,
    q.test_section_code,
    q.score_category_code,
    q.item_type_code,
    q.prompt,
    q.options,
    aa.selected_option_id,
    ak.correct_option_id,
    ak.explanation,
    ak.distractor_rationales,
    coalesce((
      select jsonb_agg(jsonb_build_object(
        'storage_path', ca.storage_path,
        'media_type', ca.media_type,
        'purpose', qa.purpose
      ) order by ca.storage_path)
      from public.question_assets qa
      join public.content_assets ca on ca.id = qa.asset_id
      where qa.question_id = q.id
        and ca.status in ('approved'::public.content_status, 'eligible_for_exam'::public.content_status)
    ), '[]'::jsonb)
  from public.exam_attempts a
  join public.exam_form_items fi on fi.exam_form_id = a.exam_form_id
  join public.questions q on q.id = fi.question_id
  join public.question_answer_keys ak on ak.question_id = q.id
  left join public.attempt_answers aa on aa.attempt_id = a.id and aa.question_id = q.id
  where a.id = p_attempt_id
    and a.user_id = (select auth.uid())
    and a.status in ('submitted'::public.attempt_status, 'expired'::public.attempt_status)
  order by fi.position;
$$;

revoke all on function public.get_attempt_review(uuid) from public, anon;
grant execute on function public.get_attempt_review(uuid) to authenticated;

comment on column public.question_answer_keys.distractor_rationales is
  'Localized option explanations; prefer {en:{B:"..."},bn:{B:"..."},ja:{B:"..."}}. Legacy {B:"..."} rationales remain readable as English fallback.';

create or replace function public.get_my_mistake_images(p_question_ids uuid[])
returns table (question_id uuid, storage_path text, media_type text)
language sql
stable
security definer
set search_path = ''
as $$
  select distinct qa.question_id, ca.storage_path, ca.media_type
  from public.question_assets qa
  join public.content_assets ca on ca.id = qa.asset_id
  where qa.question_id = any(coalesce(p_question_ids, array[]::uuid[]))
    and ca.media_type like 'image/%'
    and ca.status in ('approved'::public.content_status, 'eligible_for_exam'::public.content_status)
    and exists (
      select 1
      from public.exam_attempts a
      join public.exam_form_items fi on fi.exam_form_id = a.exam_form_id
      join public.attempt_answers aa on aa.attempt_id = a.id and aa.question_id = fi.question_id
      where a.user_id = (select auth.uid())
        and a.status in ('submitted'::public.attempt_status, 'expired'::public.attempt_status)
        and aa.graded_correct is false
        and aa.selected_option_id is not null
        and fi.question_id = qa.question_id
    );
$$;

revoke all on function public.get_my_mistake_images(uuid[]) from public, anon;
grant execute on function public.get_my_mistake_images(uuid[]) to authenticated;

commit;
