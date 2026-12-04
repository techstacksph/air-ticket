"use client";

import { useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Loader2, Square } from "lucide-react";

import { Button } from "@/components/ui/button";
import { stopTicketTimer } from "@/app/(app)/tickets/time-actions";
import { entryDurationMs, formatClock } from "@/lib/time-tracking/format";
import { useNow } from "@/lib/time-tracking/use-now";
import type { RunningTimer } from "@/types/app";

/**
 * Topbar chip for the caller's running timer, visible on every page so a
 * forgotten clock is impossible to miss. Links back to the ticket and stops in
 * one click. Renders nothing when no timer is running.
 */
export function RunningTimerChip({ timer }: { timer: RunningTimer | null }) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const now = useNow(timer !== null);

  if (!timer) return null;

  const label = timer.ticket?.ticket_number ?? "Ticket";

  function stop() {
    startTransition(async () => {
      const result = await stopTicketTimer();
      if (!result.ok) {
        toast.error(result.error);
        return;
      }
      toast.success(`Timer stopped on ${label}.`);
      router.refresh();
    });
  }

  return (
    <div className="flex items-center gap-1 rounded-full border border-emerald-500/40 bg-emerald-500/5 py-0.5 pl-3 pr-0.5 text-sm">
      <span className="relative flex size-2" aria-hidden>
        <span className="absolute inline-flex size-full animate-ping rounded-full bg-emerald-500 opacity-60" />
        <span className="relative inline-flex size-2 rounded-full bg-emerald-500" />
      </span>
      <Link
        href={`/tickets/${timer.ticket_id}`}
        className="flex items-center gap-2 pl-1 hover:underline underline-offset-2"
        title={timer.ticket?.title ?? undefined}
      >
        <span className="hidden font-medium sm:inline">{label}</span>
        <span className="font-mono tabular-nums" suppressHydrationWarning>
          {formatClock(entryDurationMs(timer, now))}
        </span>
      </Link>
      <Button
        variant="ghost"
        size="icon"
        className="size-7 rounded-full"
        onClick={stop}
        disabled={isPending}
        aria-label={`Stop timer on ${label}`}
      >
        {isPending ? (
          <Loader2 className="animate-spin" aria-hidden />
        ) : (
          <Square className="fill-current" aria-hidden />
        )}
      </Button>
    </div>
  );
}
