"use client";

import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { ArrowDown, ArrowUp, ArrowUpDown } from "lucide-react";

import { cn } from "@/lib/utils";

/**
 * A column header that sorts the list by `field`, stored in the URL's `sort`
 * param like the filters. The first click sorts newest first; each further
 * click flips the direction. The arrow says which way it currently runs.
 */
export function SortableHeader({
  field,
  label,
}: {
  field: "updated" | "created";
  label: string;
}) {
  const pathname = usePathname();
  const searchParams = useSearchParams();

  const sort = searchParams.get("sort");
  const direction =
    sort === `${field}_desc` ? "desc" : sort === `${field}_asc` ? "asc" : null;

  const params = new URLSearchParams(searchParams.toString());
  params.set("sort", `${field}_${direction === "desc" ? "asc" : "desc"}`);
  // A new order makes the current page number meaningless.
  params.delete("page");

  const Icon =
    direction === "desc" ? ArrowDown : direction === "asc" ? ArrowUp : ArrowUpDown;

  return (
    <Link
      href={`${pathname}?${params.toString()}`}
      scroll={false}
      className={cn(
        "-ml-1 inline-flex items-center gap-1 rounded px-1 py-0.5 hover:bg-muted",
        direction ? "text-foreground" : "text-muted-foreground",
      )}
      aria-label={`Sort by ${label.toLowerCase()}, ${
        direction === "desc" ? "oldest" : "newest"
      } first`}
    >
      {label}
      <Icon
        className={cn("size-3.5", direction ? "opacity-100" : "opacity-50")}
        aria-hidden
      />
    </Link>
  );
}
