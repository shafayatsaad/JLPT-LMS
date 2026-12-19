-- Local development sign-in accounts and active test plans only.
-- Contains no demo questions, mock attempts, payments, announcements, or support tickets.
-- These accounts must never be created in a hosted Supabase project.

insert into auth.users (
  instance_id,
  id,
  aud,
  role,
  email,
  phone,
  phone_confirmed_at,
  encrypted_password,
  email_confirmed_at,
  confirmation_token,
  recovery_token,
  email_change_token_new,
  email_change,
  phone_change,
  phone_change_token,
  email_change_token_current,
  reauthentication_token,
  raw_app_meta_data,
  raw_user_meta_data,
  created_at,
  updated_at
)
values
  (
    '00000000-0000-0000-0000-000000000000',
    '30000000-0000-4000-8000-000000000001',
    'authenticated',
    'authenticated',
    'student@n5.test',
    '+15550000001',
    now(),
    crypt('N5learn26', gen_salt('bf')),
    now(),
    '',
    '',
    '',
    '',
    '',
    '',
    '',
    '',
    '{"provider":"email","providers":["email"]}'::jsonb,
    '{"display_name":"Demo Student","target_level":"N5","ui_language":"en","phone_number":"+15550000001"}'::jsonb,
    now(),
    now()
  ),
  (
    '00000000-0000-0000-0000-000000000000',
    '30000000-0000-4000-8000-000000000002',
    'authenticated',
    'authenticated',
    'admin@n5.test',
    '+15550000002',
    now(),
    crypt('admin123', gen_salt('bf')),
    now(),
    '',
    '',
    '',
    '',
    '',
    '',
    '',
    '',
    '{"provider":"email","providers":["email"]}'::jsonb,
    '{"display_name":"Demo Administrator","target_level":"N5","ui_language":"en","phone_number":"+15550000002"}'::jsonb,
    now(),
    now()
  ),
  (
    '00000000-0000-0000-0000-000000000000',
    '30000000-0000-4000-8000-000000000003',
    'authenticated',
    'authenticated',
    'reviewer@n5.test',
    '+15550000005',
    now(),
    crypt('N5review26', gen_salt('bf')),
    now(),
    '',
    '',
    '',
    '',
    '',
    '',
    '',
    '',
    '{"provider":"email","providers":["email"]}'::jsonb,
    '{"display_name":"Demo Reviewer","target_level":"N5","ui_language":"en","phone_number":"+15550000005"}'::jsonb,
    now(),
    now()
  ),
  (
    '00000000-0000-0000-0000-000000000000',
    '30000000-0000-4000-8000-000000000004',
    'authenticated',
    'authenticated',
    'free-student@n5.test',
    '+15550000004',
    now(),
    crypt('N5free26', gen_salt('bf')),
    now(),
    '',
    '',
    '',
    '',
    '',
    '',
    '',
    '',
    '{"provider":"email","providers":["email"]}'::jsonb,
    '{"display_name":"Demo Free Student","target_level":"N5","ui_language":"en","phone_number":"+15550000004"}'::jsonb,
    now(),
    now()
  ),
  (
    '00000000-0000-0000-0000-000000000000',
    '30000000-0000-4000-8000-000000000005',
    'authenticated',
    'authenticated',
    'public-admin@n5.test',
    '+15550000006',
    now(),
    crypt('admin123', gen_salt('bf')),
    now(),
    '',
    '',
    '',
    '',
    '',
    '',
    '',
    '',
    '{"provider":"email","providers":["email"]}'::jsonb,
    '{"display_name":"Shared Demo Administrator","target_level":"N5","ui_language":"en","phone_number":"+15550000006"}'::jsonb,
    now(),
    now()
  )
on conflict (id) do update set
  encrypted_password = excluded.encrypted_password,
  phone = excluded.phone,
  phone_confirmed_at = excluded.phone_confirmed_at,
  email_confirmed_at = excluded.email_confirmed_at,
  raw_app_meta_data = excluded.raw_app_meta_data,
  raw_user_meta_data = excluded.raw_user_meta_data,
  updated_at = now();

