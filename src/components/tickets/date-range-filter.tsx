"use client";

import { useState } from "react";
import {
  endOfMonth,
  format,
  isSameDay,
  parseISO,
  startOfMonth,
  subDays,
  subMonths,
} from "date-fns";
import { CalendarDays, ChevronDown } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { cn } from "@/lib/utils";

export type DateField = "created" | "updated" | "due";

const FIELDS: { value: DateField; label: string; trigger: string }[] = [
  { value: "created", label: "Created", trigger: "Created" },
  { value: "updated", label: "Updated", trigger: "Updated" },
  { value: "due", label: "Due date", trigger: "Due" },
];

type Range = { from: string; to: string };

const DAY = "yyyy-MM-dd";

/** Presets, computed against the browser's own today. */
function presets(today: Date): { label: string; range: Range }[] {
  const d = (date: Date) => format(date, DAY);
  const lastMonth = subMonths(today, 1);
  return [
    { label: "Today", range: { from: d(today), to: d(today) } },
    { label: "Yesterday", range: { from: d(subDays(today, 1)), to: d(subDays(today, 1)) } },
    { label: "Last 7 days", range: { from: d(subDays(today, 6)), to: d(today) } },
    { label: "Last 30 days", range: { from: d(subDays(today, 29)), to: d(today) } },
    { label: "This month", range: { from: d(startOfMonth(today)), to: d(today) } },
    {
      label: "Last month",
      range: { from: d(startOfMonth(lastMonth)), to: d(endOfMonth(lastMonth)) },
    },
  ];
}

/** "4 Dec – 7 Dec", "4 Dec", "From 4 Dec", "Until 7 Dec". */
function describeRange(from: string | null, to: string | null): string {
  const short = (day: string) => format(parseISO(day), "d MMM");
  if (from && to) {
    return isSameDay(parseISO(from), parseISO(to))
      ? short(from)
      : `${short(from)} – ${short(to)}`;
  }
  if (from) return `From ${short(from)}`;
  if (to) return `Until ${short(to)}`;
  return "";
}

/**
 * Date-range filter for the ticket list and board.
 *
 * Writes `dateField`, `from`, `to` and `tz` to the URL through `onChange`, like
 * every other filter, so a filtered view can be bookmarked or shared. `tz` is
 * sent because created/updated are instants and only the browser knows which
 * time zone "4 Dec" means (see applyDateRange on the server).
 */
export function DateRangeFilter({
  field,
  from,
  to,
  onChange,
  disabled,
}: {
  field: DateField;
  from: string | null;
  to: string | null;
  onChange: (changes: Record<string, string | null>) => void;
  disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  // Draft state, reset from the URL each time the panel opens.
  const [draftField, setDraftField] = useState<DateField>(field);
  const [draftFrom, setDraftFrom] = useState(from ?? "");
  const [draftTo, setDraftTo] = useState(to ?? "");

  const active = Boolean(from || to);
  const today = new Date();
  const options = presets(today);
  const activePreset = options.find(
    (p) => p.range.from === from && p.range.to === to,
  );
  const fieldLabel = FIELDS.find((f) => f.value === field)?.trigger ?? "Created";

  const triggerLabel = active
    ? `${fieldLabel}: ${activePreset?.label ?? describeRange(from, to)}`
    : "Any date";

  function commit(range: Range | null, nextField: DateField = draftField) {
    onChange(
      range
        ? {
            dateField: nextField === "created" ? null : nextField,
            from: range.from || null,
            to: range.to || null,
            tz: String(new Date().getTimezoneOffset()),
          }
        : { dateField: null, from: null, to: null, tz: null },
    );
    setOpen(false);
  }

  const customInvalid = Boolean(draftFrom && draftTo && draftFrom > draftTo);

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (next) {
          setDraftField(field);
          setDraftFrom(from ?? "");
          setDraftTo(to ?? "");
        }
      }}
    >
      <PopoverTrigger asChild>
        <Button
          variant="outline"
          disabled={disabled}
          className={cn(
            "min-w-[150px] justify-between font-normal",
            active && "border-foreground/30 bg-accent/50",
          )}
          aria-label={`Date filter: ${triggerLabel}`}
        >
          <span className="flex items-center gap-2">
            <CalendarDays className="text-muted-foreground" aria-hidden />
            {triggerLabel}
          </span>
          <ChevronDown className="text-muted-foreground" aria-hidden />
        </Button>
      </PopoverTrigger>

      <PopoverContent className="w-80 space-y-4">
        <div className="space-y-2">
          <p className="text-sm font-medium">Filter by</p>
          {/* Which date the range applies to. Switching it while a range is
              already applied re-applies the same range immediately. */}
          <div
            role="radiogroup"
            aria-label="Date to filter by"
            className="grid grid-cols-3 gap-1 rounded-lg bg-muted p-1"
          >
            {FIELDS.map((option) => (
              <button
                key={option.value}
                type="button"
                role="radio"
                aria-checked={draftField === option.value}
                onClick={() => {
                  setDraftField(option.value);
                  if (active) {
                    commit({ from: from ?? "", to: to ?? "" }, option.value);
                  }
                }}
                className={cn(
                  "rounded-md px-2 py-1 text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                  draftField === option.value
                    ? "bg-background font-medium shadow-xs"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                {option.label}
              </button>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-2 gap-1">
          {options.map((preset) => {
            const selected =
              active && field === draftField && preset.label === activePreset?.label;
            return (
              <Button
                key={preset.label}
                variant={selected ? "secondary" : "ghost"}
                size="sm"
                className={cn("justify-start", selected && "font-medium")}
                onClick={() => commit(preset.range)}
              >
                {preset.label}
              </Button>
            );
          })}
        </div>

        <form
          className="space-y-2 border-t pt-3"
          onSubmit={(event) => {
            event.preventDefault();
            if (customInvalid || (!draftFrom && !draftTo)) return;
            commit({ from: draftFrom, to: draftTo });
          }}
        >
          <p className="text-sm font-medium">Custom range</p>
          <div className="grid grid-cols-2 gap-2">
            <div className="space-y-1">
              <Label htmlFor="date-from" className="text-xs font-normal text-muted-foreground">
                From
              </Label>
              <Input
                id="date-from"
                type="date"
                className="px-2"
                value={draftFrom}
                max={draftTo || undefined}
                onChange={(event) => setDraftFrom(event.target.value)}
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="date-to" className="text-xs font-normal text-muted-foreground">
                To
              </Label>
              <Input
                id="date-to"
                type="date"
                className="px-2"
                value={draftTo}
                min={draftFrom || undefined}
                onChange={(event) => setDraftTo(event.target.value)}
                aria-invalid={customInvalid}
              />
            </div>
          </div>
          {customInvalid ? (
            <p className="text-xs text-destructive">
              The start date must be on or before the end date.
            </p>
          ) : null}

          <div className="flex justify-between gap-2 pt-1">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={!active}
              onClick={() => commit(null)}
            >
              Clear dates
            </Button>
            <Button
              type="submit"
              size="sm"
              disabled={customInvalid || (!draftFrom && !draftTo)}
            >
              Apply
            </Button>
          </div>
        </form>
      </PopoverContent>
    </Popover>
  );
}
