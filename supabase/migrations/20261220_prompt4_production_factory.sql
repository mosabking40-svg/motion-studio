-- Athar Studio (أَثَر) — Prompt 4 Final Production Factory Migration
-- Idempotent and safe to run multiple times in Supabase SQL Editor.
-- Note: Python (`supabase_sync.py`) and Edge APIs (`factory-gate.js`) gracefully fall back
-- to existing `script_ready` + `script_json` metadata if this migration has not yet been applied.

-- 1. Widen `public.episodes.status` CHECK constraint to include `awaiting_approval` & `cancelled`
do $$
declare
  c_name text;
begin
  select conname into c_name
  from pg_constraint
  where conrelid = 'public.episodes'::regclass
    and contype = 'c'
    and pg_get_constraintdef(oid) ilike '%status%';

  if c_name is not null then
    execute format('alter table public.episodes drop constraint %I', c_name);
  end if;

  alter table public.episodes
    add constraint episodes_status_check
    check (status in ('drafting', 'awaiting_approval', 'script_ready', 'rendering', 'completed', 'failed', 'cancelled'));
end
$$;

-- 2. Optional additive columns for 3-cover Test & Compare, QA Art Director & 1->4 Bundle metadata
alter table public.episodes add column if not exists cover_c_url text;
alter table public.episodes add column if not exists qa_score numeric(4,2);
alter table public.episodes add column if not exists qa_verdict jsonb;
alter table public.episodes add column if not exists bundle_assets jsonb;
alter table public.episodes add column if not exists draft_manifest jsonb;

create index if not exists idx_episodes_status_created_at
  on public.episodes (status, created_at desc);
