-- Athar Studio (أَثَر) — 3-Tier Critic Council Reports & Contact Sheet 3x3 Persistence
-- Strictly idempotent (`IF NOT EXISTS`) and safe to run multiple times in Supabase SQL Editor.

create extension if not exists pgcrypto;

create table if not exists public.critic_council_reports (
  id uuid primary key default gen_random_uuid(),
  episode_number integer,
  pitch_id uuid references public.editorial_pitches(id) on delete set null,
  blueprint text not null,
  overall_passed boolean not null default false,
  retries_used integer not null default 0,
  script_critic_report jsonb not null default '{}'::jsonb,
  code_guard_report jsonb not null default '{}'::jsonb,
  visual_critic_report jsonb not null default '{}'::jsonb,
  applied_repairs jsonb not null default '[]'::jsonb,
  contact_sheet_url text,
  vision_fallback_used boolean not null default false,
  created_at timestamptz not null default now()
);

create index if not exists idx_critic_council_reports_episode_number
  on public.critic_council_reports (episode_number);

create index if not exists idx_critic_council_reports_pitch_id
  on public.critic_council_reports (pitch_id);

create index if not exists idx_critic_council_reports_blueprint_created_at
  on public.critic_council_reports (blueprint, created_at desc);

create index if not exists idx_critic_council_reports_overall_passed
  on public.critic_council_reports (overall_passed);

alter table public.critic_council_reports enable row level security;

revoke all on public.critic_council_reports from public, anon, authenticated;
grant select on public.critic_council_reports to anon, authenticated;
grant insert, update, delete on public.critic_council_reports to authenticated;
grant all on public.critic_council_reports to service_role;

drop policy if exists "Public read critic_council_reports" on public.critic_council_reports;
create policy "Public read critic_council_reports"
  on public.critic_council_reports
  for select
  to anon, authenticated
  using (true);

drop policy if exists "Authenticated manage critic_council_reports" on public.critic_council_reports;
create policy "Authenticated manage critic_council_reports"
  on public.critic_council_reports
  for all
  to authenticated
  using (true)
  with check (true);

do $$
begin
  if to_regclass('public.episodes') is not null then
    alter table public.episodes add column if not exists contact_sheet_url text;
  end if;
end
$$;
