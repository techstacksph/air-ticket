/**
 * Image attachment limits and encoding settings.
 *
 * Plain constants with no imports, so both Client Components and Server Actions
 * can use them — the same reasoning that split `lib/projects/roles.ts` out of
 * the `server-only` access module.
 *
 * These are the knobs to turn. Two of them are mirrored in SQL and must be
 * changed in both places:
 *
 *   MAX_ATTACHMENTS_PER_TICKET -> guard_ticket_attachment_insert() in 0024
 *   MAX_ORIGINAL_BYTES         -> the bucket's file_size_limit in 0024
 *   ACCEPTED_MIME_TYPES        -> the bucket's allowed_mime_types in 0024
 *
 * The database is the enforcer in every case; the values here exist so the UI
 * can refuse early with a readable message instead of round-tripping a file
 * only to be rejected.
 */

/** Bucket name. Private — nothing is readable without a signed URL. */
export const ATTACHMENT_BUCKET = "ticket-images";

export const MAX_ATTACHMENTS_PER_TICKET = 5;

/** Ceiling on what the user PICKS, checked before any compression work. */
export const MAX_ORIGINAL_BYTES = 5 * 1024 * 1024;

/**
 * Ceiling on what is actually STORED, after compression.
 *
 * Separate from MAX_ORIGINAL_BYTES on purpose, and the reason is the whole
 * storage budget. Compression happens in the browser, so it is advisory — a
 * signed-in member can POST straight to the Storage API and skip it. While the
 * bucket's own limit was the 5 MB pick limit, that bypass could store 5 MB × 5
 * = 25 MB on a single ticket, which is about forty tickets to fill a 1 GB free
 * tier.
 *
 * 1.5 MB is comfortably above what a 1600px WebP at q0.78 produces, so honest
 * uploads never notice it, while the bypass is capped at roughly a tenth of
 * what it was. Mirrored by the bucket's file_size_limit in 0025 — the bucket is
 * the enforcer, this constant only produces the better error message.
 */
export const MAX_STORED_BYTES = 1_572_864;

export const ACCEPTED_MIME_TYPES = [
  "image/jpeg",
  "image/png",
  "image/webp",
] as const;

export type AcceptedMimeType = (typeof ACCEPTED_MIME_TYPES)[number];

/** For the file input's `accept`, which takes a comma-separated list. */
export const ACCEPT_ATTRIBUTE = ACCEPTED_MIME_TYPES.join(",");

/**
 * How each accepted type is written in help text.
 *
 * Typed as a total record over AcceptedMimeType on purpose: adding a format to
 * ACCEPTED_MIME_TYPES without naming it here is then a compile error, rather
 * than a hint that silently reads "IMAGE/AVIF".
 */
const MIME_LABELS: Record<AcceptedMimeType, string> = {
  "image/jpeg": "JPG",
  "image/png": "PNG",
  "image/webp": "WebP",
};

/**
 * The accepted list as people say it — "JPG, PNG or WebP".
 *
 * Built from ACCEPTED_MIME_TYPES rather than written out, so changing what is
 * allowed updates every hint in the UI instead of leaving one of them wrong.
 */
export const ACCEPTED_LABEL = (() => {
  const names = ACCEPTED_MIME_TYPES.map((type) => MIME_LABELS[type]);
  const last = names[names.length - 1];
  return names.length > 1
    ? `${names.slice(0, -1).join(", ")} or ${last}`
    : (last ?? "");
})();

/**
 * Longest edge kept after resizing. 1600px stays legible for the thing people
 * actually attach here — screenshots of a form or an error — while cutting a
 * modern phone photo down by roughly an order of magnitude.
 */
export const MAX_IMAGE_EDGE = 1600;

/** WebP quality. 0.78 is the point where screenshot text stays crisp. */
export const IMAGE_QUALITY = 0.78;

/** How long a signed view URL stays valid. Long enough to read a ticket. */
export const SIGNED_URL_TTL_SECONDS = 60 * 60;

export function isAcceptedMimeType(type: string): type is AcceptedMimeType {
  return (ACCEPTED_MIME_TYPES as readonly string[]).includes(type);
}

/** Human file size for previews and error messages. */
export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
