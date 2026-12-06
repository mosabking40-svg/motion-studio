-- Track-B 16:9 Documentary Compiler — Migration 006 (Strictly Additive-Only)
-- Creates isolated Track-B tables:
--   1. public.track_b_episodes (public read via anon/authenticated, writes via service_role only)
--   2. public.track_b_vault (service_role only; zero anon/authenticated access)
--   3. public.track_b_admin_lockout (service_role only; DB-backed brute-force lockout)
-- Zero modifications to Track-A tables or prior migrations.

create extension if not exists pgcrypto;

-- 1. public.track_b_episodes
create table if not exists public.track_b_episodes (
  id uuid primary key default gen_random_uuid(),
  slug text unique not null check (
    slug ~ '^[a-z0-9]+(?:-[a-z0-9]+)*$'
    and char_length(slug) between 2 and 80
  ),
  topic text not null,
  target_duration_sec int not null default 105 check (target_duration_sec between 60 and 900),
  voice_engine text not null default 'kokoro' check (voice_engine in ('kokoro', 'edge_andrew', 'ab_compare')),
  whisper_model text not null default 'small.en' check (whisper_model in ('small.en', 'base.en')),
  dry_run_only boolean not null default false,
  status text not null default 'queued',
  stage text,
  total_frames int,
  chapter_count int,
  video_url text,
  release_url text,
  release_tag text,
  storage_cleaned_at timestamptz,
  packaging_kit jsonb,
  chapters_txt text,
  master_manifest jsonb,
  preview_url text,
  storyboard_url text,
  thumb_url text,
  ab_compare_urls jsonb,
  error_log text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_track_b_episodes_created_at
  on public.track_b_episodes (created_at desc);

create index if not exists idx_track_b_episodes_status
  on public.track_b_episodes (status);

alter table public.track_b_episodes enable row level security;

revoke all on public.track_b_episodes from public, anon, authenticated;
revoke insert, update, delete, truncate on public.track_b_episodes from public, anon, authenticated;
grant select on public.track_b_episodes to anon, authenticated;
grant all on public.track_b_episodes to service_role;

drop policy if exists "Public read track_b_episodes" on public.track_b_episodes;
create policy "Public read track_b_episodes"
  on public.track_b_episodes
  for select
  to anon, authenticated
  using (true);

-- 2. public.track_b_vault (strictly service_role only; zero anon/authenticated policies)
create table if not exists public.track_b_vault (
  id uuid primary key default gen_random_uuid(),
  provider text not null check (provider in ('gemini', 'groq')),
  key_name text unique not null,
  secret_value text not null,
  priority int not null default 20,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_track_b_vault_active_priority
  on public.track_b_vault (is_active, priority asc);

alter table public.track_b_vault enable row level security;

revoke all on public.track_b_vault from public;
revoke all on public.track_b_vault from anon, authenticated;
grant all on public.track_b_vault to service_role;

-- 3. public.track_b_admin_lockout (strictly service_role only; zero anon/authenticated policies)
create table if not exists public.track_b_admin_lockout (
  client_hash text primary key,
  failed_attempts int not null default 0 check (failed_attempts >= 0),
  locked_until timestamptz,
  updated_at timestamptz not null default now()
);

alter table public.track_b_admin_lockout enable row level security;

revoke all on public.track_b_admin_lockout from public;
revoke all on public.track_b_admin_lockout from anon, authenticated;
grant all on public.track_b_admin_lockout to service_role;

-- 4. Automatic updated_at trigger for Track-B tables
create or replace function public.track_b_touch_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists trg_track_b_episodes_updated_at on public.track_b_episodes;
create trigger trg_track_b_episodes_updated_at
  before update on public.track_b_episodes
  for each row
  execute function public.track_b_touch_updated_at();

drop trigger if exists trg_track_b_vault_updated_at on public.track_b_vault;
create trigger trg_track_b_vault_updated_at
  before update on public.track_b_vault
  for each row
  execute function public.track_b_touch_updated_at();

drop trigger if exists trg_track_b_admin_lockout_updated_at on public.track_b_admin_lockout;
create trigger trg_track_b_admin_lockout_updated_at
  before update on public.track_b_admin_lockout
  for each row
  execute function public.track_b_touch_updated_at();
