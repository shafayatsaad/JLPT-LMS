begin;

alter table public.questions
  drop constraint if exists questions_source_type_check,
  add constraint questions_source_type_check
    check (source_type in ('original', 'licensed', 'public_domain', 'permission_granted', 'unconfirmed_reference')),
  drop constraint if exists questions_source_rights_confirmed,
  add constraint questions_source_rights_confirmed
    check (
      status not in ('needs_review', 'approved', 'eligible_for_exam')
      or source_type <> 'unconfirmed_reference'
    );

commit;
