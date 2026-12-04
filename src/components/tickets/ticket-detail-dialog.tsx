"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useForm, Controller } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { toast } from "sonner";
import { ExternalLink, Loader2, Pencil } from "lucide-react";
import { format } from "date-fns";
import { RelativeTime } from "@/components/common/relative-time";

import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import {
  Field,
  FieldError,
  FieldGroup,
  FieldLabel,
} from "@/components/ui/field";
import { TextField } from "@/components/forms/text-field";
import { PriorityBadge, StatusBadge } from "@/components/tickets/ticket-badges";
import { TicketControls } from "@/components/tickets/ticket-controls";
import { TicketAttachments } from "@/components/tickets/ticket-attachments";
import { TicketTimeTracker } from "@/components/tickets/ticket-time-tracker";
import { updateTicketDetails } from "@/app/(app)/tickets/actions";
import { getTicketAttachments } from "@/app/(app)/tickets/attachment-actions";
import { getTicketTimeData } from "@/app/(app)/tickets/time-actions";
import { applyServerErrors } from "@/lib/forms/apply-server-errors";
import {
  updateTicketDetailsSchema,
  type UpdateTicketDetailsInput,
  type UpdateTicketDetailsValues,
} from "@/lib/validations/ticket";
import { initialsOf, displayName } from "@/lib/users";
import { canAttachImages } from "@/lib/projects/roles";
import type {
  Category,
  ProjectMemberWithProfile,
  RunningTimer,
  TicketActor,
  TicketAttachmentView,
  TicketTimeEntryView,
  TicketWithRelations,
} from "@/types/app";

/**
 * Full ticket in a modal, opened from a board card.
 *
 * Everything renders from data the board already fetched, so opening a card
 * costs no round trip. Editing happens inline rather than in a second dialog —
 * nesting modals to change a title is worse than swapping the same surface into
 * a form.
 *
 * Attachments are the one exception, and deliberately so. They are fetched when
 * the dialog opens rather than carried by the board, because the board renders
 * every card on screen and none of them show an image — and because the signed
 * URLs expire, so a board loaded an hour ago would hand over dead links.
 */
