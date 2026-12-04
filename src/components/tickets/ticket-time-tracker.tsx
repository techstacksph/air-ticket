"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { format } from "date-fns";
import { toast } from "sonner";
import { Loader2, Play, Square, Timer, Trash2 } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { EditTimeEntryDialog } from "@/components/tickets/edit-time-entry-dialog";
import {
  deleteTimeEntry,
  startTicketTimer,
  stopTicketTimer,
} from "@/app/(app)/tickets/time-actions";
import {
  canDeleteTimeEntry,
  canEditTimeEntry,
  canTrackTime,
} from "@/lib/projects/roles";
import {
  entryDurationMs,
  formatClock,
  formatDuration,
  totalDurationMs,
} from "@/lib/time-tracking/format";
import { useNow } from "@/lib/time-tracking/use-now";
import { displayName, initialsOf } from "@/lib/users";
import { cn } from "@/lib/utils";
import type { RunningTimer, TicketActor, TicketTimeEntryView } from "@/types/app";

/** How many entries to show before "Show all". */
const COLLAPSED_COUNT = 3;

type Person = TicketTimeEntryView["user"];

/**
 * A ticket's time, as one self-contained panel:
 *
 *   stopwatch    the one big number — your clock, live while it runs
 *   Start/Stop   a single button
 *   entries      each stopped entry of yours can be corrected (pencil)
 *   consumed     per-person split when several people logged time, then the
 *                total time consumed on the ticket
 *
 * Permission checks mirror the ticket_time_entries policies (0026). They decide
 * what is offered, never what is allowed — a refusal arrives as a toast.
 */
export function TicketTimeTracker({
  ticketId,
  entries,
  actor,
  runningTimer,
  onChanged,
}: {
  ticketId: string;
  entries: TicketTimeEntryView[];
  actor: TicketActor;
  /** The caller's running timer anywhere, to warn before switching tickets. */
  runningTimer: RunningTimer | null;
  /** Lets the board dialog refetch, since it has no server round trip. */
  onChanged?: () => void;
}) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [showAll, setShowAll] = useState(false);

  const mine = entries.find(
    (entry) => entry.user_id === actor.id && entry.ended_at === null,
  );
  const runningElsewhere =
    runningTimer && runningTimer.ticket_id !== ticketId ? runningTimer : null;

  const now = useNow(entries.some((entry) => entry.ended_at === null));
  const total = totalDurationMs(entries, now);
  const perPerson = splitByPerson(entries, actor.id, now);
  const visible = showAll ? entries : entries.slice(0, COLLAPSED_COUNT);
  const canTrack = canTrackTime(actor);

  function run(action: () => Promise<{ ok: boolean; error?: string }>, success: string) {
    startTransition(async () => {
      const result = await action();
      if (!result.ok) {
        toast.error(result.error ?? "Something went wrong.");
        return;
      }
      toast.success(success);
      router.refresh();
      onChanged?.();
    });
  }

  return (
    <section
      aria-labelledby={`time-${ticketId}`}
      className={cn(
        "rounded-xl border bg-card shadow-xs transition-colors",
        mine && "border-emerald-500/50",
      )}
    >
      <div className="flex items-center justify-between gap-2 px-4 pt-3.5">
        <h3
          id={`time-${ticketId}`}
          className="flex items-center gap-1.5 text-sm font-medium"
        >
          <Timer className="size-4 text-muted-foreground" aria-hidden />
          Time tracking
        </h3>
        {mine ? (
          <span className="flex items-center gap-1.5 text-xs font-medium text-emerald-700 dark:text-emerald-400">
            <span className="relative flex size-2" aria-hidden>
              <span className="absolute inline-flex size-full animate-ping rounded-full bg-emerald-500 opacity-60 motion-reduce:animate-none" />
              <span className="relative inline-flex size-2 rounded-full bg-emerald-500" />
            </span>
            Recording
          </span>
        ) : null}
      </div>

      {/* The stopwatch: the one prominent number in the panel. */}
      {canTrack ? (
        <div className="space-y-3 px-4 pb-4 pt-2">
          <div>
            <p
              className={cn(
                "font-mono text-3xl font-semibold tracking-tight tabular-nums",
                mine ? "text-emerald-700 dark:text-emerald-400" : "text-muted-foreground/70",
              )}
              suppressHydrationWarning
              aria-live="off"
            >
              {formatClock(mine ? entryDurationMs(mine, now) : 0)}
            </p>
            <p className="text-xs text-muted-foreground">
              {mine
                ? `Started at ${format(new Date(mine.started_at), "HH:mm")}`
                : "Press Start when you begin working on this ticket."}
            </p>
          </div>

          {mine ? (
            <Button
              variant="destructive"
              className="w-full"
              disabled={isPending}
              onClick={() => run(stopTicketTimer, "Timer stopped.")}
            >
              {isPending ? (
                <Loader2 className="animate-spin" aria-hidden />
              ) : (
                <Square className="fill-current" aria-hidden />
              )}
              Stop
            </Button>
          ) : (
            <Button
              className="w-full bg-emerald-600 text-white hover:bg-emerald-600/90"
              disabled={isPending}
              onClick={() =>
                run(
                  () => startTicketTimer({ ticketId }),
                  runningElsewhere
                    ? `Timer moved here from ${runningElsewhere.ticket?.ticket_number ?? "another ticket"}.`
                    : "Timer started.",
                )
              }
            >
              {isPending ? (
                <Loader2 className="animate-spin" aria-hidden />
              ) : (
                <Play className="fill-current" aria-hidden />
              )}
              Start
            </Button>
          )}

          {runningElsewhere && !mine ? (
            <p className="rounded-md bg-amber-500/10 px-2.5 py-1.5 text-xs text-amber-800 dark:text-amber-300">
              Your timer is running on{" "}
              <Link
                href={`/tickets/${runningElsewhere.ticket_id}`}
                className="font-medium underline underline-offset-2"
              >
                {runningElsewhere.ticket?.ticket_number ?? "another ticket"}
              </Link>
              . Starting here stops it.
            </p>
          ) : null}
        </div>
      ) : (
        <div className="h-3" />
      )}

      {/* Entries. */}
      {entries.length > 0 ? (
        <ul className="border-t">
          {visible.map((entry) => {
            const running = entry.ended_at === null;
            return (
              <li
                key={entry.id}
                className="group flex items-center gap-2.5 px-4 py-2 text-sm"
              >
                <PersonAvatar person={entry.user} />

                <div className="min-w-0 flex-1">
                  <p className="truncate">
                    {entry.user_id === actor.id
                      ? "You"
                      : displayName(entry.user, "Former member")}
                    <span className="text-muted-foreground">
                      {", "}
                      {format(new Date(entry.started_at), "d MMM, HH:mm")}
                    </span>
                  </p>
                  {entry.note ? (
                    <p
                      className="truncate text-xs text-muted-foreground"
                      title={entry.note}
                    >
                      {entry.note}
                    </p>
                  ) : null}
                </div>

                <span
                  className={cn(
                    "shrink-0 tabular-nums",
                    running
                      ? "text-xs font-medium text-emerald-700 dark:text-emerald-400"
                      : "font-medium",
                  )}
                  suppressHydrationWarning
                >
                  {running ? "Running" : formatDuration(entryDurationMs(entry, now))}
                </span>

                {/* Fixed-width slot so durations line up whether a row has
                    two actions, one, or none. */}
                <span className="flex w-15 shrink-0 justify-end gap-0.5">
                  {!running && canEditTimeEntry(actor, entry) ? (
                    <EditTimeEntryDialog entry={entry} onChanged={onChanged} />
                  ) : null}
                  {!running && canDeleteTimeEntry(actor, entry) ? (
                    <DeleteEntryButton
                      disabled={isPending}
                      onConfirm={() =>
                        run(
                          () => deleteTimeEntry({ entryId: entry.id }),
                          "Entry deleted.",
                        )
                      }
                    />
                  ) : null}
                </span>
              </li>
            );
          })}

          {entries.length > COLLAPSED_COUNT ? (
            <li className="px-2 pb-1">
              <Button
                variant="ghost"
                size="sm"
                className="w-full text-muted-foreground"
                onClick={() => setShowAll((value) => !value)}
              >
                {showAll ? "Show fewer" : `Show all ${entries.length} entries`}
              </Button>
            </li>
          ) : null}
        </ul>
      ) : (
        <p className="border-t px-4 py-3 text-sm text-muted-foreground">
          No time logged on this ticket yet.
        </p>
      )}

      {/* Time consumed: who spent what, then the total. */}
      <div className="space-y-1.5 rounded-b-xl border-t bg-muted/40 px-4 py-3">
        {perPerson.length > 1
          ? perPerson.map((person) => (
              <div
                key={person.key}
                className="flex items-center justify-between gap-3 text-sm"
              >
                <span className="truncate text-muted-foreground">{person.name}</span>
                <span className="tabular-nums" suppressHydrationWarning>
                  {formatDuration(person.ms)}
                </span>
              </div>
            ))
          : null}
        <div className="flex items-baseline justify-between gap-3">
          <span className="text-sm font-medium">Total time consumed</span>
          <span
            className="text-base font-semibold tabular-nums"
            suppressHydrationWarning
          >
            {entries.length > 0 ? formatDuration(total) : "0m"}
          </span>
        </div>
      </div>
    </section>
  );
}

