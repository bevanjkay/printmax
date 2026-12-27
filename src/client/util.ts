import type { DocumentSize, FormField } from "../shared/types.js";
import { useCallback, useEffect, useRef, useState } from "react";
import { keywordLabel } from "../shared/attributes.js";
import { describeLayout, describeRun, isLayoutOption, layoutFrom } from "../shared/layout.js";

export type OptionValues = Record<string, unknown>;

/** Builds the initial option map from a printer's generated form. */
export function defaultsFrom(fields: FormField[]): OptionValues {
  const out: OptionValues = {};
  for (const f of fields) {
    if (f.default !== undefined)
      out[f.name] = f.default;
  }
  return out;
}

const MEDIA_BOX = /\/MediaBox\s*\[\s*(-?[\d.]+)\s+(-?[\d.]+)\s+(-?[\d.]+)\s+(-?[\d.]+)\s*\]/g;

/**
 * The largest page box a PDF states in the clear, to measure against the paper before printing.
 * Pages held in compressed object streams are invisible here, and simply go unmeasured.
 */
export function pdfPageSize(bytes: Uint8Array): DocumentSize | null {
  const text = new TextDecoder("latin1").decode(bytes);
  let largest: DocumentSize | null = null;
  for (const box of text.matchAll(MEDIA_BOX)) {
    const width = Math.abs(Number(box[3]) - Number(box[1]));
    const height = Math.abs(Number(box[4]) - Number(box[2]));
    if (width > 0 && height > 0 && (!largest || width * height > largest.width * largest.height))
      largest = { width, height };
  }
  return largest;
}

/** How many pages a PDF states in the clear; null where its pages are held in compressed object streams. */
export function pdfPageCount(bytes: Uint8Array): number | null {
  const pages = new TextDecoder("latin1").decode(bytes).match(/\/Type\s*\/Page(?![A-Za-z])/g)?.length ?? 0;
  return pages > 0 ? pages : null;
}

/** What the form can read of a chosen file before it is sent. */
export interface DocumentInfo {
  /** The largest page in points; null for an image, or a PDF that keeps its pages out of sight. */
  size: DocumentSize | null;
  pages: number | null;
  /** An image has no size of its own, so a layout always resizes it to its space. */
  image: boolean;
  /** An image's proportions, turned as its EXIF orientation says, for sketching it: not a size to print at or check against the paper. */
  shape?: DocumentSize;
}

export async function describeDocument(file: File): Promise<DocumentInfo> {
  if (file.type.startsWith("image/")) {
    const shape = await createImageBitmap(file).then((bitmap) => {
      const { width, height } = bitmap;
      bitmap.close();
      return { width, height };
    }).catch(() => undefined);
    return { size: null, pages: 1, image: true, ...(shape ? { shape } : {}) };
  }
  const bytes = new Uint8Array(await file.arrayBuffer());
  return { size: pdfPageSize(bytes), pages: pdfPageCount(bytes), image: false };
}

const DATE_FORMAT = new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
const TIME_FORMAT = new Intl.DateTimeFormat(undefined, { hour: "2-digit", minute: "2-digit" });

export function formatBytes(n: number): string {
  if (n < 1024)
    return `${n}\u00A0B`;
  if (n < 1024 * 1024)
    return `${(n / 1024).toFixed(0)}\u00A0KB`;
  return `${(n / (1024 * 1024)).toFixed(1)}\u00A0MB`;
}

export function formatDate(iso: string): string {
  return DATE_FORMAT.format(new Date(iso));
}

export function formatTime(iso: string): string {
  return TIME_FORMAT.format(new Date(iso));
}

/** Browser storage for small conveniences; a private window that refuses it just forgets. */
export function remembered(key: string): string | null {
  try {
    return localStorage.getItem(key);
  }
  catch {
    return null;
  }
}

export function remember(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  }
  catch {
    // not kept
  }
}

/** A message with its capital, unless it opens with a name that has its own spelling: printmax's, or an option's, which `plainError` has yet to look up. */
export function asSentence(message: string): string {
  return /^(?:printmax\b|[\w:.-]+=)/.test(message) ? message : message.replace(/^[a-z]/, c => c.toUpperCase());
}

export function errorMessage(e: unknown): string {
  return asSentence(e instanceof Error ? e.message : String(e));
}

export function useAsyncError(): { error: string | null; fail: (e: unknown) => void; clear: () => void } {
  const [error, setError] = useState<string | null>(null);
  const fail = useCallback((e: unknown) => setError(errorMessage(e)), []);
  const clear = useCallback(() => setError(null), []);
  return { error, fail, clear };
}

