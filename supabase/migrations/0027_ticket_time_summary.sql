-- =============================================================================
-- 0027 — Time totals for many tickets at once.
--
-- The board and the ticket list show each ticket's time consumed. Fetching raw
-- entries for 250 board cards would mean a huge `in (...)` URL and rows nobody
-- looks at; this aggregates in the database and answers one row per ticket.
--
-- Returned per ticket:
--   logged_seconds   sum of every STOPPED entry
--   running_since    start times of entries still running (anyone's), so the
--                    browser can keep the total ticking without re-asking
--
-- SECURITY INVOKER: the ticket_time_entries_select policy (0026) still decides
-- which entries are counted, so this can never reveal time on a ticket the
-- caller cannot see. Capped at 500 ids per call to bound the work.
--
-- Idempotent, like the earlier migrations.
-- =============================================================================

create or replace function public.ticket_time_summary(p_ticket_ids uuid[])
returns table (
  ticket_id      uuid,
  logged_seconds bigint,
  running_since  timestamptz[]
)
language sql
stable
security invoker
set search_path = ''
as $$
  select
    e.ticket_id,
    coalesce(
      sum(extract(epoch from (e.ended_at - e.started_at)))
        filter (where e.ended_at is not null),
      0
    )::bigint as logged_seconds,
    coalesce(
      array_agg(e.started_at) filter (where e.ended_at is null),
      '{}'
    ) as running_since
  from public.ticket_time_entries e
  where e.ticket_id = any (p_ticket_ids[1:500])
  group by e.ticket_id
$$;

revoke execute on function public.ticket_time_summary(uuid[]) from public;
grant execute on function public.ticket_time_summary(uuid[]) to authenticated;
