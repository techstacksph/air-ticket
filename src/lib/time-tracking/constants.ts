/**
 * Time-tracking limits.
 *
 * The database enforces the note length (CHECK in 0026) and caps an entry
 * INSERTED with both ends set at 24 hours (guard_ticket_time_entry()). The
 * copies here are for form validation and nicer messages. Change both together.
 */

/**
 * Longest an edited entry may be. A running timer that is stopped late is not
 * capped; it can be edited down afterwards.
 */
export const MAX_ENTRY_MINUTES = 24 * 60;

/** Matches the CHECK on ticket_time_entries.note. */
export const MAX_TIME_NOTE_LENGTH = 500;
