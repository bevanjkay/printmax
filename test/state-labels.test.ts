import { expect, it } from "vitest";
import { describeReason, jobReasons, stateLabel } from "../src/client/util.js";

it("names job and printer states as a person would say them", () => {
  expect(stateLabel("idle")).toBe("Ready");
  expect(stateLabel("pending-held")).toBe("On hold");
  expect(stateLabel("aborted")).toBe("Failed");
  expect(stateLabel("canceled")).toBe("Cancelled");
  // A stop the printer gives no reason for is just how some printers take a job in.
  expect(stateLabel("processing-stopped", ["job-printing"])).toBe("Printing");
  expect(stateLabel("processing-stopped", ["media-jam-error"])).toBe("Paused");
  expect(stateLabel("some-new-state")).toBe("Some new state");
});

it("keeps only the job reasons that say something went wrong", () => {
  expect(jobReasons(["job-printing", "none"])).toEqual([]);
  expect(jobReasons(["job-completed-successfully"])).toEqual([]);
  expect(jobReasons(["job-queued", "document-format-error"])).toEqual(["The printer can't read this kind of file"]);
  expect(jobReasons(["job-canceled-at-device"])).toEqual(["Cancelled at the printer"]);
  expect(jobReasons(["some-new-reason"])).toEqual(["Some new reason"]);
  expect(jobReasons(["document-password-error"])).toEqual(["Document password error"]);
  // Printers give their own reasons for a stopped job too, with a severity on the end.
  expect(jobReasons(["media-empty-error"])).toEqual(["Out of paper"]);
});

it("says what a printer needs without the trade's words for it", () => {
  expect(describeReason("marker-waste-almost-full-warning")).toEqual({ text: "Waste toner almost full", severity: "warning" });
  expect(describeReason("some-new-fault-report")).toEqual({ text: "Some new fault", severity: "report" });
});