/** Runs the latest `fn` after `delayMs` of no changes to `value`. */
export function useDebounced(fn: (value: OptionValues) => void, value: OptionValues, delayMs: number): void {
  const fnRef = useRef(fn);
  useEffect(() => {
    fnRef.current = fn;
  });
  const serialised = JSON.stringify(value);
  useEffect(() => {
    const timer = setTimeout(() => fnRef.current(JSON.parse(serialised) as OptionValues), delayMs);
    return () => clearTimeout(timer);
  }, [serialised, delayMs]);
}

/**
 * Asks the browser to confirm before the tab is closed or navigated away from, for as long as
 * something must not be interrupted. The wording is the browser's own; a page can only ask.
 */
export function useWarnBeforeLeaving(active: boolean): void {
  useEffect(() => {
    if (!active)
      return;
    const confirmLeaving = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      // Still required by browsers that predate preventDefault being enough on its own.
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", confirmLeaving);
    return () => window.removeEventListener("beforeunload", confirmLeaving);
  }, [active]);
}

export type Tone = "neutral" | "info" | "success" | "warning" | "danger" | "progress";

const STATE_TONES: Record<string, Tone> = {
  "queued": "neutral",
  "converting": "progress",
  "retrying": "warning",
  "pending": "info",
  "pending-held": "warning",
  "processing": "progress",
  "processing-stopped": "warning",
  "completed": "success",
  "canceled": "neutral",
  "aborted": "danger",
  "failed": "danger",
  "unknown": "neutral",
  "idle": "success",
  "stopped": "danger",
};

/** Reasons a job carries while things are normal; anything else on a stopped job is the printer's problem. */
const BENIGN_REASONS = new Set(["none", "job-incoming", "job-queued", "job-queued-for-marker", "job-printing", "job-data-insufficient", "job-transforming", "job-completed-successfully"]);

/**
 * Maps an IPP or local job/printer state to a badge tone; the word always travels with it.
 * Some printers pass every job through processing-stopped while taking it in, so that state
 * is only amber when the printer gives a reason for the stop.
 */
export function stateTone(state: string, reasons: string[] = []): Tone {
  if (state === "processing-stopped")
    return reasons.some(r => !BENIGN_REASONS.has(r)) ? "warning" : "progress";
  return STATE_TONES[state] ?? "neutral";
}

const STATE_LABELS: Record<string, string> = {
  "queued": "Waiting to send",
  "converting": "Converting",
  "retrying": "Retrying",
  "pending": "Queued",
  "pending-held": "On hold",
  "processing": "Printing",
  "processing-stopped": "Paused",
  "completed": "Printed",
  "canceled": "Cancelled",
  "aborted": "Failed",
  "failed": "Failed",
  "unknown": "Unknown",
  "idle": "Ready",
  "stopped": "Stopped",
};

/** The badge word for a job or printer state; the IPP keyword stays available as a tooltip. */
export function stateLabel(state: string, reasons: string[] = []): string {
  if (state === "processing-stopped" && stateTone(state, reasons) === "progress")
    return "Printing";
  return STATE_LABELS[state] ?? sentence(state);
}

/** The job-state-reasons people meet, in their words; the rest are spelled out from the keyword. */
const JOB_REASON_TEXT: Record<string, string> = {
  "document-format-error": "The printer can't read this kind of file",
  "unsupported-document-format": "The printer can't read this kind of file",
  "document-unprintable-error": "The printer couldn't draw part of the document",
  "document-access-error": "The printer couldn't fetch the document",
  "compression-error": "The document arrived damaged",
  "job-canceled-by-user": "Cancelled from printmax",
  "job-canceled-by-operator": "Cancelled by an operator",
  "job-canceled-at-device": "Cancelled at the printer",
  "aborted-by-system": "The printer gave up on it",
  "job-completed-with-errors": "Finished, but the printer reported errors",
  "job-completed-with-warnings": "Finished, with warnings from the printer",
  "job-hold-until-specified": "Held until someone releases it at the printer",
  "printer-stopped": "The printer is stopped",
  "printer-stopped-partly": "Part of the printer is stopped",
};

/** Job reasons worth showing: the ones that explain a stop, a failure or a hold, in plain words. */
export function jobReasons(reasons: string[]): string[] {
  return reasons.filter(r => !BENIGN_REASONS.has(r)).map(r => JOB_REASON_TEXT[r] ?? printerReasonText(r) ?? sentence(r));
}

function sentence(keyword: string): string {
  return keyword.replace(/-/g, " ").replace(/^\w/, c => c.toUpperCase());
}

/** "3 presets, 1 library document and 212 jobs" from the counts that aren't zero. */
export function countList(parts: Array<[number, string]>): string {
  const words = parts.filter(([n]) => n > 0).map(([n, noun]) => `${n} ${n === 1 ? noun : `${noun}s`}`);
  return words.length > 1 ? `${words.slice(0, -1).join(", ")} and ${words.at(-1)}` : words[0] ?? "";
}

