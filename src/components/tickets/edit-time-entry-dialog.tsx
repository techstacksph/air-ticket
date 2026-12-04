"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Controller, useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { format } from "date-fns";
import { toast } from "sonner";
import { Loader2, Pencil, Trash2 } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Field, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field";
import { TextField } from "@/components/forms/text-field";
import {
  deleteTimeEntry,
  updateTimeEntry,
} from "@/app/(app)/tickets/time-actions";
import { applyServerErrors } from "@/lib/forms/apply-server-errors";
import { MAX_TIME_NOTE_LENGTH } from "@/lib/time-tracking/constants";
import { entryDurationMs } from "@/lib/time-tracking/format";
import {
  timeEntryFormSchema,
  type TimeEntryFormInput,
  type TimeEntryFormValues,
} from "@/lib/validations/time-entry";
import type { TicketTimeEntryView } from "@/types/app";

/** The entry's current length, split the way the form shows it. */
function formValuesFor(entry: TicketTimeEntryView): TimeEntryFormInput {
  const totalMinutes = Math.max(1, Math.round(entryDurationMs(entry) / 60_000));
  return {
    hours: String(Math.floor(totalMinutes / 60)),
    minutes: String(totalMinutes % 60),
    note: entry.note ?? "",
  };
}

/**
 * Correct a stopped entry: its length and note, or delete it outright.
 *
 * The entry keeps the moment it was stopped and its start moves to match the
 * new length (see updateTimeEntry), so only the duration is asked for.
 */
export function EditTimeEntryDialog({
  entry,
  onChanged,
}: {
  entry: TicketTimeEntryView;
  /** Called after a save or delete, for callers that fetched client-side. */
  onChanged?: () => void;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [isDeleting, startDelete] = useTransition();

  const form = useForm<TimeEntryFormInput, unknown, TimeEntryFormValues>({
    resolver: zodResolver(timeEntryFormSchema),
    defaultValues: formValuesFor(entry),
  });

  const {
    control,
    handleSubmit,
    reset,
    setError,
    formState: { isSubmitting },
  } = form;

  const busy = isSubmitting || isDeleting;

  function finish(message: string) {
    toast.success(message);
    setOpen(false);
    router.refresh();
    onChanged?.();
  }

  async function onSubmit(values: TimeEntryFormValues) {
    const result = await updateTimeEntry({
      entryId: entry.id,
      durationMinutes: values.hours * 60 + values.minutes,
      note: values.note,
    });

    if (!result.ok) {
      const message = applyServerErrors(result, setError);
      if (message) toast.error(message);
      return;
    }
    finish("Time updated.");
  }

  function remove() {
    startDelete(async () => {
      const result = await deleteTimeEntry({ entryId: entry.id });
      if (!result.ok) {
        toast.error(result.error);
        return;
      }
      finish("Entry deleted.");
    });
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        // Always open on what is actually stored, not an abandoned edit.
        if (next) reset(formValuesFor(entry));
      }}
    >
      <DialogTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          className="size-7 shrink-0 text-muted-foreground"
          aria-label="Edit time entry"
        >
          <Pencil aria-hidden />
        </Button>
      </DialogTrigger>

      <DialogContent className="sm:max-w-sm">
        <form onSubmit={handleSubmit(onSubmit)} noValidate>
          <DialogHeader>
            <DialogTitle>Edit time</DialogTitle>
            <DialogDescription>
              {format(new Date(entry.started_at), "d MMM yyyy, HH:mm")}
              {entry.ended_at
                ? ` – ${format(new Date(entry.ended_at), "HH:mm")}`
                : ""}
            </DialogDescription>
          </DialogHeader>

          <FieldGroup className="py-4">
            <div className="grid grid-cols-2 gap-3">
              <TextField
                control={control}
                name="hours"
                label="Hours"
                type="number"
                inputMode="numeric"
                min={0}
                max={24}
                autoFocus
              />
              <TextField
                control={control}
                name="minutes"
                label="Minutes"
                type="number"
                inputMode="numeric"
                min={0}
                max={59}
              />
            </div>

            <Controller
              control={control}
              name="note"
              render={({ field, fieldState }) => (
                <Field data-invalid={Boolean(fieldState.error)}>
                  <FieldLabel htmlFor={`time-note-${entry.id}`}>
                    Note (optional)
                  </FieldLabel>
                  <Textarea
                    {...field}
                    id={`time-note-${entry.id}`}
                    rows={3}
                    maxLength={MAX_TIME_NOTE_LENGTH}
                    placeholder="What did you work on?"
                    aria-invalid={Boolean(fieldState.error)}
                  />
                  <FieldError
                    errors={fieldState.error ? [fieldState.error] : undefined}
                  />
                </Field>
              )}
            />
          </FieldGroup>

          <DialogFooter className="sm:justify-between">
            <Button
              type="button"
              variant="ghost"
              className="text-destructive hover:text-destructive"
              onClick={remove}
              disabled={busy}
            >
              {isDeleting ? (
                <Loader2 className="animate-spin" aria-hidden />
              ) : (
                <Trash2 aria-hidden />
              )}
              Delete
            </Button>
            <div className="flex gap-2">
              <Button
                type="button"
                variant="outline"
                onClick={() => setOpen(false)}
                disabled={busy}
              >
                Cancel
              </Button>
              <Button type="submit" disabled={busy}>
                {isSubmitting ? (
                  <Loader2 className="animate-spin" aria-hidden />
                ) : null}
                Save
              </Button>
            </div>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
