"use client";

import { useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { format } from "date-fns";
import { toast } from "sonner";
import {
  ChevronDown,
  Download,
  ImageIcon,
  Loader2,
  MoreHorizontal,
  Paperclip,
  Plus,
  Trash2,
} from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  AttachmentViewer,
  downloadUrl,
} from "@/components/tickets/attachment-viewer";
import { deleteTicketAttachment } from "@/app/(app)/tickets/attachment-actions";
import { uploadTicketImage, validateFile } from "@/lib/attachments/upload";
import {
  ACCEPTED_LABEL,
  ACCEPT_ATTRIBUTE,
  MAX_ATTACHMENTS_PER_TICKET,
  MAX_IMAGE_EDGE,
  MAX_ORIGINAL_BYTES,
  formatBytes,
} from "@/lib/attachments/constants";
import { cn } from "@/lib/utils";
import type { TicketAttachmentView } from "@/types/app";

/**
 * A ticket's images, laid out the way Jira does it.
 *
 * Collapsible header carrying the count, a wrapping strip of captioned tiles,
 * a per-tile overflow menu, and a full-screen viewer you can arrow through.
 *
 * Uploading is immediate here rather than staged behind a button — the ticket
 * already exists, so there is nothing to wait for, and the staged flow only
 * exists on the create form because there is no ticket id to attach to yet.
 *
 * `canModify` mirrors the ticket_attachments policies. It decides what is
 * offered, never what is allowed; the database answers that and a refusal
 * arrives as a toast.
 */
