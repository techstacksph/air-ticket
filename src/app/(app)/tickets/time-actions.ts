"use server";

import { revalidatePath } from "next/cache";

import { requireUser } from "@/lib/auth/require-user";
import { createClient } from "@/lib/supabase/server";
import { fail, ok, zodFieldErrors, type ActionResult } from "@/lib/actions/result";
import {
  getRunningTimer,
  listTicketTimeEntries,
} from "@/lib/time-tracking/queries";
import type { RunningTimer, TicketTimeEntryView } from "@/types/app";
import {
  deleteTimeEntrySchema,
  timerTicketSchema,
  updateTimeEntrySchema,
} from "@/lib/validations/time-entry";

/**
 * Time-tracking mutations.
 *
 * Start and stop go through the start_ticket_timer / stop_ticket_timer RPCs
 * (0026) so the clock is the database's and "stop the old timer, start the new
 * one" is a single transaction. Nothing here is a permission check — the
 * ticket_time_entries policies decide; these only translate refusals.
 */

/**
 * The running timer is shown in the topbar on every page, so a start or stop
 * has to refresh the shared layout, not just the ticket page.
 */
function revalidateTimeViews() {
  revalidatePath("/", "layout");
}

function describeTimeError(message: string): string {
  console.error(`[time] Postgres refused the change: ${message}`);

  if (message.includes("deleted ticket")) {
    return "This ticket has been deleted.";
  }
  if (message.includes("in the future")) {
    return "Time entries cannot be in the future.";
  }
  if (message.includes("at most 24 hours")) {
    return "A single entry can be at most 24 hours.";
  }
  if (message.includes("ticket_time_entries_positive")) {
    return "The end of an entry must be after its start.";
  }
  if (message.includes("ticket_time_entries_one_running")) {
    return "You already have a timer running. Refresh and try again.";
  }
  if (
    message.includes("row-level security") ||
    message.includes("ticket_time_entries")
  ) {
    return "You do not have permission to track time on this ticket.";
  }
  if (
    message.includes("start_ticket_timer") ||
    message.includes("stop_ticket_timer")
  ) {
    // PGRST202: the function does not exist — the migration was not applied.
    return "Time tracking is not set up yet (migration 0026 has not been applied).";
  }
  return "Could not save the time entry. Please try again.";
}

/**
 * Fetch a ticket's time entries and the caller's running timer for a Client
 * Component. The board's detail dialog asks for these when it opens, the same
 * way it fetches attachments, so the board itself carries no time data.
 */
export async function getTicketTimeData(input: unknown): Promise<
  ActionResult<{ entries: TicketTimeEntryView[]; runningTimer: RunningTimer | null }>
> {
  await requireUser();

  const parsed = timerTicketSchema.safeParse(input);
  if (!parsed.success) return fail("Invalid request.");

  const [entries, runningTimer] = await Promise.all([
    listTicketTimeEntries(parsed.data.ticketId),
    getRunningTimer(),
  ]);
  return ok({ entries, runningTimer });
}

/** Start a timer on a ticket. Any timer running elsewhere is stopped first. */
export async function startTicketTimer(input: unknown): Promise<ActionResult> {
  await requireUser();

  const parsed = timerTicketSchema.safeParse(input);
  if (!parsed.success) return fail("Invalid request.");

  const supabase = await createClient();
  const { error } = await supabase.rpc("start_ticket_timer", {
    p_ticket: parsed.data.ticketId,
  });

  if (error) return fail(describeTimeError(error.message));

  revalidateTimeViews();
  return ok();
}

/** Stop the caller's running timer, wherever it is. */
export async function stopTicketTimer(): Promise<ActionResult<{ stopped: boolean }>> {
  await requireUser();

  const supabase = await createClient();
  const { data, error } = await supabase.rpc("stop_ticket_timer");

  if (error) return fail(describeTimeError(error.message));

  revalidateTimeViews();
  // A plpgsql function returning a row type answers an all-null row, not null,
  // when nothing was updated — so test the id rather than the object.
  return ok({ stopped: Boolean(data?.id) });
}

/**
 * Correct a stopped entry's start, end and note.
 *
 * Both ends are editable. The schema rejects an end before the start, in the
 * future, or more than 24 hours after the start; guard_ticket_time_entry()
 * re-checks the first two, since the CHECK and trigger are the real gate.
 *
 * Only your own entries — ticket_time_entries_update allows nothing else, and
 * a refused UPDATE matches no rows, which the count below reports.
 */
export async function updateTimeEntry(input: unknown): Promise<ActionResult> {
  await requireUser();

  const parsed = updateTimeEntrySchema.safeParse(input);
  if (!parsed.success) {
    return fail("Check the highlighted fields.", zodFieldErrors(parsed.error));
  }

  const { entryId, startedAt, endedAt, note } = parsed.data;
  const supabase = await createClient();

  // Filtered by RLS, so an entry the caller cannot see is simply not found.
  const { data: entry } = await supabase
    .from("ticket_time_entries")
    .select("id, ended_at")
    .eq("id", entryId)
    .maybeSingle();

  if (!entry) return fail("That entry no longer exists.");
  if (!entry.ended_at) return fail("Stop the timer before editing this entry.");

  const { error, count } = await supabase
    .from("ticket_time_entries")
    .update(
      {
        started_at: new Date(startedAt).toISOString(),
        ended_at: new Date(endedAt).toISOString(),
        note,
      },
      { count: "exact" },
    )
    .eq("id", entryId);

  if (error) return fail(describeTimeError(error.message));
  if ((count ?? 0) === 0) return fail("You can only edit your own time entries.");

  revalidateTimeViews();
  return ok();
}

/** Delete a time entry. Yours, or anyone's as a system admin. */
export async function deleteTimeEntry(input: unknown): Promise<ActionResult> {
  await requireUser();

  const parsed = deleteTimeEntrySchema.safeParse(input);
  if (!parsed.success) return fail("Invalid request.");

  const supabase = await createClient();

  // A DELETE the policy refuses raises nothing and simply matches no rows, so
  // the count is what says whether it was allowed.
  const { error, count } = await supabase
    .from("ticket_time_entries")
    .delete({ count: "exact" })
    .eq("id", parsed.data.entryId);

  if (error) return fail(describeTimeError(error.message));
  if ((count ?? 0) === 0) {
    return fail("That entry no longer exists, or it is not yours to delete.");
  }

  revalidateTimeViews();
  return ok();
}
