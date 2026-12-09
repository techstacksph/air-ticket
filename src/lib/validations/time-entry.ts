import * as z from "zod";

import {
  MAX_ENTRY_MINUTES,
  MAX_TIME_NOTE_LENGTH,
} from "@/lib/time-tracking/constants";

/**
 * Time-tracking validation, shared by the edit form's resolver and the Server
 * Actions that re-check it. The database (0026) is the real gate.
 */

export const timerTicketSchema = z.object({
  ticketId: z.uuid(),
});

export const deleteTimeEntrySchema = z.object({
  entryId: z.uuid(),
});

/** Allowance for clock skew, matching v_skew in guard_ticket_time_entry(). */
const CLOCK_SKEW_MS = 60_000;

/**
 * The rules an entry's span must meet, shared by the form and the action so
 * both report the same message on the same field. The database (0026) checks
 * order and "not in the future"; the 24-hour cap on an edit is app-side only.
 */
function checkSpan(startValue: string, endValue: string, ctx: z.RefinementCtx) {
  const start = new Date(startValue).getTime();
  const end = new Date(endValue).getTime();
  if (Number.isNaN(start) || Number.isNaN(end)) return;

  let message: string | null = null;
  if (end <= start) message = "Must be after the start.";
  else if (end > Date.now() + CLOCK_SKEW_MS) message = "Cannot be in the future.";
  else if (end - start > MAX_ENTRY_MINUTES * 60_000) {
    message = "An entry can be at most 24 hours.";
  }

  if (message) ctx.addIssue({ code: "custom", message, path: ["endedAt"] });
}

const noteSchema = z
  .string()
  .trim()
  .max(MAX_TIME_NOTE_LENGTH, {
    error: `At most ${MAX_TIME_NOTE_LENGTH} characters.`,
  });

/**
 * An `<input type="datetime-local">` value ("2026-12-07T17:09"). Without an
 * offset, `new Date()` reads it as the browser's local time.
 */
const localDateTime = z
  .string()
  .min(1, { error: "Required." })
  .refine((value) => !Number.isNaN(new Date(value).getTime()), {
    error: "Enter a valid date and time.",
  });

/**
 * The edit form: when the stretch of work started and ended, plus a note. The
 * field names match the action's, so server field errors land on the inputs.
 */
export const timeEntryFormSchema = z
  .object({
    startedAt: localDateTime,
    endedAt: localDateTime,
    note: noteSchema,
  })
  .superRefine((value, ctx) => checkSpan(value.startedAt, value.endedAt, ctx));

export type TimeEntryFormInput = z.input<typeof timeEntryFormSchema>;
export type TimeEntryFormValues = z.output<typeof timeEntryFormSchema>;

/** What the update action receives: the entry, its new span (ISO) and note. */
export const updateTimeEntrySchema = z
  .object({
    entryId: z.uuid(),
    startedAt: z.iso.datetime({ offset: true }),
    endedAt: z.iso.datetime({ offset: true }),
    note: noteSchema.transform((value) => (value === "" ? null : value)),
  })
  .superRefine((value, ctx) => checkSpan(value.startedAt, value.endedAt, ctx));
