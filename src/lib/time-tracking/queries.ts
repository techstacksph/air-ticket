import "server-only";

import { cache } from "react";

import { getSession } from "@/lib/auth/require-user";
import { createClient } from "@/lib/supabase/server";
import type {
  RunningTimer,
  TicketTimeContext,
  TicketTimeEntryView,
  TicketTimeSummaries,
} from "@/types/app";

/**
 * Reading time entries. RLS (ticket_time_entries_select -> can_view_ticket)
 * decides what comes back, so a ticket the caller cannot see yields an empty
 * list rather than an error.
 */

const ENTRY_SELECT = [
  "*",
  "user:profiles!ticket_time_entries_user_id_fkey(id,full_name,email,avatar_url)",
].join(",");

/** Every entry on one ticket, newest first, running ones included. */
export async function listTicketTimeEntries(
  ticketId: string,
): Promise<TicketTimeEntryView[]> {
  const supabase = await createClient();

  const { data, error } = await supabase
    .from("ticket_time_entries")
    .select(ENTRY_SELECT)
    .eq("ticket_id", ticketId)
    .order("started_at", { ascending: false });

  if (error) {
    console.error(
      `[time] Could not load time entries for ticket ${ticketId}: ` +
        `${error.code ?? "?"} ${error.message}`,
    );
    return [];
  }

  return (data ?? []) as unknown as TicketTimeEntryView[];
}

/**
 * The caller's running timer, wherever it is, or null.
 *
 * Read by the app layout so the topbar can show the clock on every page. The
 * partial unique index in 0026 guarantees at most one row.
 */
export const getRunningTimer = cache(async (): Promise<RunningTimer | null> => {
  const session = await getSession();
  if (!session) return null;

  const supabase = await createClient();

  const { data, error } = await supabase
    .from("ticket_time_entries")
    .select(["*", "ticket:tickets(id,ticket_number,title)"].join(","))
    .eq("user_id", session.profile.id)
    .is("ended_at", null)
    .maybeSingle();

  if (error) {
    // Most likely 0026 has not been applied yet. Log it, but never let the
    // timer chip take the whole app shell down with it.
    console.error(
      `[time] Could not load the running timer: ${error.code ?? "?"} ${error.message}`,
    );
    return null;
  }

  return (data as unknown as RunningTimer | null) ?? null;
});

/**
 * Time consumed per ticket, for the board cards and the list rows.
 *
 * One aggregate RPC (0027) rather than fetching raw entries: the board shows up
 * to 250 cards, and their ids would not fit comfortably in a GET query string.
 * A failure (e.g. 0027 not applied) degrades to "no time shown", never an
 * error page.
 */
export async function listTimeSummaries(
  ticketIds: readonly string[],
): Promise<TicketTimeSummaries> {
  if (ticketIds.length === 0) return {};

  const supabase = await createClient();
  const { data, error } = await supabase.rpc("ticket_time_summary", {
    p_ticket_ids: [...ticketIds],
  });

  if (error) {
    console.error(
      `[time] Could not load time summaries: ${error.code ?? "?"} ${error.message}`,
    );
    return {};
  }

  const summaries: TicketTimeSummaries = {};
  for (const row of data ?? []) {
    summaries[row.ticket_id] = {
      loggedMs: Number(row.logged_seconds) * 1000,
      runningSince: row.running_since ?? [],
    };
  }
  return summaries;
}

/** Summaries for these tickets plus the caller's running timer, in parallel. */
export async function getTicketTimeContext(
  ticketIds: readonly string[],
): Promise<TicketTimeContext> {
  const [summaries, running] = await Promise.all([
    listTimeSummaries(ticketIds),
    getRunningTimer(),
  ]);
  return {
    summaries,
    running: running
      ? {
          ticketId: running.ticket_id,
          ticketNumber: running.ticket?.ticket_number ?? "another ticket",
        }
      : null,
  };
}
