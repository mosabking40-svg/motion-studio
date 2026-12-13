-- Athar Studio (أَثَر) — Editorial Brain Approval Gate, Blacklist & Atomic Episode Numbering
-- Idempotent and safe to run multiple times in Supabase SQL Editor.

create extension if not exists pgcrypto;

-- 1. public.editorial_pitches (5-to-1 Pitch Court Winner + Human Approval Gate + Rejection Learning)
create table if not exists public.editorial_pitches (
  id uuid primary key default gen_random_uuid(),
  blueprint text not null,
  pillar_tag text not null,
  title text not null,
  thumbnail_concept text,
  story_source text not null,
  angle text not null,
  hook_3s text not null,
  outro_question text,
  court_score numeric(4,2) not null,
  court_reasoning text not null,
  rejected_alternatives jsonb not null default '[]'::jsonb,
  status text not null default 'pending_approval' check (status in ('pending_approval', 'approved', 'rejected')),
  rejection_note text,
  created_at timestamptz not null default now()
);

create index if not exists idx_editorial_pitches_status
  on public.editorial_pitches (status);

create index if not exists idx_editorial_pitches_blueprint
  on public.editorial_pitches (blueprint);

create index if not exists idx_editorial_pitches_pillar_tag
  on public.editorial_pitches (pillar_tag);

create index if not exists idx_editorial_pitches_created_at
  on public.editorial_pitches (created_at desc);

alter table public.editorial_pitches enable row level security;

revoke all on public.editorial_pitches from public, anon, authenticated;
grant select on public.editorial_pitches to anon, authenticated;
grant insert, update, delete on public.editorial_pitches to authenticated;
grant all on public.editorial_pitches to service_role;

drop policy if exists "Public read editorial_pitches" on public.editorial_pitches;
create policy "Public read editorial_pitches"
  on public.editorial_pitches
  for select
  to anon, authenticated
  using (true);

drop policy if exists "Authenticated manage editorial_pitches" on public.editorial_pitches;
create policy "Authenticated manage editorial_pitches"
  on public.editorial_pitches
  for all
  to authenticated
  using (true)
  with check (true);

-- 2. public.editorial_blacklist (Editable Cliché Blacklist)
create table if not exists public.editorial_blacklist (
  id uuid primary key default gen_random_uuid(),
  term text not null unique,
  category text not null default 'cliche',
  active boolean not null default true,
  notes text,
  created_at timestamptz not null default now()
);

create index if not exists idx_editorial_blacklist_active
  on public.editorial_blacklist (active, category);

alter table public.editorial_blacklist enable row level security;

revoke all on public.editorial_blacklist from public, anon, authenticated;
grant select on public.editorial_blacklist to anon, authenticated;
grant insert, update, delete on public.editorial_blacklist to authenticated;
grant all on public.editorial_blacklist to service_role;

drop policy if exists "Public read editorial_blacklist" on public.editorial_blacklist;
create policy "Public read editorial_blacklist"
  on public.editorial_blacklist
  for select
  to anon, authenticated
  using (true);

drop policy if exists "Authenticated manage editorial_blacklist" on public.editorial_blacklist;
create policy "Authenticated manage editorial_blacklist"
  on public.editorial_blacklist
  for all
  to authenticated
  using (true)
  with check (true);

insert into public.editorial_blacklist (term, category, active, notes)
values
  ('قوانين القوة الـ 48', 'overused_book', true, 'Overused Robert Greene book cliché'),
  ('48 Laws of Power', 'overused_book', true, 'Overused Robert Greene book cliché (EN)'),
  ('روبرت غرين', 'overused_author', true, 'Banned repetitive author cliché'),
  ('Robert Greene', 'overused_author', true, 'Banned repetitive author cliché (EN)'),
  ('ميكافيلي', 'overused_author', true, 'Banned repetitive Machiavelli cliché'),
  ('Machiavelli', 'overused_author', true, 'Banned repetitive Machiavelli cliché (EN)'),
  ('كريس فوس', 'overused_author', true, 'Banned repetitive Chris Voss cliché'),
  ('Chris Voss', 'overused_author', true, 'Banned repetitive Chris Voss cliché (EN)'),
  ('نصائح الصمت المعلّبة', 'canned_cliche', true, 'Canned strategic silence advice cliché'),
  ('canned silence advice', 'canned_cliche', true, 'Canned strategic silence advice cliché (EN)')
on conflict (term) do nothing;

-- 3. Concurrency-Safe Sequential Episode Numbering Sequence & RPC
create sequence if not exists public.episode_file_number_seq
  start with 1
  increment by 1
  minvalue 1;

do $$
declare
  max_ep integer := 0;
  seq_val bigint := 0;
  seq_called boolean := false;
begin
  if to_regclass('public.episodes') is not null then
    execute 'select coalesce(max(file_number), 0) from public.episodes' into max_ep;
  end if;
  select last_value, is_called into seq_val, seq_called from public.episode_file_number_seq;
  if max_ep > 0 and ((not seq_called) or seq_val < max_ep) then
    perform setval('public.episode_file_number_seq', max_ep, true);
  end if;
end
$$;

create or replace function public.next_episode_number()
returns integer
language sql
security definer
set search_path = public
as $$
  select nextval('public.episode_file_number_seq')::integer;
$$;

grant execute on function public.next_episode_number() to service_role, authenticated;
