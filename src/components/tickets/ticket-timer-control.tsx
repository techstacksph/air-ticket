"use client";

import { useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Loader2, Play, Square, Timer } from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  startTicketTimer,
  stopTicketTimer,
} from "@/app/(app)/tickets/time-actions";
import { formatDuration, summaryDurationMs } from "@/lib/time-tracking/format";
import { useNow } from "@/lib/time-tracking/use-now";
import { cn } from "@/lib/utils";
import type { TicketTimeSummary } from "@/types/app";

/**
 * Compact time tracking for a board card or a list row: the ticket's time
 * consumed (live while anyone's timer runs) and a single Start/Stop button.
 *
 * The full panel — entries, editing, per-person split — stays in the ticket
 * dialog and page; this is the "start working without opening it" shortcut.
 */
export function TicketTimerControl({
  ticketId,
  ticketNumber,
  summary,
  runningHere,
  runningElsewhere,
  canTrack,
  className,
}: {
  ticketId: string;
  ticketNumber: string;
  /** Absent when no time has been logged on this ticket. */
  summary: TicketTimeSummary | undefined;
  /** The caller's own timer is running on THIS ticket. */
  runningHere: boolean;
  /** Ticket number the caller's timer is running on elsewhere, if any. */
  runningElsewhere: string | null;
  /** Mirrors canTrackTime(); false shows the total only. */
  canTrack: boolean;
  className?: string;
}) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();

  const ticking = (summary?.runningSince.length ?? 0) > 0;
  const now = useNow(ticking);
  const totalMs = summary ? summaryDurationMs(summary, now) : 0;

  function toggle() {
    startTransition(async () => {
      const result = runningHere
        ? await stopTicketTimer()
        : await startTicketTimer({ ticketId });

      if (!result.ok) {
        toast.error(result.error);
        return;
      }

      toast.success(
        runningHere
          ? `Timer stopped on ${ticketNumber}.`
          : runningElsewhere
            ? `Timer moved from ${runningElsewhere} to ${ticketNumber}.`
            : `Timer started on ${ticketNumber}.`,
      );
      router.refresh();
    });
  }

  return (
    <div className={cn("flex items-center gap-1.5", className)}>
      <span
        className={cn(
          "flex items-center gap-1 text-xs tabular-nums",
          runningHere
            ? "font-medium text-emerald-700 dark:text-emerald-400"
            : totalMs > 0
              ? "text-foreground"
              : "text-muted-foreground",
        )}
        title="Time consumed on this ticket"
        suppressHydrationWarning
      >
        {runningHere ? (
          <span className="relative flex size-1.5" aria-hidden>
            <span className="absolute inline-flex size-full animate-ping rounded-full bg-emerald-500 opacity-60 motion-reduce:animate-none" />
            <span className="relative inline-flex size-1.5 rounded-full bg-emerald-500" />
          </span>
        ) : (
          <Timer className="size-3.5 text-muted-foreground" aria-hidden />
        )}
        {totalMs > 0 ? formatDuration(totalMs) : "0m"}
      </span>

      {canTrack ? (
        <Button
          type="button"
          size="icon"
          variant="ghost"
          onClick={toggle}
          disabled={isPending}
          className={cn(
            "size-6 rounded-full",
            runningHere
              ? "bg-destructive/10 text-destructive hover:bg-destructive/20 hover:text-destructive"
              : "text-emerald-700 hover:bg-emerald-500/15 hover:text-emerald-700 dark:text-emerald-400",
          )}
          aria-label={
            runningHere
              ? `Stop timer on ${ticketNumber}`
              : `Start timer on ${ticketNumber}`
          }
          title={
            runningHere
              ? "Stop timer"
              : runningElsewhere
                ? `Start here (stops ${runningElsewhere})`
                : "Start timer"
          }
        >
          {isPending ? (
            <Loader2 className="size-3 animate-spin" aria-hidden />
          ) : runningHere ? (
            <Square className="size-3 fill-current" aria-hidden />
          ) : (
            <Play className="size-3 fill-current" aria-hidden />
          )}
        </Button>
      ) : null}
    </div>
  );
}
