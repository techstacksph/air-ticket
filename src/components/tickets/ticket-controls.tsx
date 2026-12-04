"use client";

import { useTransition } from "react";
import { toast } from "sonner";
import { Loader2 } from "lucide-react";

import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Label } from "@/components/ui/label";
import { TicketSchedule } from "@/components/tickets/ticket-schedule";
import { AssigneePicker } from "@/components/tickets/assignee-picker";
import { AssigneeNames } from "@/components/tickets/assignee-stack";
import { canAssignToOthers, isProjectStaff } from "@/lib/projects/roles";
import {
  assignTicket,
  updateTicketCategory,
  updateTicketPriority,
  updateTicketStatus,
} from "@/app/(app)/tickets/actions";
import {
  PRIORITY_LABELS,
  STATUS_LABELS,
  availableStatuses,
} from "@/lib/tickets/constants";
import {
  TICKET_PRIORITIES,
  type Category,
  type ProjectMemberWithProfile,
  type TicketActor,
  type TicketWithRelations,
} from "@/types/app";

const NO_CATEGORY = "__none__";

/**
 * Label on the left, control on the right — the field list reads like a
 * property sheet and takes about half the height of stacked label/control
 * pairs. `minmax(0,1fr)` lets long values truncate instead of widening the rail.
 */
const ROW = "grid grid-cols-[5.5rem_minmax(0,1fr)] items-center gap-3";
const LABEL = "text-sm font-normal text-muted-foreground";

/**
 * The side-panel controls on a ticket.
 *
 * What's rendered follows the same rules as `guard_ticket_change()`: a
 * requester sees a read-only summary plus (once resolved) a Close option, while
 * agents and admins get the full set. Anything this hides, the database refuses
 * anyway — this just avoids offering dead controls.
 */
export function TicketControls({
  ticket,
  actor,
  agents,
  categories,
}: {
  ticket: TicketWithRelations;
  actor: TicketActor;
  /** Agents and managers of THIS project — assignment is project-scoped. */
  agents: ProjectMemberWithProfile[];
  categories: Category[];
}) {
  const [pending, startTransition] = useTransition();

  const isStaff = isProjectStaff(actor);
  const canAssignOthers = canAssignToOthers(actor);
  const statuses = availableStatuses(actor, ticket.status);

  function run(fn: () => Promise<{ ok: boolean; error?: string }>, success: string) {
    startTransition(async () => {
      const result = await fn();
      if (!result.ok) {
        toast.error(result.error ?? "Something went wrong.");
        return;
      }
      toast.success(success);
    });
  }

  return (
    <div className="space-y-3">
      <div className={ROW}>
        <Label htmlFor="ticket-status" className={LABEL}>Status</Label>
        {statuses.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            {ticket.status === "CLOSED"
              ? "This ticket is closed. Raise a new one if the problem returns."
              : "Support staff will update this as they work on it."}
          </p>
        ) : (
          <Select
            value={ticket.status}
            disabled={pending}
            onValueChange={(status) =>
              run(
                () => updateTicketStatus({ ticketId: ticket.id, status }),
                `Status set to ${STATUS_LABELS[status as keyof typeof STATUS_LABELS]}.`,
              )
            }
          >
            <SelectTrigger id="ticket-status" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {/* The current status is always present so the trigger has a
                  matching option, even though it is not a real transition. */}
              <SelectItem value={ticket.status}>
                {STATUS_LABELS[ticket.status]}
              </SelectItem>
              {statuses
                .filter((s) => s !== ticket.status)
                .map((s) => (
                  <SelectItem key={s} value={s}>
                    {STATUS_LABELS[s]}
                  </SelectItem>
                ))}
            </SelectContent>
          </Select>
        )}
      </div>

      <div className={ROW}>
        <Label htmlFor="ticket-priority" className={LABEL}>Priority</Label>
        {isStaff ? (
          <Select
            value={ticket.priority}
            disabled={pending}
            onValueChange={(priority) =>
              run(
                () => updateTicketPriority({ ticketId: ticket.id, priority }),
                "Priority updated.",
              )
            }
          >
            <SelectTrigger id="ticket-priority" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {TICKET_PRIORITIES.map((p) => (
                <SelectItem key={p} value={p}>
                  {PRIORITY_LABELS[p]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        ) : (
          <p className="text-sm">{PRIORITY_LABELS[ticket.priority]}</p>
        )}
      </div>

      <div className={ROW}>
        <Label htmlFor="ticket-category" className={LABEL}>Category</Label>
        {isStaff ? (
          <Select
            value={ticket.category_id ?? NO_CATEGORY}
            disabled={pending}
            onValueChange={(value) =>
              run(
                () =>
                  updateTicketCategory({
                    ticketId: ticket.id,
                    categoryId: value === NO_CATEGORY ? "" : value,
                  }),
                "Category updated.",
              )
            }
          >
            <SelectTrigger id="ticket-category" className="w-full">
              <SelectValue placeholder="Uncategorised" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={NO_CATEGORY}>Uncategorised</SelectItem>
              {categories.map((category) => (
                <SelectItem key={category.id} value={category.id}>
                  {category.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        ) : (
          <p className="text-sm">
            {ticket.category?.name ?? (
              <span className="text-muted-foreground">Uncategorised</span>
            )}
          </p>
        )}
      </div>

      <div className={ROW}>
        <Label htmlFor="ticket-assignee" className={LABEL}>Assigned to</Label>
        {isStaff ? (
          <AssigneePicker
            id="ticket-assignee"
            // The full roster is passed, not a filtered one: the picker
            // disables the rows an agent may not touch instead of hiding them,
            // so a ticket someone else is on does not look empty.
            members={agents}
            value={ticket.assignees}
            actorId={actor.id}
            canAssignOthers={canAssignOthers}
            disabled={pending}
            onChange={(assigneeIds) =>
              run(
                () => assignTicket({ ticketId: ticket.id, assigneeIds }),
                assigneeIds.length === 0
                  ? "Returned to the unassigned queue."
                  : "Assignment updated.",
              )
            }
          />
        ) : (
          <p className="text-sm">
            <AssigneeNames assignees={ticket.assignees} fallback="Not yet assigned" />
          </p>
        )}
      </div>

      <div className="border-t pt-3">
        <TicketSchedule ticket={ticket} canEdit={isStaff} />
      </div>

      {pending ? (
        <p className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="size-3 animate-spin" aria-hidden />
          Saving…
        </p>
      ) : null}
    </div>
  );
}
