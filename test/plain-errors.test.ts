import type { PrinterProfile } from "../src/server/printers.js";
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { plainError, presetSettings } from "../src/client/problems.js";
import { errorMessage } from "../src/client/util.js";
import { buildForm } from "../src/server/form.js";
import { describeViolation } from "../src/server/ipp/constraints.js";
import { validateJobOptions } from "../src/server/validation.js";
import { layoutErrors } from "../src/shared/layout.js";

const caps = JSON.parse(readFileSync(new URL("../fixtures/ippeveprinter.json", import.meta.url), "utf8")) as PrinterProfile["caps"];
const ipp: PrinterProfile = { mode: "ipp", caps, ppd: null, optionDefaults: {} };
const fields = buildForm(caps);

/** The server's own message for these options, as the form would show it: a reworded server message fails here. */
const said = (options: Record<string, unknown>, profile = ipp) => plainError(validateJobOptions(options, profile).join("; "), fields);

it("names a refused choice by the labels the form uses", () => {
  expect(said({ media: "iso_a3_297x420mm" })).toBe("This printer doesn't offer A3 (297×420 mm) for Paper size.");
  expect(said({ finishings: ["staple-somewhere"] })).toBe("This printer doesn't offer Staple somewhere for Finishing.");
  expect(said({ "sides": "upside-down", "print-color-mode": "sepia" })).toBe("This printer doesn't offer Upside down for Sides. This printer doesn't offer Sepia for Colour.");
});

it("says what a value should have been", () => {
  expect(said({ copies: 5000 })).toBe("Copies must be between 1 and 999.");
  expect(said({ "page-ranges": "three" })).toBe("Page range needs a range, such as 1-3.");
  expect(plainError(layoutErrors({ "layout-columns": 12 })[0]!, [{ name: "layout-columns", label: "Columns", widget: "number" }])).toBe("Columns must be a whole number from 1 to 10.");
});

it("explains an option that belongs to the printer's other mode", () => {
  expect(said({ "ppd:Stapling": "SS" })).toBe("Stapling needs PostScript mode, which is off for this printer.");
  expect(plainError("\"sides\" is not used in PostScript mode; the PPD options replace it")).toBe("Sides doesn't apply while this printer is in PostScript mode. Choose it again from the printer's own options.");
});

it("names both halves of a combination the printer rules out", () => {
  const violation = describeViolation({ resolverName: "heavy-duplex", conflict: { "sides": ["two-sided-long-edge"], "media-type": ["stationery-heavyweight"] }, resolution: { sides: "one-sided" } });
  expect(plainError(violation, fields)).toBe("Sides Double-sided, long edge can't be combined with Paper type Heavy paper.");
});

it("keeps every combination when the server refuses several at once", () => {
  const conflict = (media: string) => describeViolation({ resolverName: "duplex", conflict: { media: [media], sides: ["two-sided-long-edge"] }, resolution: { sides: "one-sided" } });
  const refusal = [conflict("iso_dl_110x220mm"), conflict("na_number-10_4.125x9.5in")].join("; ");
  const plain = "Paper size DL (110×220 mm) can't be combined with Sides Double-sided, long edge. Paper size Number 10 (4.125×9.5 in) can't be combined with Sides Double-sided, long edge.";
  expect(plainError(refusal, fields)).toBe(plain);
  // The same refusal as an API error, which the pages hold as a message before they show it.
  expect(plainError(errorMessage(new Error(refusal)))).toBe(plain);
});

it("copes with a value that reads like part of the sentence", () => {
  const violation = describeViolation({ resolverName: "accounts", conflict: { "job-account-id": ["sales with east"], "sides": ["one-sided"] }, resolution: {} });
  expect(plainError(violation, fields)).toBe("Account / department code sales with east can't be combined with Sides Single-sided.");
});

it("takes a typed value for what it is, whatever it looks like", () => {
  const refusal = (account: string) => describeViolation({ resolverName: "accounts", conflict: { "job-account-id": [account], "sides": ["one-sided"] }, resolution: {} });
  expect(plainError(refusal("sales/east"), fields)).toBe("Account / department code sales/east can't be combined with Sides Single-sided.");
  expect(plainError(refusal("ENOTFOUND"), fields)).toBe("Account / department code ENOTFOUND can't be combined with Sides Single-sided.");
  expect(plainError("\"media\" = ETIMEDOUT is not supported", fields)).toBe("This printer doesn't offer ETIMEDOUT for Paper size.");
});

it("shows typed values as they were typed", () => {
  const shown = (form: typeof fields, options: Record<string, unknown>) => presetSettings(form, options).map(s => [s.label, s.value]);
  expect(shown(fields, { "page-ranges": "1-3", "job-account-id": "sales.west", "sides": "one-sided" })).toEqual([["Page range", "1-3"], ["Account / department code", "sales.west"], ["Sides", "Single-sided"]]);
  expect(shown([], { "page-ranges": "1-3", "media-type": "stationery-heavyweight" })).toEqual([["Page range", "1-3"], ["Paper type", "Heavy paper"]]);
});

it("tells apart two settings the form calls by the same name", () => {
  const postscript = [{ name: "ppd:Duplex", label: "Sides", widget: "select" as const }];
  const settings = presetSettings(postscript, { "sides": "one-sided", "ppd:Duplex": "None", "layout-columns": 2, "layout-rows": 2 });
  expect(settings.map(s => s.label)).toEqual(["Sides", "Sides", "Layout"]);
  expect(new Set(settings.map(s => s.name)).size).toBe(3);
});

it("says a printer can't be reached rather than quoting the socket", () => {
  const unreachable = "Can't reach the printer. Check that it's switched on and connected to the network.";
  expect(plainError("192.0.2.20:631: connect ECONNREFUSED 192.0.2.20:631")).toBe(unreachable);
  expect(plainError("could not reach printer: 192.0.2.20:631: timeout")).toBe(unreachable);
});

it("leaves words that are already plain alone, but for a capital", () => {
  expect(plainError("the file for this job is no longer on the server")).toBe("The file for this job is no longer on the server");
  expect(plainError("printmax couldn't reach Google.")).toBe("printmax couldn't reach Google.");
});
