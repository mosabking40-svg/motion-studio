-- Athar Studio (أَثَر) — Migration 004: Aggressive Growth Engine
-- Adds numbered dossiers (file_number auto-increment + backfill), Loop-Shock 15s mode,
-- seamless_loop, tone_intensity, cliffhanger_ref_file, and outlier source_episode_id.
-- Safe & idempotent to run multiple times in Supabase SQL Editor.

alter table public.episodes add column if not exists file_number integer;
alter table public.episodes add column if not exists production_mode text default 'standard_30s';
alter table public.episodes add column if not exists seamless_loop boolean default false;
alter table public.episodes add column if not exists tone_intensity text default 'sharp';
alter table public.episodes add column if not exists cliffhanger_ref_file integer;
alter table public.episodes add column if not exists source_episode_id uuid;

alter table public.episodes drop constraint if exists episodes_production_mode_check;
alter table public.episodes add constraint episodes_production_mode_check
  check (production_mode is null or production_mode in ('standard_30s', 'loop_shock_15s', 'youtube_long'));

alter table public.episodes drop constraint if exists episodes_tone_intensity_check;
alter table public.episodes add constraint episodes_tone_intensity_check
  check (tone_intensity is null or tone_intensity in ('sharp', 'balanced'));

create index if not exists idx_episodes_file_number
  on public.episodes (file_number desc nulls last);

-- Idempotent chronological backfill for existing episodes missing file_number
with numbered as (
  select
    id,
    row_number() over (order by created_at asc) +
      coalesce((select max(file_number) from public.episodes where file_number is not null), 0) as next_num
  from public.episodes
  where file_number is null
)
update public.episodes e
set file_number = n.next_num
from numbered n
where e.id = n.id;

-- Auto-assign next incremental file_number when inserting new episodes without explicit number
create or replace function public.assign_athar_file_number()
returns trigger
language plpgsql
as $$
begin
  if new.file_number is null then
    select coalesce(max(file_number), 0) + 1
      into new.file_number
      from public.episodes;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_assign_athar_file_number on public.episodes;
create trigger trg_assign_athar_file_number
before insert on public.episodes
for each row
execute function public.assign_athar_file_number();
