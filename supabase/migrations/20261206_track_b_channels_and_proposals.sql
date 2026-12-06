-- Track-B Multi-Channel Profiles, 3-Critic Proposals & Release Video URL — Additive Migration
-- Strictly Track-B ONLY. Zero modifications to any Track-A tables, columns, or policies.
-- Idempotent and safe to run multiple times in Supabase SQL Editor.

create extension if not exists pgcrypto;

-- 1. public.track_b_channel_profiles
create table if not exists public.track_b_channel_profiles (
  id uuid primary key default gen_random_uuid(),
  slug text unique not null check (
    slug ~ '^[a-z0-9]+(?:-[a-z0-9]+)*$'
    and char_length(slug) between 2 and 80
  ),
  name text not null,
  niche text not null,
  tone_style text not null,
  pacing_profile text not null default 'documentary_8_12m',
  color_palette jsonb not null default '{"bg":"#0B0F19","surface":"#141B2D","primary":"#F59E0B","accent":"#38BDF8","text":"#F8FAFC"}'::jsonb,
  default_voice_engine text not null default 'kokoro' check (default_voice_engine in ('kokoro', 'edge_andrew', 'ab_compare')),
  default_target_duration_sec int not null default 600 check (default_target_duration_sec between 60 and 900),
  learned_rules jsonb not null default '[]'::jsonb,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_track_b_channel_profiles_active
  on public.track_b_channel_profiles (is_active, created_at asc);

alter table public.track_b_channel_profiles enable row level security;

revoke all on public.track_b_channel_profiles from public, anon, authenticated;
revoke insert, update, delete, truncate on public.track_b_channel_profiles from public, anon, authenticated;
grant select on public.track_b_channel_profiles to anon, authenticated;
grant all on public.track_b_channel_profiles to service_role;

drop policy if exists "Public read track_b_channel_profiles" on public.track_b_channel_profiles;
create policy "Public read track_b_channel_profiles"
  on public.track_b_channel_profiles
  for select
  to anon, authenticated
  using (true);

-- Seed 2 default Track-B channel profiles (idempotent)
insert into public.track_b_channel_profiles (
  slug,
  name,
  niche,
  tone_style,
  pacing_profile,
  color_palette,
  default_voice_engine,
  default_target_duration_sec,
  learned_rules,
  is_active
)
values
  (
    'deep-psychology-en',
    'Deep Psychology EN',
    'Analytical behavioral psychology, cognitive biases, social experiments, and human decision-making documentaries',
    'Analytical, investigative, dark-editorial documentary narration with crisp spoken cadence and empirical rigor',
    'documentary_8_12m',
    '{"bg":"#0B0F19","surface":"#141B2D","primary":"#F59E0B","accent":"#38BDF8","text":"#F8FAFC"}'::jsonb,
    'kokoro',
    600,
    '["Open inside a concrete behavioral paradox within the first 5 seconds","Alternate abstract psychological mechanisms with named landmark studies and real numbers","Insert a pattern-interrupt visual shift at least every 45 seconds"]'::jsonb,
    true
  ),
  (
    'curious-minds-en',
    'Curious Minds EN',
    'Engaging educational stories, science mysteries, everyday psychology, and history explainers for teens and youth',
    'Energetic, accessible, story-first educational narration for teens and young adults with vivid analogies and fast curiosity hooks',
    'documentary_8_12m',
    '{"bg":"#09101D","surface":"#132038","primary":"#10B981","accent":"#F43F5E","text":"#F8FAFC"}'::jsonb,
    'edge_andrew',
    480,
    '["Lead with a relatable everyday question before introducing scientific terminology","Use dynamic visual metaphors such as timelines, process steps, and stat counters","Keep explanations punchy with natural spoken contractions and clear visual takeaways"]'::jsonb,
    true
  )
on conflict (slug) do nothing;

-- 2. public.track_b_proposals
create table if not exists public.track_b_proposals (
  id uuid primary key default gen_random_uuid(),
  channel_id uuid not null references public.track_b_channel_profiles(id) on delete cascade,
  topic text not null,
  episode_slug text not null,
  hook_preview text not null,
  outline_chapters jsonb not null default '[]'::jsonb,
  critic_summary jsonb not null default '{}'::jsonb,
  status text not null default 'pending_approval' check (status in ('pending_approval', 'approved', 'rejected', 'launched')),
  created_at timestamptz not null default now()
);

create index if not exists idx_track_b_proposals_channel_created
  on public.track_b_proposals (channel_id, created_at desc);

create index if not exists idx_track_b_proposals_status
  on public.track_b_proposals (status);

alter table public.track_b_proposals enable row level security;

revoke all on public.track_b_proposals from public, anon, authenticated;
revoke insert, update, delete, truncate on public.track_b_proposals from public, anon, authenticated;
grant select on public.track_b_proposals to anon, authenticated;
grant all on public.track_b_proposals to service_role;

drop policy if exists "Public read track_b_proposals" on public.track_b_proposals;
create policy "Public read track_b_proposals"
  on public.track_b_proposals
  for select
  to anon, authenticated
  using (true);

-- 3. Non-breaking additive columns on public.track_b_episodes
alter table public.track_b_episodes
  add column if not exists channel_id uuid references public.track_b_channel_profiles(id);

alter table public.track_b_episodes
  add column if not exists proposal_id uuid references public.track_b_proposals(id);

alter table public.track_b_episodes
  add column if not exists release_video_url text;

create index if not exists idx_track_b_episodes_channel_id
  on public.track_b_episodes (channel_id, created_at desc);

-- 4. Reuse or ensure updated_at trigger function for track_b_channel_profiles
create or replace function public.track_b_touch_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists trg_track_b_channel_profiles_updated_at on public.track_b_channel_profiles;
create trigger trg_track_b_channel_profiles_updated_at
  before update on public.track_b_channel_profiles
  for each row
  execute function public.track_b_touch_updated_at();
