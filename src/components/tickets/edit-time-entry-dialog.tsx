"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Controller, useForm, useWatch } from "react-hook-form";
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
import { formatDuration } from "@/lib/time-tracking/format";
import {
  timeEntryFormSchema,
  type TimeEntryFormInput,
  type TimeEntryFormValues,
} from "@/lib/validations/time-entry";
import type { TicketTimeEntryView } from "@/types/app";

/** The `datetime-local` format: local time, minute precision. */
const LOCAL_INPUT_FORMAT = "yyyy-MM-dd'T'HH:mm";

function toLocalInput(iso: string): string {
  return format(new Date(iso), LOCAL_INPUT_FORMAT);
}

/** The entry as stored, in the shape the form edits. */
function formValuesFor(entry: TicketTimeEntryView): TimeEntryFormInput {
  return {
    startedAt: toLocalInput(entry.started_at),
    endedAt: entry.ended_at ? toLocalInput(entry.ended_at) : "",
    note: entry.note ?? "",
  };
}

/**
 * The ISO instant to send for a field. The inputs only show minutes, so an
 * untouched field keeps the stored value — editing just the note must not
 * shave the seconds off the entry.
 */
function toIso(local: string, stored: string | null): string {
  if (stored && toLocalInput(stored) === local) return stored;
  return new Date(local).toISOString();
}

/** Live length of what is typed, or null while it is not a valid span. */
function previewDuration(startedAt: string, endedAt: string): string | null {
  const ms = new Date(endedAt).getTime() - new Date(startedAt).getTime();
  if (Number.isNaN(ms) || ms <= 0) return null;
  return formatDuration(ms);
}

/** Correct a stopped entry — its start, end and note — or delete it outright. */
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

  const [startedAt, endedAt] = useWatch({ control, name: ["startedAt", "endedAt"] });
  const duration = previewDuration(startedAt, endedAt);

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
      startedAt: toIso(values.startedAt, entry.started_at),
      endedAt: toIso(values.endedAt, entry.ended_at),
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
              Duration:{" "}
              <span className="font-medium text-foreground tabular-nums">
                {duration ?? "—"}
              </span>
            </DialogDescription>
          </DialogHeader>

          <FieldGroup className="py-4">
            <TextField
              control={control}
              name="startedAt"
              label="Start"
              type="datetime-local"
              autoFocus
            />
            <TextField
              control={control}
              name="endedAt"
              label="End"
              type="datetime-local"
            />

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
