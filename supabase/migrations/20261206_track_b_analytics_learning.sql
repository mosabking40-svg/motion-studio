-- Track-B 48h YouTube Screenshot Analytics & Learning Reviews — Additive Migration
-- Strictly Track-B ONLY. Zero modifications to any Track-A tables, columns, or policies.
-- Zero binary/image blobs stored in DB or R2 (screenshots analyzed in-memory via Gemini Vision).
-- Idempotent and safe to run multiple times in Supabase SQL Editor.

create extension if not exists pgcrypto;

-- 1. public.track_b_analytics_reviews
create table if not exists public.track_b_analytics_reviews (
  id uuid primary key default gen_random_uuid(),
  episode_id uuid not null references public.track_b_episodes(id) on delete cascade,
  channel_id uuid references public.track_b_channel_profiles(id) on delete set null,
  extracted_metrics jsonb not null default '{}'::jsonb,
  summary_ar text not null,
  proposed_rules jsonb not null default '[]'::jsonb,
  approved_rule_ids jsonb not null default '[]'::jsonb,
  status text not null default 'pending_review' check (status in ('pending_review', 'approved', 'rejected')),
  created_at timestamptz not null default now(),
  reviewed_at timestamptz
);

create index if not exists idx_track_b_analytics_reviews_episode_created
  on public.track_b_analytics_reviews (episode_id, created_at desc);

create index if not exists idx_track_b_analytics_reviews_channel_status
  on public.track_b_analytics_reviews (channel_id, status);

alter table public.track_b_analytics_reviews enable row level security;

revoke all on public.track_b_analytics_reviews from public, anon, authenticated;
revoke insert, update, delete, truncate on public.track_b_analytics_reviews from public, anon, authenticated;
grant select on public.track_b_analytics_reviews to anon, authenticated;
grant all on public.track_b_analytics_reviews to service_role;

drop policy if exists "Public read track_b_analytics_reviews" on public.track_b_analytics_reviews;
create policy "Public read track_b_analytics_reviews"
  on public.track_b_analytics_reviews
  for select
  to anon, authenticated
  using (true);
