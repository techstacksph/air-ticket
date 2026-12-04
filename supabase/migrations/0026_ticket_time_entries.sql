-- =============================================================================
-- 0026 — Time tracking on tickets.
--
-- One row per stretch of work. A row with `ended_at is null` is a RUNNING
-- timer; stopping it stamps `ended_at`. Manual entries ("I spent 45 minutes on
-- this yesterday") are simply rows inserted with both ends already set.
--
-- Shape decisions:
--
--   * Durations are DERIVED (ended_at - started_at), never stored. A stored
--     duration is a second source of truth that drifts the first time someone
--     corrects a timestamp.
--
--   * At most ONE running timer per person, enforced by a partial unique index
--     rather than by application code. Starting a timer elsewhere stops the
--     current one first (see start_ticket_timer below), which is how every
--     serious time tracker behaves: you cannot be working on two things at once.
--
--   * Timestamps for start and stop come from the DATABASE clock (now()) in the
--     RPCs, not from the browser, so a laptop with a wrong clock cannot produce
--     negative or future time.
--
-- Permissions mirror the ticket, like attachments (0024):
--
--   see entries           you can SELECT the ticket        (can_view_ticket)
--   log / start a timer   you can UPDATE the ticket        (can_modify_ticket)
--   stop / delete         it is YOUR entry, or you are a system admin
--
-- Stopping deliberately does NOT re-check can_modify_ticket: someone removed
-- from a project mid-timer must still be able to stop their own clock.
--
-- Idempotent, like the earlier migrations.
-- =============================================================================


-- =============================================================================
-- The table.
-- =============================================================================

create table if not exists public.ticket_time_entries (
  id          uuid primary key default gen_random_uuid(),
  ticket_id   uuid not null references public.tickets (id) on delete cascade,

  -- Nulled rather than cascaded when the person is deleted: the effort spent on
  -- the ticket really happened, and totals should not shrink because an
  -- account was removed. Same reasoning as ticket_assignees.assigned_by.
  user_id     uuid references public.profiles (id) on delete set null
              default auth.uid(),

  started_at  timestamptz not null default now(),
  ended_at    timestamptz,

  note        text check (note is null or char_length(note) <= 500),
  created_at  timestamptz not null default now(),

  constraint ticket_time_entries_positive
    check (ended_at is null or ended_at > started_at)
);

comment on table public.ticket_time_entries is
  'Time spent on tickets. ended_at null = running timer. See 0026.';

-- The rule that makes "my running timer" a single, unambiguous row.
create unique index if not exists ticket_time_entries_one_running
  on public.ticket_time_entries (user_id)
  where ended_at is null;

create index if not exists ticket_time_entries_ticket_idx
  on public.ticket_time_entries (ticket_id, started_at desc);

create index if not exists ticket_time_entries_user_idx
  on public.ticket_time_entries (user_id, started_at desc);


-- =============================================================================
-- Column-level rules, in a trigger because RLS WITH CHECK cannot see OLD.
-- =============================================================================

create or replace function public.guard_ticket_time_entry()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  -- Tolerance for clock skew between the app server and Postgres.
  v_skew constant interval := interval '1 minute';
  -- A manual entry longer than this is almost certainly a typo (e.g. 80 hours
  -- for 80 minutes). A running timer that is stopped late is NOT capped — it
  -- is real, if forgotten, time and can be deleted and re-logged.
  -- MUST be kept equal to MAX_ENTRY_MINUTES in lib/time-tracking/constants.ts.
  v_max_manual constant interval := interval '24 hours';
begin
  if new.started_at > now() + v_skew then
    raise exception 'Time entries cannot start in the future'
      using errcode = '23514';
  end if;

  if new.ended_at is not null and new.ended_at > now() + v_skew then
    raise exception 'Time entries cannot end in the future'
      using errcode = '23514';
  end if;

  if tg_op = 'INSERT' then
    -- Logging time against a soft-deleted ticket (0020) is never meaningful.
    if exists (
      select 1 from public.tickets t
      where t.id = new.ticket_id and t.deleted_at is not null
    ) then
      raise exception 'Cannot log time on a deleted ticket'
        using errcode = '23514';
    end if;

    if new.ended_at is not null
       and new.ended_at - new.started_at > v_max_manual then
      raise exception 'A single time entry can be at most 24 hours'
        using errcode = '23514';
    end if;
  end if;

  if tg_op = 'UPDATE' then
    -- An entry belongs to one ticket and one person for life. Moving it would
    -- let someone launder time onto a ticket they cannot otherwise touch.
    if new.ticket_id is distinct from old.ticket_id
       or new.user_id is distinct from old.user_id
       or new.created_at is distinct from old.created_at then
      raise exception 'ticket_id, user_id and created_at of a time entry are immutable'
        using errcode = '42501';
    end if;

    -- A stopped entry stays stopped; restarting means a new row.
    if old.ended_at is not null and new.ended_at is null then
      raise exception 'A stopped time entry cannot be restarted'
        using errcode = '23514';
    end if;
  end if;

  return new;
end;
$$;

drop trigger if exists ticket_time_entries_guard on public.ticket_time_entries;
create trigger ticket_time_entries_guard
  before insert or update on public.ticket_time_entries
  for each row execute function public.guard_ticket_time_entry();


-- =============================================================================
-- RLS.
-- =============================================================================

alter table public.ticket_time_entries enable row level security;

drop policy if exists ticket_time_entries_select on public.ticket_time_entries;
create policy ticket_time_entries_select
  on public.ticket_time_entries
  for select
  to authenticated
  using (public.can_view_ticket(ticket_id));

drop policy if exists ticket_time_entries_insert on public.ticket_time_entries;
create policy ticket_time_entries_insert
  on public.ticket_time_entries
  for insert
  to authenticated
  with check (
    user_id = (select auth.uid())
    and public.can_modify_ticket(ticket_id)
  );

drop policy if exists ticket_time_entries_update on public.ticket_time_entries;
create policy ticket_time_entries_update
  on public.ticket_time_entries
  for update
  to authenticated
  using (
    public.is_active_user()
    and user_id = (select auth.uid())
  )
  with check (user_id = (select auth.uid()));

drop policy if exists ticket_time_entries_delete on public.ticket_time_entries;
create policy ticket_time_entries_delete
  on public.ticket_time_entries
  for delete
  to authenticated
  using (
    public.is_active_user()
    and (user_id = (select auth.uid()) or public.is_admin())
  );


-- =============================================================================
-- Start / stop.
--
-- SECURITY INVOKER: every statement runs under the caller's RLS, so these add
-- atomicity and the database clock, never extra privilege.
-- =============================================================================

-- Start a timer on a ticket, stopping any timer already running elsewhere.
-- If one is already running on THIS ticket it is returned unchanged, so a
-- double click is harmless.
create or replace function public.start_ticket_timer(p_ticket uuid)
returns public.ticket_time_entries
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_uid     uuid := auth.uid();
  v_running public.ticket_time_entries;
  v_new     public.ticket_time_entries;
begin
  if v_uid is null then
    raise exception 'Not authenticated' using errcode = '42501';
  end if;

  select * into v_running
  from public.ticket_time_entries
  where user_id = v_uid and ended_at is null;

  if found and v_running.ticket_id = p_ticket then
    return v_running;
  end if;

  if found then
    update public.ticket_time_entries
       set ended_at = greatest(now(), started_at + interval '1 second')
     where id = v_running.id;
  end if;

  insert into public.ticket_time_entries (ticket_id, user_id, started_at)
  values (p_ticket, v_uid, now())
  returning * into v_new;

  return v_new;
end;
$$;

-- Stop the caller's running timer, wherever it is. Returns the stopped entry,
-- or null when nothing was running.
create or replace function public.stop_ticket_timer()
returns public.ticket_time_entries
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_stopped public.ticket_time_entries;
begin
  if auth.uid() is null then
    raise exception 'Not authenticated' using errcode = '42501';
  end if;

  update public.ticket_time_entries
     set ended_at = greatest(now(), started_at + interval '1 second')
   where user_id = auth.uid() and ended_at is null
  returning * into v_stopped;

  return v_stopped;
end;
$$;

revoke execute on function public.start_ticket_timer(uuid) from public;
revoke execute on function public.stop_ticket_timer() from public;
grant execute on function public.start_ticket_timer(uuid) to authenticated;
grant execute on function public.stop_ticket_timer() to authenticated;
