-- Athar Studio (أَثَر) — Migration 003: Content Factory Folders, Timeline Self-Awareness,
-- Forensic Analytics, and Self-Learning Channel Playbook Engine.
-- Idempotent and safe to run multiple times in Supabase SQL Editor.

create extension if not exists pgcrypto;

-- 1. Extend public.episodes with nullable Factory Folder & Forensic columns
alter table public.episodes add column if not exists book_slug text;
alter table public.episodes add column if not exists episode_dna jsonb;
alter table public.episodes add column if not exists timeline_map jsonb;
alter table public.episodes add column if not exists forensic_diagnosis jsonb;
alter table public.episodes add column if not exists performance_tier text;
alter table public.episodes add column if not exists composite_score numeric;

alter table public.episodes drop constraint if exists episodes_performance_tier_check;
alter table public.episodes add constraint episodes_performance_tier_check
  check (performance_tier is null or performance_tier in ('viral', 'strong', 'average', 'underperforming'));

create index if not exists idx_episodes_book_slug
  on public.episodes (book_slug);

create index if not exists idx_episodes_performance
  on public.episodes (performance_tier, composite_score desc nulls last);

-- 2. Time-series Analytics Snapshots per Episode (10h / 24h / 72h screenshots + extracted metrics)
create table if not exists public.episode_analytics (
  id uuid primary key default gen_random_uuid(),
  episode_id uuid not null references public.episodes(id) on delete cascade,
  platform text not null check (platform in ('tiktok', 'youtube')),
  snapshot_hours int not null default 24 check (snapshot_hours > 0),
  screenshot_urls jsonb not null default '[]'::jsonb,
  raw_metrics jsonb not null default '{}'::jsonb,
  views int not null default 0,
  avg_watch_sec numeric,
  retention_pct numeric,
  completion_pct numeric,
  drop_off_sec numeric,
  likes int not null default 0,
  saves int not null default 0,
  shares int not null default 0,
  comments int not null default 0,
  new_followers int not null default 0,
  ctr_pct numeric,
  retention_curve_notes text,
  diagnosis_status text not null default 'pending',
  created_at timestamptz not null default now()
);

create index if not exists idx_episode_analytics_episode_id
  on public.episode_analytics (episode_id, created_at desc);

alter table public.episode_analytics enable row level security;

drop policy if exists "Public read episode_analytics" on public.episode_analytics;
create policy "Public read episode_analytics"
  on public.episode_analytics
  for select
  to anon, authenticated
  using (true);

drop policy if exists "Authenticated full CRUD episode_analytics" on public.episode_analytics;
create policy "Authenticated full CRUD episode_analytics"
  on public.episode_analytics
  for all
  to authenticated
  using (true)
  with check (true);

-- 3. Self-Learning Channel Playbook Singleton / History ("دستور القناة الحي")
create table if not exists public.channel_playbook (
  id text primary key default 'global',
  playbook jsonb not null default '{}'::jsonb,
  diagnosed_count int not null default 0,
  updated_at timestamptz not null default now()
);

alter table public.channel_playbook enable row level security;

drop policy if exists "Public read channel_playbook" on public.channel_playbook;
create policy "Public read channel_playbook"
  on public.channel_playbook
  for select
  to anon, authenticated
  using (true);

drop policy if exists "Authenticated full CRUD channel_playbook" on public.channel_playbook;
create policy "Authenticated full CRUD channel_playbook"
  on public.channel_playbook
  for all
  to authenticated
  using (true)
  with check (true);

-- 4. Expand athar-outputs Storage bucket to allow custom WebP images, JSON manifests, and authenticated uploads
update storage.buckets
set allowed_mime_types = array['video/mp4', 'image/png', 'image/jpeg', 'image/webp', 'text/plain', 'application/json']
where id = 'athar-outputs';

drop policy if exists "Authenticated manage athar-outputs" on storage.objects;
create policy "Authenticated manage athar-outputs"
  on storage.objects
  for all
  to authenticated
  using (bucket_id = 'athar-outputs')
  with check (bucket_id = 'athar-outputs');
