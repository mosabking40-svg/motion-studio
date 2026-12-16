-- Athar Studio (أَثَر) — Real-Time Pipeline Stage Telemetry Columns
-- Safe additive migration with zero breaking changes.

alter table public.episodes add column if not exists pipeline_stage text;
alter table public.episodes add column if not exists pipeline_telemetry jsonb default '{"events":[]}'::jsonb;
alter table public.episodes add column if not exists github_run_id bigint;
