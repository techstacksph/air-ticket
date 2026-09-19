"use server";

import { revalidatePath } from "next/cache";

import { requireUser } from "@/lib/auth/require-user";
import { createClient } from "@/lib/supabase/server";
import { fail, ok, zodFieldErrors, type ActionResult } from "@/lib/actions/result";
import { listTicketAttachments } from "@/lib/attachments/queries";
import { ATTACHMENT_BUCKET } from "@/lib/attachments/constants";
import {
  deleteAttachmentSchema,
  recordAttachmentSchema,
  ticketIdSchema,
} from "@/lib/validations/attachment";
import type { TicketAttachmentView } from "@/types/app";

/**
 * Attachment mutations.
 *
 * The file itself never passes through here. The browser compresses it and PUTs
 * it straight to Supabase Storage under the caller's own session, governed by
 * the ticket_images_* policies; these actions only deal in metadata. That keeps
 * uploads clear of the Server Action body limit (1 MB by default) and stops the
 * app paying for the same bytes twice.
 *
 * Which makes the ORDER of the two steps the thing to get right — see
 * recordTicketAttachment below.
 */

/** Turn a Postgres or Storage failure into something worth reading. */
function describeAttachmentError(message: string): string {
  if (message.includes("at most")) {
    return "This ticket already has the maximum number of images.";
  }
  if (message.includes("ticket_attachments_path_scoped")) {
    return "That file does not belong to this ticket.";
  }
  if (message.includes("ticket_attachments_file_path_key")) {
    return "That image has already been attached.";
  }
  if (
    message.includes("row-level security") ||
    message.includes("ticket_attachments")
  ) {
    return "You do not have permission to change this ticket's images.";
  }
  return "Could not save the image. Please try again.";
}

function revalidateTicketViews(ticketId: string) {
  revalidatePath(`/tickets/${ticketId}`);
  revalidatePath("/tickets");
  revalidatePath("/tickets/board");
}

/**
 * Record an image the browser has already uploaded.
 *
 * The upload happened first, so a failure here would strand an object in the
 * bucket that nothing references. Rather than leave that litter, a rejected
 * insert removes the object again — best-effort, because the row not existing
 * is what actually matters to the user and a failed cleanup must not turn one
 * error into two.
 *
 * Nothing here is a permission check. `ticket_attachments_insert` decides, and
 * it asks the same question the ticket's own UPDATE policy asks.
 */
export async function recordTicketAttachment(
  input: unknown,
): Promise<ActionResult<{ id: string }>> {
  const { profile } = await requireUser();

  const parsed = recordAttachmentSchema.safeParse(input);
  if (!parsed.success) {
    return fail("That image could not be attached.", zodFieldErrors(parsed.error));
  }

  const { ticketId, filePath, fileName, fileSize, mimeType, width, height } =
    parsed.data;

  // Belt and braces against a caller passing a path under someone else's
  // ticket. The CHECK constraint enforces it too; this just fails faster and
  // with a clearer message.
  if (!filePath.startsWith(`${ticketId}/`)) {
    return fail("That file does not belong to this ticket.");
  }

  const supabase = await createClient();

  const { data, error } = await supabase
    .from("ticket_attachments")
    .insert({
      ticket_id: ticketId,
      file_name: fileName,
      file_path: filePath,
      file_size: fileSize,
      mime_type: mimeType,
      width,
      height,
      // The INSERT policy requires this to equal auth.uid(), so an upload
      // cannot be attributed to somebody else.
      uploaded_by: profile.id,
    })
    .select("id")
    .single();

  if (error || !data) {
    await supabase.storage.from(ATTACHMENT_BUCKET).remove([filePath]);
    return fail(
      error ? describeAttachmentError(error.message) : "Could not attach the image.",
    );
  }

  revalidateTicketViews(ticketId);
  return ok({ id: data.id });
}

/**
 * Remove an attachment permanently. There is no soft delete for images.
 *
 * FILE FIRST, then the metadata row, and the order matters more than it looks.
 * Supabase refuses deletes against storage.objects from SQL —
 *
 *   ERROR 42501: Direct deletion from storage tables is not allowed.
 *                Use the Storage API instead.
 *   HINT: This prevents accidental data loss from orphaned objects.
 *
 * — so no trigger or foreign key can ever free the bytes. The row is the only
 * record of where the file lives. Delete it first and a failed Storage call
 * leaves bytes that nothing in the system can name again; delete the file
 * first and the worst case is a row pointing at nothing, which is visible,
 * harmless and fixed by pressing delete again.
 */
