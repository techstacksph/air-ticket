"use client";

import { useEffect, useId, useRef, useState } from "react";
import { ImagePlus, Loader2, X } from "lucide-react";

import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { validateFile } from "@/lib/attachments/upload";
import {
  ACCEPTED_LABEL,
  ACCEPT_ATTRIBUTE,
  MAX_ATTACHMENTS_PER_TICKET,
  MAX_ORIGINAL_BYTES,
  formatBytes,
} from "@/lib/attachments/constants";

/**
 * Choosing images: a drop zone, a file button, and Ctrl+V.
 *
 * Holds FILES, not uploads. Nothing leaves the browser from here — the caller
 * decides when to upload, which is what lets the same component serve both the
 * create form (where the ticket does not exist yet, so there is nothing to
 * attach to) and an existing ticket (where upload is immediate).
 *
 * Previews are object URLs rather than data URLs: a data URL means base64-ing
 * the whole file into a string and holding it in memory, which is wasteful for
 * five photos when a handle to the blob will do.
 */

export type PendingImage = {
  /** Stable key for React and for removal; the File itself is not unique. */
  id: string;
  file: File;
  previewUrl: string;
};

export function AttachmentPicker({
  pending,
  onChange,
  /** Already attached to the ticket, so the cap counts them too. */
  existingCount = 0,
  disabled = false,
  busy = false,
  onError,
}: {
  pending: PendingImage[];
  onChange: (next: PendingImage[]) => void;
  existingCount?: number;
  disabled?: boolean;
  /** Renders the progress state while the caller uploads. */
  busy?: boolean;
  onError: (message: string) => void;
}) {
  const inputId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const zoneRef = useRef<HTMLDivElement>(null);
  const [dragging, setDragging] = useState(false);

  const remaining = MAX_ATTACHMENTS_PER_TICKET - existingCount - pending.length;
  const full = remaining <= 0;

  /**
   * Object URLs are a manual allocation: without revoking them the blobs stay
   * alive for the lifetime of the page.
   *
   * The cleanup has to read a ref rather than `pending` directly. An unmount
   * cleanup with an empty dependency list closes over the value from the FIRST
   * render — an empty array — so it would revoke nothing and leak every preview.
   * Widening the deps instead would revoke URLs of images still on screen.
   */
  const pendingRef = useRef(pending);

  useEffect(() => {
    pendingRef.current = pending;
  }, [pending]);

  useEffect(() => {
    return () => {
      for (const image of pendingRef.current) URL.revokeObjectURL(image.previewUrl);
    };
  }, []);

  function add(files: File[]) {
    if (disabled || busy) return;

    const accepted: PendingImage[] = [];
    let room = remaining;

    for (const file of files) {
      if (room <= 0) {
        onError(
          `A ticket can have at most ${MAX_ATTACHMENTS_PER_TICKET} images.`,
        );
        break;
      }

      const problem = validateFile(file);
      if (problem) {
        onError(problem);
        continue;
      }

      accepted.push({
        id: crypto.randomUUID(),
        file,
        previewUrl: URL.createObjectURL(file),
      });
      room -= 1;
    }

    if (accepted.length > 0) onChange([...pending, ...accepted]);
  }

  function remove(id: string) {
    const target = pending.find((image) => image.id === id);
    if (target) URL.revokeObjectURL(target.previewUrl);
    onChange(pending.filter((image) => image.id !== id));
  }

  /**
   * Paste a screenshot.
   *
   * Scoped to this component rather than the window: a document-level paste
   * listener would swallow screenshots while someone is typing in the title or
   * description, and steal them from every other form on the page.
   */
  useEffect(() => {
    const zone = zoneRef.current;
    if (!zone) return;

    function handlePaste(event: ClipboardEvent) {
      const files = Array.from(event.clipboardData?.files ?? []).filter((file) =>
        file.type.startsWith("image/"),
      );
      if (files.length === 0) return;

      event.preventDefault();
      add(
        files.map((file, index) =>
          // A pasted screenshot arrives as "image.png"; give each a distinct,
          // sortable name so five of them are still tellable apart.
          file.name && file.name !== "image.png"
            ? file
            : new File([file], `screenshot-${Date.now()}-${index + 1}.png`, {
                type: file.type,
              }),
        ),
      );
    }

    zone.addEventListener("paste", handlePaste);
    return () => zone.removeEventListener("paste", handlePaste);
    // No dependency array on purpose. `handlePaste` calls `add`, which reads
    // `pending` and `remaining` to enforce the cap; pinning the listener once
    // would freeze it against the first render's empty list and let someone
    // paste past the limit. Re-binding a listener per render is cheap.
  });

  return (
    <div className="space-y-3">
      <div
        ref={zoneRef}
        // tabIndex makes the zone focusable, which is what lets a paste event
        // land on it at all — and gives keyboard users a way to reach it.
        tabIndex={disabled || full ? -1 : 0}
        role="group"
        aria-label="Add images"
        aria-disabled={disabled || full}
        onDragOver={(event) => {
          if (disabled || busy || full) return;
          event.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(event) => {
          event.preventDefault();
          setDragging(false);
          add(Array.from(event.dataTransfer.files));
        }}
        className={cn(
          "rounded-lg border border-dashed px-4 py-6 text-center transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
          dragging && "border-ring bg-accent/40",
          (disabled || full) && "opacity-60",
        )}
      >
        <ImagePlus className="mx-auto size-5 text-muted-foreground" aria-hidden />

        <p className="mt-2 text-sm">
          {full ? (
            <span className="text-muted-foreground">
              Image limit reached ({MAX_ATTACHMENTS_PER_TICKET}).
            </span>
          ) : (
            <>
              Drop images here, paste a screenshot, or{" "}
              <Button
                type="button"
                variant="link"
                className="h-auto p-0 align-baseline"
                disabled={disabled || busy}
                onClick={() => inputRef.current?.click()}
              >
                browse
              </Button>
              .
            </>
          )}
        </p>

        <p className="mt-1 text-xs text-muted-foreground">
          {ACCEPTED_LABEL} · up to {formatBytes(MAX_ORIGINAL_BYTES)} each ·{" "}
          {Math.max(0, remaining)} of {MAX_ATTACHMENTS_PER_TICKET} left
        </p>

        <input
          ref={inputRef}
          id={inputId}
          type="file"
          accept={ACCEPT_ATTRIBUTE}
          multiple
          className="sr-only"
          disabled={disabled || busy || full}
          onChange={(event) => {
            add(Array.from(event.target.files ?? []));
            // Reset so picking the same file twice in a row still fires change.
            event.target.value = "";
          }}
        />
      </div>

      {pending.length > 0 ? (
        <ul className="grid grid-cols-3 gap-2 sm:grid-cols-4">
          {pending.map((image) => (
            <li key={image.id} className="group relative">
              <span className="block aspect-square overflow-hidden rounded-md border bg-muted">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={image.previewUrl}
                  alt={image.file.name}
                  className="size-full object-cover"
                />
              </span>

              {busy ? (
                <span className="absolute inset-0 flex items-center justify-center rounded-md bg-background/70">
                  <Loader2 className="size-4 animate-spin" aria-hidden />
                </span>
              ) : (
                <Button
                  type="button"
                  variant="secondary"
                  size="icon"
                  className="absolute -right-1.5 -top-1.5 size-6 rounded-full opacity-0 shadow transition-opacity group-focus-within:opacity-100 group-hover:opacity-100"
                  onClick={() => remove(image.id)}
                  aria-label={`Remove ${image.file.name}`}
                >
                  <X className="size-3" aria-hidden />
                </Button>
              )}

              <span className="mt-1 block truncate text-[11px] text-muted-foreground">
                {formatBytes(image.file.size)}
              </span>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
