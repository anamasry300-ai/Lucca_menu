-- Lucca menu sync. Run once in Supabase: SQL Editor > New query > Run.
-- Before running: replace OWNER_EMAIL_HERE with the email of the ONE account that may publish.

create table if not exists public.menu_state (
  id text primary key,
  doc jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

alter table public.menu_state enable row level security;

-- Anyone (customers) can read the menu.
drop policy if exists "menu read" on public.menu_state;
create policy "menu read" on public.menu_state
  for select to anon, authenticated using (true);

-- Only the owner's account can write.
drop policy if exists "menu owner insert" on public.menu_state;
create policy "menu owner insert" on public.menu_state
  for insert to authenticated
  with check ((auth.jwt() ->> 'email') = 'OWNER_EMAIL_HERE');

drop policy if exists "menu owner update" on public.menu_state;
create policy "menu owner update" on public.menu_state
  for update to authenticated
  using ((auth.jwt() ->> 'email') = 'OWNER_EMAIL_HERE')
  with check ((auth.jwt() ->> 'email') = 'OWNER_EMAIL_HERE');