/** Time per person, largest first, with the caller labelled "You". */
function splitByPerson(
  entries: TicketTimeEntryView[],
  actorId: string,
  now: number,
): { key: string; name: string; ms: number }[] {
  const totals = new Map<string, { name: string; ms: number }>();
  for (const entry of entries) {
    const key = entry.user_id ?? "former";
    const name =
      entry.user_id === actorId ? "You" : displayName(entry.user, "Former member");
    const current = totals.get(key) ?? { name, ms: 0 };
    current.ms += entryDurationMs(entry, now);
    totals.set(key, current);
  }
  return [...totals.entries()]
    .map(([key, value]) => ({ key, ...value }))
    .sort((a, b) => b.ms - a.ms);
}

function PersonAvatar({ person }: { person: Person }) {
  return (
    <Avatar className="size-6">
      {person?.avatar_url ? <AvatarImage src={person.avatar_url} alt="" /> : null}
      <AvatarFallback className="text-[10px]">
        {person ? initialsOf(person) : "?"}
      </AvatarFallback>
    </Avatar>
  );
}

/** Delete an entry after a confirmation: your own, or anyone's as a system admin. */
function DeleteEntryButton({
  disabled,
  onConfirm,
}: {
  disabled: boolean;
  onConfirm: () => void;
}) {
  return (
    <AlertDialog>
      <AlertDialogTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          className="size-7 text-muted-foreground hover:text-destructive"
          disabled={disabled}
          aria-label="Delete time entry"
        >
          <Trash2 aria-hidden />
        </Button>
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Delete this time entry?</AlertDialogTitle>
          <AlertDialogDescription>
            It is removed from the ticket&apos;s total permanently.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction variant="destructive" onClick={onConfirm}>
            Delete
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
