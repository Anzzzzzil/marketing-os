-- DEMO SEED - sample data for local development only. Do not run in production.
--
-- Supabase creates users through Auth, so this seed adds a demo workspace and
-- brand profile only. After you sign up in the app, make yourself its admin:
--
--   insert into public.workspace_members (workspace_id, user_id, role)
--   select '11111111-1111-1111-1111-111111111111', id, 'super_admin'
--   from auth.users where email = 'you@example.com';

insert into public.workspaces (id, name, timezone)
values ('11111111-1111-1111-1111-111111111111', 'Demo - Simplex Windows & Doors', 'Asia/Kolkata')
on conflict (id) do nothing;

insert into public.brand_profiles (id, workspace_id, name, voice, languages, target_audience, approved_facts, prohibited_claims)
values (
  '22222222-2222-2222-2222-222222222222',
  '11111111-1111-1111-1111-111111111111',
  'Simplex Windows & Doors (demo)',
  'Confident, warm, premium. Speaks about strength, trust and architecture. Brand idea: every home has a story.',
  array['en', 'ml'],
  'Homeowners, architects and builders in Kerala planning new homes or renovations.',
  '["Sample fact - replace with verified product facts before using AI drafts."]'::jsonb,
  '["Do not quote prices.", "Do not promise warranty terms or delivery dates."]'::jsonb
)
on conflict (id) do nothing;
