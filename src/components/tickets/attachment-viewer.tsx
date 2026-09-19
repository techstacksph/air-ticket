"use client";

import { useEffect } from "react";
import { ChevronLeft, ChevronRight, Download, Trash2, X } from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import { formatBytes } from "@/lib/attachments/constants";
import { displayName } from "@/lib/users";
import type { TicketAttachmentView } from "@/types/app";

/**
 * Full-screen media viewer, in the shape Jira uses.
 *
 * Dark full-bleed backdrop, the filename and position along the top, previous
 * and next either side, and the image contained rather than cropped. The point
 * of the pattern is that you open one screenshot and then arrow through the
 * rest without going back to the grid each time.
 *
 * Radix supplies the focus trap and Escape handling; the arrow keys are added
 * below because it has no concept of a gallery.
 */
export function AttachmentViewer({
  items,
  index,
  onIndexChange,
  open,
  onOpenChange,
  canModify,
  onDelete,
  deleting,
}: {
  items: TicketAttachmentView[];
  index: number;
  onIndexChange: (next: number) => void;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  canModify: boolean;
  onDelete: (attachment: TicketAttachmentView) => void;
  deleting: boolean;
}) {
  const current = items[index];
  const hasPrevious = index > 0;
  const hasNext = index < items.length - 1;

  // Bound to the window rather than the dialog content: Radix moves focus to
  // whichever control was last used, and a keydown handler on the content would
  // stop working the moment focus landed on the download link.
  useEffect(() => {
    if (!open) return;

    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "ArrowLeft" && index > 0) {
        event.preventDefault();
        onIndexChange(index - 1);
      }
      if (event.key === "ArrowRight" && index < items.length - 1) {
        event.preventDefault();
        onIndexChange(index + 1);
      }
    }

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, index, items.length, onIndexChange]);

  if (!current) return null;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        // Replaces the centred card entirely: full viewport, square corners, no
        // padding, and the library's own close button suppressed in favour of
        // the toolbar below.
        showCloseButton={false}
        className="inset-0 top-0 left-0 h-svh w-screen max-w-none translate-x-0 translate-y-0 gap-0 rounded-none border-0 bg-neutral-950/95 p-0 ring-0 sm:max-w-none"
      >
        {/* Present for screen readers; the visible label lives in the toolbar. */}
        <DialogTitle className="sr-only">{current.file_name}</DialogTitle>
        <DialogDescription className="sr-only">
          Image {index + 1} of {items.length}. Use the left and right arrow keys
          to move between images.
        </DialogDescription>

        <div className="flex h-full flex-col">
          <header className="flex shrink-0 items-center gap-3 border-b border-white/10 px-4 py-2.5 text-white">
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-medium">{current.file_name}</p>
              <p className="truncate text-xs text-white/60">
                {index + 1} of {items.length} · {formatBytes(current.file_size)}
                {current.width && current.height
                  ? ` · ${current.width}×${current.height}`
                  : ""}
                {current.uploader ? ` · ${displayName(current.uploader)}` : ""}
              </p>
            </div>

            {current.url ? (
              <Button
                asChild
                variant="ghost"
                size="sm"
                className="text-white hover:bg-white/10 hover:text-white"
              >
                {/* `download` alone is ignored cross-origin, so the real work is
                    done by Supabase's ?download parameter, which sets
                    Content-Disposition on the signed URL. */}
                <a href={downloadUrl(current.url, current.file_name)} download>
                  <Download aria-hidden />
                  Download
                </a>
              </Button>
            ) : null}

            {canModify ? (
              <Button
                variant="ghost"
                size="sm"
                disabled={deleting}
                onClick={() => onDelete(current)}
                className="text-white hover:bg-white/10 hover:text-white"
              >
                <Trash2 aria-hidden />
                Delete
              </Button>
            ) : null}

            <Button
              variant="ghost"
              size="icon"
              onClick={() => onOpenChange(false)}
              aria-label="Close viewer"
              className="text-white hover:bg-white/10 hover:text-white"
            >
              <X aria-hidden />
            </Button>
          </header>

          <div className="relative flex min-h-0 flex-1 items-center justify-center p-4">
            {hasPrevious ? (
              <Button
                variant="ghost"
                size="icon"
                onClick={() => onIndexChange(index - 1)}
                aria-label="Previous image"
                className="absolute left-3 z-10 size-10 rounded-full bg-black/40 text-white hover:bg-black/60 hover:text-white"
              >
                <ChevronLeft aria-hidden />
              </Button>
            ) : null}

            {current.url ? (
              // object-contain, not cover: a screenshot cropped to fill the
              // viewport is exactly the part you needed to read, missing.
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={current.url}
                alt={current.file_name}
                className="max-h-full max-w-full object-contain"
              />
            ) : (
              <p className="text-sm text-white/70">
                This image could not be loaded. Its link may have expired —
                reload the page to try again.
              </p>
            )}

            {hasNext ? (
              <Button
                variant="ghost"
                size="icon"
                onClick={() => onIndexChange(index + 1)}
                aria-label="Next image"
                className="absolute right-3 z-10 size-10 rounded-full bg-black/40 text-white hover:bg-black/60 hover:text-white"
              >
                <ChevronRight aria-hidden />
              </Button>
            ) : null}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

/** Ask Storage to send the file as a download rather than render it inline. */
export function downloadUrl(url: string, fileName: string): string {
  try {
    const parsed = new URL(url);
    parsed.searchParams.set("download", fileName);
    return parsed.toString();
  } catch {
    return url;
  }
}
