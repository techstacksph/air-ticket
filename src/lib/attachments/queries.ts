import "server-only";

import { createClient } from "@/lib/supabase/server";
import {
  ATTACHMENT_BUCKET,
  SIGNED_URL_TTL_SECONDS,
} from "@/lib/attachments/constants";
import type { TicketAttachmentView } from "@/types/app";

/**
 * Reading a ticket's images.
 *
 * Deliberately NOT part of `TICKET_SELECT`. Lists and the Kanban board render
 * dozens of tickets at a time and never show an image, so joining attachments
 * into that query would fetch rows nobody looks at and — worse — would tempt a
 * future card into rendering a full-size photo. Attachments are fetched only by
 * the two places that display them: the ticket page and the detail dialog.
 *
 * The bucket is private, so there is no durable URL to store. Each read mints
 * short-lived signed URLs instead, which means access is re-checked by Storage
 * every time rather than inherited from a link saved months ago.
 */
export async function listTicketAttachments(
  ticketId: string,
): Promise<TicketAttachmentView[]> {
  const supabase = await createClient();

  // RLS (ticket_attachments_select -> can_view_ticket) decides what comes back;
  // a ticket the caller cannot see yields an empty list, not an error.
  const { data, error } = await supabase
    .from("ticket_attachments")
    .select(
      [
        "*",
        "uploader:profiles!ticket_attachments_uploaded_by_fkey(id,full_name,email)",
      ].join(","),
    )
    .eq("ticket_id", ticketId)
    .order("created_at", { ascending: true });

  if (error) {
    console.error(
      `[attachments] Could not load attachments for ticket ${ticketId}: ` +
        `${error.code ?? "?"} ${error.message}`,
    );
    return [];
  }

  const rows = (data ?? []) as unknown as TicketAttachmentView[];
  if (rows.length === 0) return [];

  // One batched call rather than one per file. Signing is server-side only —
  // it needs the caller's session, and the browser never sees a raw path.
  const { data: signed, error: signError } = await supabase.storage
    .from(ATTACHMENT_BUCKET)
    .createSignedUrls(
      rows.map((row) => row.file_path),
      SIGNED_URL_TTL_SECONDS,
    );

  if (signError) {
    console.error(
      `[attachments] Could not sign URLs for ticket ${ticketId}: ${signError.message}`,
    );
    return rows.map((row) => ({ ...row, url: null }));
  }

  // createSignedUrls answers in request order and reports per-file failures
  // rather than failing the batch, so match by index and let one bad file be
  // one broken thumbnail instead of an empty gallery.
  const urls = new Map<string, string | null>();
  (signed ?? []).forEach((entry, index) => {
    const path = rows[index]?.file_path;
    if (path) urls.set(path, entry.signedUrl ?? null);
  });

  return rows.map((row) => ({ ...row, url: urls.get(row.file_path) ?? null }));
}