export function TicketAttachments({
  ticketId,
  attachments,
  canModify,
  onChanged,
}: {
  ticketId: string;
  attachments: TicketAttachmentView[];
  canModify: boolean;
  /** Lets the board dialog refetch, since it has no server round trip. */
  onChanged?: () => void;
}) {
  const router = useRouter();
  const inputRef = useRef<HTMLInputElement>(null);

  const [collapsed, setCollapsed] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(
    null,
  );
  const [viewerIndex, setViewerIndex] = useState<number | null>(null);
  const [isDeleting, startDelete] = useTransition();

  const remaining = MAX_ATTACHMENTS_PER_TICKET - attachments.length;
  const uploading = progress !== null;

  function refresh() {
    router.refresh();
    onChanged?.();
  }

  /**
   * Upload one at a time rather than in parallel: five simultaneous canvas
   * encodes will stall a phone, and a sequential loop can report an honest
   * "2 of 4" instead of a bar that jumps.
   */
  async function uploadAll(files: File[]) {
    if (files.length === 0 || uploading) return;

    const accepted: File[] = [];
    for (const file of files) {
      if (accepted.length >= remaining) {
        toast.error(`A ticket can have at most ${MAX_ATTACHMENTS_PER_TICKET} images.`);
        break;
      }
      const problem = validateFile(file);
      if (problem) {
        toast.error(problem);
        continue;
      }
      accepted.push(file);
    }

    if (accepted.length === 0) return;

    setProgress({ done: 0, total: accepted.length });

    let saved = 0;
    const failures: string[] = [];

    for (const [i, file] of accepted.entries()) {
      const outcome = await uploadTicketImage(ticketId, file);
      setProgress({ done: i + 1, total: accepted.length });
      if (outcome.ok) saved += 1;
      else failures.push(outcome.error);
    }

    setProgress(null);

    if (saved > 0) {
      toast.success(`${saved} image${saved === 1 ? "" : "s"} attached.`);
      refresh();
    }
    for (const message of failures) toast.error(message);
  }

  function remove(attachment: TicketAttachmentView) {
    startDelete(async () => {
      const result = await deleteTicketAttachment({ attachmentId: attachment.id });
      if (!result.ok) {
        toast.error(result.error);
        return;
      }
      toast.success("Image removed.");
      setViewerIndex(null);
      refresh();
    });
  }

  /**
   * Paste a screenshot.
   *
   * Scoped to this section rather than the document: a window-level listener
   * would swallow images while someone is typing in the description, and steal
   * them from every other form on the page.
   */
  function onPaste(event: React.ClipboardEvent) {
    if (!canModify) return;
    const files = Array.from(event.clipboardData?.files ?? []).filter((file) =>
      file.type.startsWith("image/"),
    );
    if (files.length === 0) return;

    event.preventDefault();
    void uploadAll(
      files.map((file, i) =>
        // A pasted screenshot arrives as "image.png"; give each a distinct name
        // so several are still tellable apart in the list.
        file.name && file.name !== "image.png"
          ? file
          : new File([file], `screenshot-${Date.now()}-${i + 1}.png`, {
              type: file.type,
            }),
      ),
    );
  }

  return (
    <section
      // Focusable so a paste can land on it at all, and so keyboard users have
      // a way to reach the drop target.
      tabIndex={canModify ? 0 : -1}
      onPaste={onPaste}
      onDragOver={(event) => {
        if (!canModify || uploading || remaining <= 0) return;
        event.preventDefault();
        setDragging(true);
      }}
      onDragLeave={(event) => {
        // Fires for every child crossed on the way through, so ignore any leave
        // that is still inside the section or the overlay flickers.
        if (event.currentTarget.contains(event.relatedTarget as Node | null)) return;
        setDragging(false);
      }}
      onDrop={(event) => {
        event.preventDefault();
        setDragging(false);
        if (!canModify) return;
        void uploadAll(Array.from(event.dataTransfer.files));
      }}
      className={cn(
        "relative -mx-2 rounded-lg px-2 py-1 transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
        dragging && "ring-2 ring-ring",
      )}
      aria-label="Attachments"
    >
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={() => setCollapsed((value) => !value)}
          aria-expanded={!collapsed}
          className="flex items-center gap-1.5 rounded text-xs font-medium uppercase tracking-wide text-muted-foreground hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
        >
          <ChevronDown
            className={cn("size-3.5 transition-transform", collapsed && "-rotate-90")}
            aria-hidden
          />
          <Paperclip className="size-3.5" aria-hidden />
          Attachments
          <span className="tabular-nums">({attachments.length})</span>
        </button>

        {canModify ? (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="ml-auto h-7 text-muted-foreground"
            disabled={uploading || remaining <= 0}
            onClick={() => inputRef.current?.click()}
          >
            {uploading ? (
              <>
                <Loader2 className="animate-spin" aria-hidden />
                {progress.done} of {progress.total}
              </>
            ) : (
              <>
                <Plus aria-hidden />
                Add
              </>
            )}
          </Button>
        ) : null}

        <input
          ref={inputRef}
          type="file"
          accept={ACCEPT_ATTRIBUTE}
          multiple
          className="sr-only"
          disabled={uploading || remaining <= 0}
          onChange={(event) => {
            void uploadAll(Array.from(event.target.files ?? []));
            // Reset so picking the same file twice still fires change.
            event.target.value = "";
          }}
        />
      </div>

      {collapsed ? null : (
        <div className="mt-3">
          {attachments.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              {canModify
                ? "No images yet. Drop one here, paste a screenshot, or use Add."
                : "No images attached."}
            </p>
          ) : (
            <ul className="flex flex-wrap gap-2">
              {attachments.map((attachment, index) => (
                <li
                  key={attachment.id}
                  className="group relative w-[8.5rem] overflow-hidden rounded-md border bg-card"
                >
                  <button
                    type="button"
                    onClick={() => setViewerIndex(index)}
                    className="block w-full focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                    aria-label={`Open ${attachment.file_name}`}
                  >
                    <span className="flex h-24 w-full items-center justify-center bg-muted">
                      {attachment.url ? (
                        // A plain <img>: next/image would want the Supabase host
                        // in remotePatterns and would proxy every signed URL
                        // through the optimizer — a per-request cost for a file
                        // that is already ≤1600px and compressed.
                        // eslint-disable-next-line @next/next/no-img-element
                        <img
                          src={attachment.url}
                          alt={attachment.file_name}
                          width={attachment.width ?? undefined}
                          height={attachment.height ?? undefined}
                          loading="lazy"
                          decoding="async"
                          className="size-full object-cover"
                        />
                      ) : (
                        <ImageIcon
                          className="size-5 text-muted-foreground"
                          aria-hidden
                        />
                      )}
                    </span>

                    <span className="block border-t px-2 py-1.5 text-left">
                      <span className="block truncate text-xs font-medium">
                        {attachment.file_name}
                      </span>
                      <span className="block truncate text-[11px] text-muted-foreground">
                        {format(new Date(attachment.created_at), "d MMM")} ·{" "}
                        {formatBytes(attachment.file_size)}
                      </span>
                    </span>
                  </button>

                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <Button
                        variant="secondary"
                        size="icon"
                        className="absolute right-1 top-1 size-6 opacity-0 shadow transition-opacity group-focus-within:opacity-100 group-hover:opacity-100"
                        aria-label={`Actions for ${attachment.file_name}`}
                      >
                        <MoreHorizontal className="size-3.5" aria-hidden />
                      </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end">
                      {attachment.url ? (
                        <DropdownMenuItem asChild>
                          <a
                            href={downloadUrl(attachment.url, attachment.file_name)}
                            download
                          >
                            <Download aria-hidden />
                            Download
                          </a>
                        </DropdownMenuItem>
                      ) : null}
                      {canModify ? (
                        <DropdownMenuItem
                          variant="destructive"
                          disabled={isDeleting}
                          onSelect={() => remove(attachment)}
                        >
                          <Trash2 aria-hidden />
                          Delete
                        </DropdownMenuItem>
                      ) : null}
                    </DropdownMenuContent>
                  </DropdownMenu>
                </li>
              ))}
            </ul>
          )}

          {/*
            Says what is accepted BEFORE anyone picks the wrong thing, and
            explains the re-encoding so a file arriving as .webp with a smaller
            size than the original does not look like a bug. Every number is
            read from the constants that actually enforce it.
          */}
          {canModify ? (
            <p className="mt-2 text-xs text-muted-foreground">
              {remaining > 0 ? (
                <>
                  {ACCEPTED_LABEL} · up to {formatBytes(MAX_ORIGINAL_BYTES)} each ·{" "}
                  {remaining} of {MAX_ATTACHMENTS_PER_TICKET} remaining. Larger
                  images are resized to {MAX_IMAGE_EDGE}px and converted to WebP
                  before uploading, to save space.
                </>
              ) : (
                <>
                  Image limit reached ({MAX_ATTACHMENTS_PER_TICKET}). Remove one to
                  add another.
                </>
              )}
            </p>
          ) : null}
        </div>
      )}

      {dragging ? (
        <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center rounded-lg border-2 border-dashed border-ring bg-background/85 text-sm font-medium">
          Drop to attach
        </div>
      ) : null}

      {viewerIndex !== null ? (
        <AttachmentViewer
          items={attachments}
          index={Math.min(viewerIndex, attachments.length - 1)}
          onIndexChange={setViewerIndex}
          open
          onOpenChange={(open) => !open && setViewerIndex(null)}
          canModify={canModify}
          onDelete={remove}
          deleting={isDeleting}
        />
      ) : null}
    </section>
  );
}
