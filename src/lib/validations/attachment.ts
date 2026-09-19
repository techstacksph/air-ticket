import * as z from "zod";

import {
  ACCEPTED_MIME_TYPES,
  MAX_STORED_BYTES,
} from "@/lib/attachments/constants";

/**
 * Attachment validation.
 *
 * In `lib/validations` rather than beside the actions because a `"use server"`
 * file may only export async functions — exporting a Zod object from one is a
 * build error, which is how the project's other schemas ended up here too.
 *
 * These describe the METADATA, not the file. The bytes go straight from the
 * browser to Storage, where the bucket's own `allowed_mime_types` and
 * `file_size_limit` are the real gate; everything below is about making sure
 * the row recorded afterwards honestly describes what landed there.
 */

export const ticketIdSchema = z.object({
  ticketId: z.uuid(),
});

export const recordAttachmentSchema = z.object({
  ticketId: z.uuid(),

  /**
   * Path inside the bucket, always `{ticketId}/{uuid}.{ext}`.
   *
   * Pinned to that exact shape rather than accepting any string: this value
   * decides which ticket the storage policies believe a file belongs to, so a
   * path with a `..` segment or an unexpected depth must never reach the
   * database. The CHECK constraint in 0024 enforces the same rule.
   */
  filePath: z
    .string()
    .regex(
      /^[0-9a-f-]{36}\/[0-9a-f-]{36}\.(webp|jpg|jpeg|png)$/,
      { error: "Invalid attachment path." },
    ),

  /** What the user called it. Display only — never used to build the path. */
  fileName: z.string().trim().min(1).max(255),

  /** Size of what was actually stored, after compression. */
  fileSize: z
    .number()
    .int()
    .positive()
    // The STORED cap, not the pick cap: this describes the compressed file
    // that actually landed in the bucket.
    .max(MAX_STORED_BYTES, { error: "That image is too large." }),

  mimeType: z.enum(ACCEPTED_MIME_TYPES, {
    error: "Only JPG, PNG and WebP images are supported.",
  }),

  // Nullable: a browser that could not decode dimensions still uploads fine,
  // the gallery just cannot reserve the box in advance.
  width: z.number().int().positive().nullable().default(null),
  height: z.number().int().positive().nullable().default(null),
});

export const deleteAttachmentSchema = z.object({
  attachmentId: z.uuid(),
});

export type RecordAttachmentInput = z.input<typeof recordAttachmentSchema>;
