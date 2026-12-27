import type { FormField } from "../shared/types.js";
import { ATTRIBUTE_UI, keywordLabel, PPD_PREFIX } from "../shared/attributes.js";
import { describeLayout, isLayoutOption, layoutFrom } from "../shared/layout.js";
import { asSentence } from "./util.js";

/** Fields people type into, whose values are their own words rather than the printer's keywords. */
const TYPED = new Set(["text", "number", "password"]);

/** An option by the name its form gives it, or the nearest thing to one when this printer's form has no such field. */
export function optionLabel(fields: FormField[], name: string): string {
  return fields.find(f => f.name === name)?.label
    ?? ATTRIBUTE_UI[name]?.label
    ?? keywordLabel(name.startsWith(PPD_PREFIX) ? name.slice(PPD_PREFIX.length) : name);
}

function isTyped(fields: FormField[], name: string): boolean {
  return TYPED.has(fields.find(f => f.name === name)?.widget ?? ATTRIBUTE_UI[name]?.widget ?? "");
}

export function optionValueLabel(fields: FormField[], name: string, value: unknown): string {
  const field = fields.find(f => f.name === name);
  const typed = isTyped(fields, name);
  return (Array.isArray(value) ? value : [value])
    .map(v => field?.choices?.find(c => String(c.value) === String(v))?.label ?? (typed ? String(v) : keywordLabel(String(v))))
    .join(", ");
}

/** What a preset sets, in the form's words; a layout is one setting, however many options it takes to say. Labels can repeat, names cannot. */
export function presetSettings(fields: FormField[], options: Record<string, unknown>): Array<{ name: string; label: string; value: string }> {
  const names = Object.keys(options);
  const settings = names.filter(n => !isLayoutOption(n)).map(name => ({ name, label: optionLabel(fields, name), value: optionValueLabel(fields, name, options[name]) }));
  if (names.some(isLayoutOption)) {
    const layout = layoutFrom(options);
    settings.push({ name: "layout", label: "Layout", value: layout ? describeLayout(layout) : "One page per sheet" });
  }
  return settings;
}

const UNREACHABLE = /\b(?:ECONNREFUSED|ECONNRESET|EHOSTUNREACH|EHOSTDOWN|ENETUNREACH|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|EPIPE)\b|: timeout$|socket hang up/;

/** A refusal quotes the option's value, which can hold any words at all, the socket's included. */
const ABOUT_OPTIONS = /(?:^|; )(?:"|[\w:.-]+=)/;

function plainOption(name: string, complaint: string, fields: FormField[]): string {
  const label = optionLabel(fields, name);
  const refused = /^= (.+?) is not (?:supported|a choice)\b/.exec(complaint) ?? /^has no enum value named "(.+)"$/.exec(complaint);
  if (refused)
    return `This printer doesn't offer ${optionValueLabel(fields, name, refused[1])} for ${label}.`;
  if (/^is not (?:supported by this printer|a job attribute this printer accepts|an option in this printer's PPD)/.test(complaint))
    return `This printer doesn't offer ${label}.`;
  if (complaint.startsWith("is not used in PostScript mode"))
    return `${label} doesn't apply while this printer is in PostScript mode. Choose it again from the printer's own options.`;
  if (complaint.startsWith("needs PostScript mode"))
    return `${label} needs PostScript mode, which is off for this printer.`;
  if (complaint.startsWith("expects a range"))
    return `${label} needs a range, such as 1-3.`;
  return `${label} ${complaint}.`;
}

function plainProblem(problem: string, fields: FormField[]): string {
  const option = /^"([\w:.-]+)" (.+)$/.exec(problem);
  if (option)
    return plainOption(option[1]!, option[2]!, fields);
  const combination = /^(\S[^\s=]*=.+) is not a valid combination on this printer/.exec(problem);
  if (combination) {
    const [first, ...others] = combination[1]!.split(/ with (?=[\w:.-]+=)/).map((part) => {
      const [name, values] = part.split(/=(.*)/) as [string, string];
      return `${optionLabel(fields, name)} ${optionValueLabel(fields, name, isTyped(fields, name) ? values : values.split("/"))}`;
    });
    return `${first} can't be combined with ${others.join(" and ")}.`;
  }
  return asSentence(problem);
}

/**
 * A server message in the words of the form. The server names options as the API and MCP callers
 * send them, which is right for them and noise to someone printing; anything not recognised is
 * passed on as it came. `test/plain-errors.test.ts` holds this to the server's actual wording.
 */
export function plainError(message: string, fields: FormField[] = []): string {
  if (UNREACHABLE.test(message) && !ABOUT_OPTIONS.test(message))
    return "Can't reach the printer. Check that it's switched on and connected to the network.";
  if (/^server-error-(?:busy|temporary-error|not-accepting-jobs|printer-is-deactivated)\b/.test(message))
    return "The printer isn't taking jobs at the moment.";
  if (message === "printer requires HTTP authentication (401)")
    return "The printer asked for a sign-in printmax doesn't have. Ask an administrator.";
  if (message === "printer no longer reports this job")
    return "The printer no longer lists this job, so how it ended isn't known.";
  return message.split(/; (?="|[\w:.-]+=)/).map(problem => plainProblem(problem, fields)).join(" ");
}
