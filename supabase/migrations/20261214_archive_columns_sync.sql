-- Athar Studio (أَثَر) — Archive Persistence Columns Sync
-- Idempotent and safe to run multiple times in Supabase SQL Editor.

alter table public.episodes add column if not exists description text;
alter table public.episodes add column if not exists thumbnail_url text;
alter table public.episodes add column if not exists blueprint_id text;
alter table public.episodes add column if not exists episode_number integer;
alter table public.episodes add column if not exists storyboard jsonb;

-- Safe non-destructive backfill for existing episodes
update public.episodes
set
  description = coalesce(nullif(trim(description), ''), nullif(trim(caption), ''), publish_kit->>'caption'),
  thumbnail_url = coalesce(nullif(trim(thumbnail_url), ''), nullif(trim(cover_url), ''), nullif(trim(cover_a_url), ''), nullif(trim(cover_b_url), ''), contact_sheet_url),
  episode_number = coalesce(episode_number, file_number),
  blueprint_id = coalesce(nullif(trim(blueprint_id), ''), nullif(trim(script_json->>'blueprint_id'), ''), case when platform = 'youtube' then 'athar_youtube_ar' else 'athar_tiktok_ar' end)
where
  description is null
  or thumbnail_url is null
  or episode_number is null
  or blueprint_id is null;
