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

/**
 * The edit form. Hours and minutes are separate fields because "1h 30m" is how
 * people think about time, and a single minutes box invites "90 or 1.5?".
 */
export const timeEntryFormSchema = z
  .object({
    hours: z.coerce
      .number<string>()
      .int({ error: "Whole hours only." })
      .min(0, { error: "Cannot be negative." })
      .max(24, { error: "At most 24 hours." }),
    minutes: z.coerce
      .number<string>()
      .int({ error: "Whole minutes only." })
      .min(0, { error: "Cannot be negative." })
      .max(59, { error: "0–59." }),
    note: z
      .string()
      .trim()
      .max(MAX_TIME_NOTE_LENGTH, {
        error: `At most ${MAX_TIME_NOTE_LENGTH} characters.`,
      }),
  })
  .refine((value) => value.hours * 60 + value.minutes > 0, {
    error: "Enter some time.",
    path: ["minutes"],
  })
  .refine((value) => value.hours * 60 + value.minutes <= MAX_ENTRY_MINUTES, {
    error: "An entry can be at most 24 hours.",
    path: ["hours"],
  });

export type TimeEntryFormInput = z.input<typeof timeEntryFormSchema>;
export type TimeEntryFormValues = z.output<typeof timeEntryFormSchema>;

/** What the update action receives: the entry, its new length and its note. */
export const updateTimeEntrySchema = z.object({
  entryId: z.uuid(),
  durationMinutes: z
    .number()
    .int()
    .min(1, { error: "Enter some time." })
    .max(MAX_ENTRY_MINUTES, { error: "An entry can be at most 24 hours." }),
  note: z
    .string()
    .trim()
    .max(MAX_TIME_NOTE_LENGTH)
    .transform((value) => (value === "" ? null : value)),
});