/** Choice labels that say "nothing special" and add nothing to a summary. */
const SILENT_LABELS = new Set(["none", "off", "false", "no", "auto", "automatic", "auto (default)", "printer's default", "printer default", "normal"]);
const ON_LABELS = new Set(["on", "true", "yes"]);

/**
 * Plain-English summary of the options that matter, e.g. "2 copies · Double-sided · A4 · Saddle Stitch".
 * Values that mean "off" or "default" are left out, and a switched-on boolean reads as its option's
 * name ("Folding") rather than "On". With `changesOnly`, values equal to the printer's default are
 * also left out, which is what a preset card should show. A layout reads as one phrase rather than
 * option by option, straight after the copies it multiplies, and is given whenever `names` includes
 * any of its options. Where every sheet repeats one page, the copies are said as what they come to.
 */
export function summariseOptions(fields: FormField[], value: OptionValues, names: string[], opts: { changesOnly?: boolean; pages?: number | null } = {}): string {
  const parts: string[] = [];
  const layout = names.some(isLayoutOption) ? layoutFrom(value) : null;
  let layoutSaid = false;
  for (const name of names) {
    if (isLayoutOption(name))
      continue;
    const field = fields.find(f => f.name === name);
    const v = opts.changesOnly ? value[name] : value[name] ?? field?.default;
    if (!field || v === undefined || v === "")
      continue;
    if (opts.changesOnly && field.default !== undefined && String(v) === String(field.default))
      continue;
    if (name === "copies") {
      const n = Number(v);
      if (layout?.repeat && !opts.changesOnly) {
        parts.push(describeRun(n, layout, opts.pages ?? null));
        layoutSaid = true;
      }
      else if (!opts.changesOnly || n > 1) {
        parts.push(`${n} ${n === 1 ? "copy" : "copies"}`);
      }
      if (layout && !layoutSaid) {
        parts.push(describeLayout(layout));
        layoutSaid = true;
      }
      continue;
    }
    const values = Array.isArray(v) ? v : [v];
    for (const x of values) {
      const label = field.choices?.find(c => String(c.value) === String(x))?.label ?? keywordLabel(String(x));
      const key = label.trim().toLowerCase();
      if (SILENT_LABELS.has(key))
        continue;
      parts.push(ON_LABELS.has(key) ? field.label : contextualise(name, label));
    }
  }
  if (layout && !layoutSaid)
    parts.unshift(describeLayout(layout));
  return parts.join(" · ");
}

/** A bare "A3" or "Lower Left" needs its option to make sense in a one-line summary. */
function contextualise(name: string, label: string): string {
  if (name.endsWith("BookletPaperSize"))
    return `Booklet on ${label}`;
  if (name.endsWith("Stapling") && !/stitch|staple/i.test(label))
    return `${label} staple`;
  return label;
}

/** The printer-state-reasons whose keywords are the trade's words rather than an office's. */
const PRINTER_REASON_TEXT: Record<string, string> = {
  "media-empty": "Out of paper",
  "media-needed": "Needs paper",
  "media-low": "Paper is low",
  "media-jam": "Paper jam",
  "toner-empty": "Out of toner",
  "toner-low": "Toner is low",
  "marker-supply-empty": "Out of ink or toner",
  "marker-supply-low": "Ink or toner is low",
  "marker-waste-almost-full": "Waste toner almost full",
  "marker-waste-full": "Waste toner full",
  "input-tray-missing": "A paper tray is missing",
  "output-area-almost-full": "Output tray almost full",
  "output-area-full": "Output tray full",
  "output-tray-missing": "The output tray is missing",
  "cover-open": "A cover is open",
  "door-open": "A door is open",
  "interlock-open": "A cover or door is open",
  "paused": "Paused at the printer",
  "shutdown": "Out of service",
  "timed-out": "Not responding",
};

function printerReasonText(reason: string): string | undefined {
  return PRINTER_REASON_TEXT[reason.replace(/-(?:error|warning|report)$/, "")];
}

/**
 * IPP printer-state-reasons as a person would say them: "marker-waste-almost-full-warning" becomes
 * "Waste toner almost full", with its severity kept separately for colouring.
 */
export function describeReason(reason: string): { text: string; severity: "error" | "warning" | "report" } {
  const m = /^(.*?)(?:-(error|warning|report))?$/.exec(reason);
  const keyword = m?.[1] ?? reason;
  return { text: printerReasonText(keyword) ?? sentence(keyword), severity: (m?.[2] as "error" | "warning" | "report" | undefined) ?? "error" };
}