export async function deleteTicketAttachment(
  input: unknown,
): Promise<ActionResult> {
  await requireUser();

  const parsed = deleteAttachmentSchema.safeParse(input);
  if (!parsed.success) return fail("Invalid request.");

  const supabase = await createClient();

  // Read first: the path is needed to remove the object, and this read is
  // itself filtered by RLS, so an attachment the caller cannot see is simply
  // not found.
  const { data: attachment } = await supabase
    .from("ticket_attachments")
    .select("id, ticket_id, file_path")
    .eq("id", parsed.data.attachmentId)
    .maybeSingle();

  if (!attachment) return fail("That image no longer exists.");

  // Governed by ticket_images_delete, which asks the same question the row
  // policy does — so this fails for exactly the people the next step would.
  const { error: storageError } = await supabase.storage
    .from(ATTACHMENT_BUCKET)
    .remove([attachment.file_path]);

  if (storageError) {
    console.error(
      `[attachments] Could not remove ${attachment.file_path} from ` +
        `${ATTACHMENT_BUCKET}: ${storageError.message}`,
    );
    return fail("Could not delete the image file. Please try again.");
  }

  // A DELETE the policy refuses raises nothing and simply matches no rows, so
  // the count is what says whether it was allowed.
  const { error, count } = await supabase
    .from("ticket_attachments")
    .delete({ count: "exact" })
    .eq("id", attachment.id);

  if (error) return fail(describeAttachmentError(error.message));

  if ((count ?? 0) === 0) {
    return fail("You do not have permission to remove this image.");
  }

  revalidateTicketViews(attachment.ticket_id);
  return ok();
}

/**
 * Permanently remove every image on a ticket.
 *
 * Called when a ticket is deleted. Tickets are SOFT deleted (0020) but their
 * images are not: a soft-deleted ticket keeps its row forever, so its files
 * would sit in the bucket forever too, invisible and still billed. Worse, if
 * that ticket is ever genuinely purged, the attachment rows cascade away and
 * take the only record of the file paths with them — leaving bytes nothing can
 * ever name, let alone delete.
 *
 * Exported so the ticket delete action can call it; the files go before the
 * ticket is marked deleted, for the same ordering reason as above.
 */
export async function purgeTicketAttachments(
  ticketId: string,
): Promise<{ removed: number; failed: number }> {
  const supabase = await createClient();

  const { data: rows } = await supabase
    .from("ticket_attachments")
    .select("id, file_path")
    .eq("ticket_id", ticketId);

  if (!rows || rows.length === 0) return { removed: 0, failed: 0 };

  const { error: storageError } = await supabase.storage
    .from(ATTACHMENT_BUCKET)
    .remove(rows.map((row) => row.file_path));

  if (storageError) {
    // Keep the rows. They are the only handle on these files, so deleting them
    // now would make the orphans permanent — whereas leaving them lets a retry
    // find the files again.
    console.error(
      `[attachments] Could not purge ${rows.length} file(s) for ticket ${ticketId}: ` +
        `${storageError.message}. Metadata rows kept so the files remain findable.`,
    );
    return { removed: 0, failed: rows.length };
  }

  await supabase.from("ticket_attachments").delete().eq("ticket_id", ticketId);

  return { removed: rows.length, failed: 0 };
}

/**
 * Fetch a ticket's attachments for a Client Component.
 *
 * The board's detail dialog renders from data the board already holds, which
 * deliberately excludes attachments — so it asks for them when it opens rather
 * than every card carrying them. Signed URLs expire, which is the other reason
 * this is fetched on open rather than passed down with the board.
 */
export async function getTicketAttachments(
  input: unknown,
): Promise<ActionResult<TicketAttachmentView[]>> {
  await requireUser();

  const parsed = ticketIdSchema.safeParse(input);
  if (!parsed.success) return fail("Invalid request.");

  return ok(await listTicketAttachments(parsed.data.ticketId));
}