insert into auth.identities (
  id,
  user_id,
  identity_data,
  provider,
  provider_id,
  last_sign_in_at,
  created_at,
  updated_at
)
values
  (
    '30000000-0000-4000-8000-000000000001',
    '30000000-0000-4000-8000-000000000001',
    '{"sub":"30000000-0000-4000-8000-000000000001","email":"student@n5.test","email_verified":true,"phone_verified":true}'::jsonb,
    'email',
    'student@n5.test',
    now(),
    now(),
    now()
  ),
  (
    '30000000-0000-4000-8000-000000000002',
    '30000000-0000-4000-8000-000000000002',
    '{"sub":"30000000-0000-4000-8000-000000000002","email":"admin@n5.test","email_verified":true,"phone_verified":true}'::jsonb,
    'email',
    'admin@n5.test',
    now(),
    now(),
    now()
  ),
  (
    '30000000-0000-4000-8000-000000000003',
    '30000000-0000-4000-8000-000000000003',
    '{"sub":"30000000-0000-4000-8000-000000000003","email":"reviewer@n5.test","email_verified":true,"phone_verified":true}'::jsonb,
    'email',
    'reviewer@n5.test',
    now(),
    now(),
    now()
  ),
  (
    '30000000-0000-4000-8000-000000000004',
    '30000000-0000-4000-8000-000000000004',
    '{"sub":"30000000-0000-4000-8000-000000000004","email":"free-student@n5.test","email_verified":true,"phone_verified":true}'::jsonb,
    'email',
    'free-student@n5.test',
    now(),
    now(),
    now()
  ),
  (
    '30000000-0000-4000-8000-000000000005',
    '30000000-0000-4000-8000-000000000005',
    '{"sub":"30000000-0000-4000-8000-000000000005","email":"public-admin@n5.test","email_verified":true,"phone_verified":true}'::jsonb,
    'email',
    'public-admin@n5.test',
    now(),
    now(),
    now()
  )
on conflict (provider_id, provider) do update set
  identity_data = excluded.identity_data,
  updated_at = now();

insert into public.profiles (user_id, display_name, target_level, explanation_language, ui_language)
values
  ('30000000-0000-4000-8000-000000000001', 'Demo Student', 'N5', 'en', 'en'),
  ('30000000-0000-4000-8000-000000000002', 'Demo Administrator', 'N5', 'en', 'en'),
  ('30000000-0000-4000-8000-000000000003', 'Demo Reviewer', 'N5', 'en', 'en'),
  ('30000000-0000-4000-8000-000000000004', 'Demo Free Student', 'N5', 'en', 'en'),
  ('30000000-0000-4000-8000-000000000005', 'Shared Demo Administrator', 'N5', 'en', 'en')
on conflict (user_id) do update set
  display_name = excluded.display_name,
  target_level = excluded.target_level,
  explanation_language = excluded.explanation_language,
  ui_language = excluded.ui_language,
  updated_at = now();

insert into public.user_roles (user_id, role)
values
  ('30000000-0000-4000-8000-000000000001', 'student'),
  ('30000000-0000-4000-8000-000000000002', 'student'),
  ('30000000-0000-4000-8000-000000000002', 'admin'),
  ('30000000-0000-4000-8000-000000000003', 'student'),
  ('30000000-0000-4000-8000-000000000003', 'reviewer'),
  ('30000000-0000-4000-8000-000000000004', 'student'),
  ('30000000-0000-4000-8000-000000000005', 'student'),
  ('30000000-0000-4000-8000-000000000005', 'admin')
on conflict (user_id, role) do nothing;

update public.plans
set features = jsonb_build_object(
      'published_full_mocks', true,
      'full_practice', true,
      'detailed_results', true,
      'premium_explanations', true,
      'full_mistake_notebook', true,
      'mistake_quiz', true,
      'targeted_practice', true,
      'priority_support', true,
      'demo_only', true
    ),
    is_active = true,
    updated_at = now()
where code in ('premium_30d', 'premium_90d', 'premium_365d');

insert into public.user_entitlements (user_id, plan_id, target_level, status, starts_at, ends_at, source_payment_submission_id)
select '30000000-0000-4000-8000-000000000001', p.id, 'N5', 'active', now() - interval '1 day', now() + interval '29 days', null
from public.plans p
where p.code = 'premium_30d'
  and not exists (
    select 1 from public.user_entitlements ue
    where ue.user_id = '30000000-0000-4000-8000-000000000001'
      and ue.status = 'active'
  );