export function TicketDetailDialog({
  ticket,
  actor,
  agents,
  categories,
  canEdit,
  open,
  onOpenChange,
}: {
  ticket: TicketWithRelations;
  actor: TicketActor;
  agents: ProjectMemberWithProfile[];
  categories: Category[];
  canEdit: boolean;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const [editing, setEditing] = useState(false);
  // null means "not fetched yet", which is what renders the loading line. A
  // separate boolean would have to be flipped synchronously inside the effect
  // below, and the React Compiler lint rules reject that — rightly, since it
  // causes a cascading render. Keeping the loaded data itself as the signal
  // also means reopening a card shows what it had rather than flashing a
  // spinner while the same list is fetched again.
  const [attachments, setAttachments] = useState<TicketAttachmentView[] | null>(
    null,
  );

  const loadAttachments = useCallback(async () => {
    const result = await getTicketAttachments({ ticketId: ticket.id });
    // A failure leaves the section empty rather than blocking the dialog; the
    // rest of the ticket is still worth reading.
    setAttachments(result.ok ? result.data : []);
  }, [ticket.id]);

  // Only while open, so closed cards cost nothing — that is the whole reason
  // the board stays fast with attachments in the system.
  //
  // react-hooks/set-state-in-effect is disabled here deliberately. Fetching on
  // open is the "subscribe to an external system" case the rule carves out, and
  // there is no event handler to move it into: `open` is owned by the parent
  // card, so Radix's onOpenChange never fires for the opening transition. The
  // state it sets is the fetched data itself, not a flag derived from props.
  useEffect(() => {
    if (!open) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void loadAttachments();
  }, [open, loadAttachments]);

  // Time entries follow the same fetch-on-open pattern, for the same reasons:
  // closed cards cost nothing, and a running clock needs fresh data anyway.
  const [timeData, setTimeData] = useState<{
    entries: TicketTimeEntryView[];
    runningTimer: RunningTimer | null;
  } | null>(null);

  const loadTimeData = useCallback(async () => {
    const result = await getTicketTimeData({ ticketId: ticket.id });
    setTimeData(result.ok ? result.data : { entries: [], runningTimer: null });
  }, [ticket.id]);

  useEffect(() => {
    if (!open) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- see above.
    void loadTimeData();
  }, [open, loadTimeData]);

  const form = useForm<UpdateTicketDetailsInput, unknown, UpdateTicketDetailsValues>({
    resolver: zodResolver(updateTicketDetailsSchema),
    defaultValues: {
      ticketId: ticket.id,
      title: ticket.title,
      description: ticket.description ?? "",
    },
  });

  const {
    control,
    handleSubmit,
    reset,
    setError,
    formState: { isSubmitting },
  } = form;

  function resetForm() {
    reset({
      ticketId: ticket.id,
      title: ticket.title,
      description: ticket.description ?? "",
    });
  }

  async function onSubmit(values: UpdateTicketDetailsValues) {
    const result = await updateTicketDetails(values);

    if (!result.ok) {
      const message = applyServerErrors(result, setError);
      if (message) toast.error(message);
      return;
    }

    setEditing(false);
    toast.success("Ticket updated.");
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        onOpenChange(next);
        // Leaving the dialog abandons any unsaved edit, so the next open shows
        // what is actually stored.
        if (!next) {
          setEditing(false);
          resetForm();
        }
      }}
    >
      {/* p-0 and a flex column: the header stays put while each column
          scrolls on its own, so the timer never scrolls out of reach while
          reading a long description. */}
      <DialogContent className="flex max-h-[92svh] flex-col gap-0 overflow-hidden p-0 sm:max-w-4xl lg:max-w-5xl">
        <DialogHeader className="gap-2.5 border-b px-6 pb-4 pt-5">
          {/* pr-10 keeps clear of the dialog's own close button. */}
          <div className="flex flex-wrap items-center gap-2 pr-10">
            <span className="rounded-md bg-muted px-1.5 py-0.5 font-mono text-xs font-medium text-muted-foreground">
              {ticket.ticket_number}
            </span>
            <StatusBadge status={ticket.status} />
            <PriorityBadge priority={ticket.priority} />

            <Button
              variant="ghost"
              size="sm"
              asChild
              className="ml-auto text-muted-foreground"
            >
              <Link href={`/tickets/${ticket.id}`}>
                <ExternalLink aria-hidden />
                Open full page
              </Link>
            </Button>
          </div>

          <DialogTitle className="text-left text-xl font-semibold leading-snug tracking-tight text-balance">
            {ticket.title}
          </DialogTitle>

          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-muted-foreground">
            <span className="flex items-center gap-1.5">
              <Avatar className="size-5">
                {ticket.creator?.avatar_url ? (
                  <AvatarImage src={ticket.creator.avatar_url} alt="" />
                ) : null}
                <AvatarFallback className="text-[9px]">
                  {ticket.creator ? initialsOf(ticket.creator) : "?"}
                </AvatarFallback>
              </Avatar>
              <span>
                Raised by{" "}
                <span className="font-medium text-foreground">
                  {displayName(ticket.creator)}
                </span>{" "}
                on {format(new Date(ticket.created_at), "d MMM yyyy, HH:mm")}
              </span>
            </span>
            <span>
              Updated <RelativeTime value={ticket.updated_at} />
            </span>
          </div>
        </DialogHeader>

        <div className="grid min-h-0 flex-1 overflow-y-auto md:grid-cols-[minmax(0,1fr)_340px] md:overflow-hidden">
          <div className="flex flex-col gap-6 px-6 py-5 md:overflow-y-auto">
            {editing ? (
              <form onSubmit={handleSubmit(onSubmit)} noValidate>
                <FieldGroup>
                  <TextField control={control} name="title" label="Title" autoFocus />

                  <Controller
                    control={control}
                    name="description"
                    render={({ field, fieldState }) => (
                      <Field data-invalid={Boolean(fieldState.error)}>
                        <FieldLabel htmlFor="quick-description">
                          Description
                        </FieldLabel>
                        <Textarea
                          {...field}
                          value={field.value ?? ""}
                          id="quick-description"
                          // The shadcn Textarea sets field-sizing-content and
                          // min-h-16, which override the rows attribute — the
                          // floor has to be a class.
                          className="min-h-56"
                          aria-invalid={Boolean(fieldState.error)}
                        />
                        <FieldError
                          errors={fieldState.error ? [fieldState.error] : undefined}
                        />
                      </Field>
                    )}
                  />

                  <div className="flex justify-end gap-2">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={isSubmitting}
                      onClick={() => {
                        setEditing(false);
                        resetForm();
                      }}
                    >
                      Cancel
                    </Button>
                    <Button type="submit" size="sm" disabled={isSubmitting}>
                      {isSubmitting ? (
                        <>
                          <Loader2 className="animate-spin" aria-hidden />
                          Saving…
                        </>
                      ) : (
                        "Save changes"
                      )}
                    </Button>
                  </div>
                </FieldGroup>
              </form>
            ) : (
              <>
                <section className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-sm font-medium">Description</h3>
                    {canEdit ? (
                      <Button
                        variant="ghost"
                        size="sm"
                        className="text-muted-foreground"
                        onClick={() => setEditing(true)}
                      >
                        <Pencil aria-hidden />
                        Edit
                      </Button>
                    ) : null}
                  </div>

                  {/* whitespace-pre-wrap keeps the reporter's line breaks
                      without rendering their text as HTML. max-w-prose keeps
                      lines readable in the wide column. */}
                  {ticket.description ? (
                    <p className="max-w-prose whitespace-pre-wrap text-sm leading-relaxed">
                      {ticket.description}
                    </p>
                  ) : canEdit ? (
                    <button
                      type="button"
                      onClick={() => setEditing(true)}
                      className="w-full rounded-lg border border-dashed px-4 py-6 text-left text-sm text-muted-foreground transition-colors hover:border-foreground/30 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                    >
                      No description yet. Add the steps, context or links
                      someone needs to pick this up.
                    </button>
                  ) : (
                    <p className="text-sm text-muted-foreground">
                      No description was given.
                    </p>
                  )}
                </section>

                <div className="border-t pt-5">
                  {attachments === null ? (
                    <p className="flex items-center gap-2 text-sm text-muted-foreground">
                      <Loader2 className="size-3.5 animate-spin" aria-hidden />
                      Loading images…
                    </p>
                  ) : (
                    <TicketAttachments
                      ticketId={ticket.id}
                      attachments={attachments}
                      canModify={canAttachImages(actor)}
                      onChanged={loadAttachments}
                    />
                  )}
                </div>
              </>
            )}

          </div>

          <aside className="space-y-6 border-t bg-muted/40 px-5 py-5 md:overflow-y-auto md:border-t-0 md:border-l">
            {timeData === null ? (
              // Same footprint as the loaded panel, so nothing jumps.
              <div className="flex h-44 items-center justify-center gap-2 rounded-xl border bg-card text-sm text-muted-foreground">
                <Loader2 className="size-4 animate-spin" aria-hidden />
                Loading time…
              </div>
            ) : (
              <TicketTimeTracker
                ticketId={ticket.id}
                entries={timeData.entries}
                actor={actor}
                runningTimer={timeData.runningTimer}
                onChanged={loadTimeData}
              />
            )}

            <section className="space-y-3">
              <h3 className="text-sm font-medium">Details</h3>
              <TicketControls
                ticket={ticket}
                actor={actor}
                agents={agents}
                categories={categories}
              />
            </section>
          </aside>
        </div>
      </DialogContent>
    </Dialog>
  );
}
