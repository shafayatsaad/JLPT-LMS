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
begin
  if actor_id is null or not (select private.has_any_role(array['reviewer'::public.app_role, 'admin'::public.app_role])) then raise exception 'Reviewer role required'; end if;
  if p_decision not in ('approved', 'rejected', 'needs_changes') then raise exception 'Unsupported question review decision'; end if;
  if length(coalesce(p_notes, '')) > 2000 then raise exception 'Review notes are limited to 2000 characters'; end if;
  if p_decision in ('rejected', 'needs_changes') and length(trim(coalesce(p_notes, ''))) < 5 then raise exception 'Explain why the question is being returned or rejected'; end if;

  select q.* into question_row from public.questions q where q.id = p_question_id for update;
  if not found or question_row.status <> 'needs_review'::public.content_status then raise exception 'Question is not awaiting review'; end if;
  if question_row.authored_by = actor_id then raise exception 'Authors cannot review their own questions'; end if;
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
    jsonb_build_object('status', question_row.status), jsonb_build_object('status', next_status, 'notes', nullif(trim(p_notes), '')));
  return next_status;
end;
$$;

create or replace function public.review_content_asset(p_asset_id uuid, p_decision text, p_notes text default null)
returns public.content_status
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor_id uuid := (select auth.uid());
  asset_row public.content_assets%rowtype;
  next_status public.content_status;
begin
  if actor_id is null or not (select private.has_any_role(array['reviewer'::public.app_role, 'admin'::public.app_role])) then raise exception 'Content reviewer role required'; end if;
  if p_decision not in ('approved', 'rejected', 'needs_changes') then raise exception 'Unsupported asset review decision'; end if;
  if length(coalesce(p_notes, '')) > 2000 then raise exception 'Review notes are limited to 2000 characters'; end if;
  if p_decision in ('rejected', 'needs_changes') and length(trim(coalesce(p_notes, ''))) < 5 then raise exception 'Explain why the asset is being returned or rejected'; end if;

  select ca.* into asset_row from public.content_assets ca where ca.id = p_asset_id for update;
  if not found or asset_row.status <> 'needs_review' then raise exception 'Asset is not awaiting review'; end if;
  if asset_row.uploaded_by = actor_id then raise exception 'Authors cannot review their own assets'; end if;
  if p_decision = 'approved' and not exists (select 1 from storage.objects o where o.bucket_id = 'jlpt-question-assets' and o.name = asset_row.storage_path) then raise exception 'The private asset file is missing from storage'; end if;

  next_status := case p_decision when 'approved' then 'approved'::public.content_status when 'rejected' then 'rejected'::public.content_status else 'draft'::public.content_status end;
  insert into public.content_asset_reviews (asset_id, reviewer_id, decision, notes) values (p_asset_id, actor_id, p_decision, nullif(trim(p_notes), ''));
  update public.content_assets set status = next_status, approved_by = case when next_status = 'approved' then actor_id else null end,
    approved_at = case when next_status = 'approved' then clock_timestamp() else null end where id = p_asset_id;
  insert into public.admin_audit_events (actor_user_id, action, entity_type, entity_id, before_state, after_state)
  values (actor_id, 'content_asset.review.' || p_decision, 'content_asset', p_asset_id,
    jsonb_build_object('status', asset_row.status), jsonb_build_object('status', next_status, 'notes', nullif(trim(p_notes), '')));
  return next_status;
end;
$$;

revoke all on function public.review_question(uuid, text, text) from public, anon;
revoke all on function public.review_content_asset(uuid, text, text) from public, anon;
grant execute on function public.review_question(uuid, text, text) to authenticated;
grant execute on function public.review_content_asset(uuid, text, text) to authenticated;

commit;
