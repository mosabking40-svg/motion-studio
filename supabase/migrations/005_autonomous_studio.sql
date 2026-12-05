-- Athar Studio (أَثَر) — Migration 005: Autonomous Studio OS
-- Adds `studio_settings` table (default channel handle `@.athar953`, autopilot auto-render toggle,
-- analytics/API sync configuration) and extends `public.episodes` with `jury_decision` & `auto_generated`.
-- Idempotent and safe to run multiple times in Supabase SQL Editor.

create extension if not exists pgcrypto;

-- 1. Studio Settings Singleton Table
create table if not exists public.studio_settings (
  id text primary key default 'default',
  channel_handle text not null default '@.athar953',
  autopilot_auto_render boolean not null default true,
  analytics_config jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

alter table public.studio_settings add column if not exists channel_handle text default '@.athar953';
alter table public.studio_settings add column if not exists autopilot_auto_render boolean default true;
alter table public.studio_settings add column if not exists analytics_config jsonb default '{}'::jsonb;
alter table public.studio_settings add column if not exists updated_at timestamptz default now();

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

-- 2. Extend public.episodes with nullable AI Analyst Jury & Autopilot columns
alter table public.episodes add column if not exists jury_decision jsonb;
alter table public.episodes add column if not exists auto_generated boolean default false;

create index if not exists idx_episodes_auto_generated
  on public.episodes (auto_generated, created_at desc);
