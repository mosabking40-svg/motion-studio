-- Athar Studio (أَثَر) — Database & Storage Schema
-- Paste and run this entire script in the Supabase SQL Editor.

create extension if not exists pgcrypto;

-- 1. Episodes table
create table if not exists public.episodes (
  id uuid primary key default gen_random_uuid(),
  slug text unique not null,
  platform text not null default 'tiktok' check (platform in ('tiktok', 'youtube')),
  target_duration_sec int not null default 30 check (target_duration_sec > 0),
  user_prompt text not null,
  status text not null default 'drafting' check (status in ('drafting', 'script_ready', 'rendering', 'completed', 'failed')),
  title text,
  caption text,
  pinned_comment text,
  cover_headline text,
  script_json jsonb,
  video_url text,
  cover_url text,
  cover_a_url text,
  cover_b_url text,
  theme text not null default 'power' check (theme in ('power', 'mind', 'habits')),
  publish_kit jsonb,
  book_slug text,
  episode_dna jsonb,
  timeline_map jsonb,
  forensic_diagnosis jsonb,
  performance_tier text,
  composite_score numeric,
  file_number integer,
  production_mode text default 'standard_30s',
  seamless_loop boolean default false,
  tone_intensity text default 'sharp',
  cliffhanger_ref_file integer,
  source_episode_id uuid,
  jury_decision jsonb,
  auto_generated boolean default false,
  actual_duration_sec numeric,
  error_log text,
  created_at timestamptz not null default now()
);

-- Safe idempotent migration for existing deployments
alter table public.episodes add column if not exists cover_a_url text;
alter table public.episodes add column if not exists cover_b_url text;
alter table public.episodes add column if not exists theme text default 'power';
alter table public.episodes add column if not exists publish_kit jsonb;
alter table public.episodes add column if not exists book_slug text;
alter table public.episodes add column if not exists episode_dna jsonb;
alter table public.episodes add column if not exists timeline_map jsonb;
alter table public.episodes add column if not exists forensic_diagnosis jsonb;
alter table public.episodes add column if not exists performance_tier text;
alter table public.episodes add column if not exists composite_score numeric;
alter table public.episodes add column if not exists file_number integer;
alter table public.episodes add column if not exists production_mode text default 'standard_30s';
alter table public.episodes add column if not exists seamless_loop boolean default false;
alter table public.episodes add column if not exists tone_intensity text default 'sharp';
alter table public.episodes add column if not exists cliffhanger_ref_file integer;
alter table public.episodes add column if not exists source_episode_id uuid;
alter table public.episodes add column if not exists jury_decision jsonb;
alter table public.episodes add column if not exists auto_generated boolean default false;

create index if not exists idx_episodes_created_at
  on public.episodes (created_at desc);

create index if not exists idx_episodes_status
  on public.episodes (status);

-- 2. Row Level Security on public.episodes
alter table public.episodes enable row level security;

drop policy if exists "Public read episodes" on public.episodes;
create policy "Public read episodes"
  on public.episodes
  for select
  to anon, authenticated
  using (true);

drop policy if exists "Authenticated full CRUD episodes" on public.episodes;
create policy "Authenticated full CRUD episodes"
  on public.episodes
  for all
  to authenticated
  using (true)
  with check (true);

-- 3. Storage bucket & policies for rendered outputs (athar-outputs)
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'athar-outputs',
  'athar-outputs',
  true,
  52428800,
  array['video/mp4', 'image/png', 'image/jpeg', 'text/plain']
)
on conflict (id) do update
set public = excluded.public,
    file_size_limit = excluded.file_size_limit,
    allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "Public read athar-outputs" on storage.objects;
create policy "Public read athar-outputs"
  on storage.objects
  for select
  to public
  using (bucket_id = 'athar-outputs');

drop policy if exists "Service role upload athar-outputs" on storage.objects;
create policy "Service role upload athar-outputs"
  on storage.objects
  for insert
  to service_role
  with check (bucket_id = 'athar-outputs');

drop policy if exists "Service role update athar-outputs" on storage.objects;
create policy "Service role update athar-outputs"
  on storage.objects
  for update
  to service_role
  using (bucket_id = 'athar-outputs')
  with check (bucket_id = 'athar-outputs');

drop policy if exists "Service role delete athar-outputs" on storage.objects;
create policy "Service role delete athar-outputs"
  on storage.objects
  for delete
  to service_role
  using (bucket_id = 'athar-outputs');

-- 4. Studio Settings table (dynamic handle, autopilot preferences)
create table if not exists public.studio_settings (
  id text primary key default 'default',
  channel_handle text not null default '@.athar953',
  autopilot_auto_render boolean not null default true,
  analytics_config jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

insert into public.studio_settings (id, channel_handle, autopilot_auto_render, analytics_config)
values ('default', '@.athar953', true, '{"preferred_tone":"sharp","custom_tone_notes":"","youtube_channel_id":"","voice_engine":"auto","elevenlabs_voice_id":"","gemini_tts_voice":"Charon","edge_tts_voice":"ar-SA-HamedNeural"}'::jsonb)
on conflict (id) do nothing;

alter table public.studio_settings enable row level security;

drop policy if exists "Public read studio_settings" on public.studio_settings;
create policy "Public read studio_settings"
  on public.studio_settings
  for select
  to anon, authenticated
  using (true);

drop policy if exists "Authenticated full CRUD studio_settings" on public.studio_settings;
create policy "Authenticated full CRUD studio_settings"
  on public.studio_settings
  for all
  to authenticated
  using (true)
  with check (true);
