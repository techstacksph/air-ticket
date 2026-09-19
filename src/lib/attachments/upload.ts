import { createClient } from "@/lib/supabase/client";
import { compressImage, storedFileName } from "@/lib/attachments/compress";
import { recordTicketAttachment } from "@/app/(app)/tickets/attachment-actions";
import {
  ATTACHMENT_BUCKET,
  MAX_ORIGINAL_BYTES,
  MAX_STORED_BYTES,
  formatBytes,
  isAcceptedMimeType,
} from "@/lib/attachments/constants";

/**
 * The browser half of the upload.
 *
 * Compress, PUT straight to Supabase Storage under the user's own session, then
 * ask the server to record the row. Storage's ticket_images_insert policy is
 * what authorises the PUT — it parses the ticket id out of the path and asks
 * the same question the ticket's UPDATE policy asks — so a browser that skipped
 * this function entirely still could not write anywhere it should not.
 *
 * Browser-only: it reaches for `crypto.randomUUID` and the canvas APIs in
 * `compress`, so import it from Client Components only.
 */

export type UploadOutcome =
  | { ok: true; id: string; storedSize: number; originalSize: number }
  | { ok: false; error: string };

/** Cheap checks before any decoding work, so a bad pick fails instantly. */
export function validateFile(file: File): string | null {
  if (!isAcceptedMimeType(file.type)) {
    return `${file.name} is not a JPG, PNG or WebP image.`;
  }
  if (file.size > MAX_ORIGINAL_BYTES) {
    return `${file.name} is ${formatBytes(file.size)} — the limit is ${formatBytes(MAX_ORIGINAL_BYTES)}.`;
  }
  if (file.size === 0) return `${file.name} is empty.`;
  return null;
}

export async function uploadTicketImage(
  ticketId: string,
  file: File,
): Promise<UploadOutcome> {
  const invalid = validateFile(file);
  if (invalid) return { ok: false, error: invalid };

  let compressed;
  try {
    compressed = await compressImage(file);
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : "That image could not be read.",
    };
  }

  // Normally unreachable: compression takes a 5 MB photo well under this. It
  // fires when the browser could not re-encode at all (no 2d context, an
  // unsupported colour profile) and the original was kept as-is. Saying so
  // beats letting Storage answer with a bare 413.
  if (compressed.blob.size > MAX_STORED_BYTES) {
    return {
      ok: false,
      error:
        `${file.name} could not be compressed below ${formatBytes(MAX_STORED_BYTES)} ` +
        "— try saving it as a JPG or taking a smaller screenshot.",
    };
  }

  const extension =
    compressed.mimeType === "image/webp"
      ? "webp"
      : compressed.mimeType === "image/png"
        ? "png"
        : "jpg";

  // The name is generated, never derived from what the user called the file.
  // A filename is user input, and the path is what the storage policies trust.
  // The ticket id has to be the first segment for those policies to work.
  const path = `${ticketId}/${crypto.randomUUID()}.${extension}`;

  const supabase = createClient();
  const { error: uploadError } = await supabase.storage
    .from(ATTACHMENT_BUCKET)
    .upload(path, compressed.blob, {
      contentType: compressed.mimeType,
      // No overwriting: the path is freshly random, so an upsert could only
      // ever mean something has gone wrong.
      upsert: false,
    });

  if (uploadError) {
    return {
      ok: false,
      error:
        // Storage reports a policy refusal as a generic authorization failure.
        /row-level security|Unauthorized|403/i.test(uploadError.message)
          ? "You do not have permission to add images to this ticket."
          : `Could not upload ${file.name}. ${uploadError.message}`,
    };
  }

  // If this fails it removes the object it just orphaned, so there is nothing
  // to clean up here.
  const result = await recordTicketAttachment({
    ticketId,
    filePath: path,
    fileName: storedFileName(file.name, compressed.mimeType),
    fileSize: compressed.blob.size,
    mimeType: compressed.mimeType,
    width: compressed.width,
    height: compressed.height,
  });

  if (!result.ok) return { ok: false, error: result.error };

  return {
    ok: true,
    id: result.data.id,
    storedSize: compressed.blob.size,
    originalSize: compressed.originalSize,
  };
}
