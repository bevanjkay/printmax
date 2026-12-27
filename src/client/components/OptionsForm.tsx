import type { FormChoice, FormField } from "../../shared/types.js";
import { useId, useState } from "react";
import { keywordLabel } from "../../shared/attributes.js";
import { IconChevron, IconPlus } from "./Icons.js";
import { Field, NumberInput } from "./ui.js";

export type OptionValues = Record<string, unknown>;

interface Props {
  fields: FormField[];
  value: OptionValues;
  onChange: (next: OptionValues) => void;
  disabled?: boolean;
  /** Render short two- or three-way choices as toggles and copies as a stepper; for the quick-options row. */
  friendly?: boolean;
}

/** Whether every label fits its button on one line in the narrowest column the form allows; past that, a list reads better. */
function fitsSegments(choices: FormChoice[]): boolean {
  const longest = Math.max(...choices.map(c => c.label.length));
  return (choices.length === 2 && longest <= 13) || (choices.length === 3 && longest <= 8);
}

function Segmented({ choices, value, labelledBy, disabled, onChange }: { choices: FormChoice[]; value: string; labelledBy: string; disabled?: boolean; onChange: (v: string) => void }) {
  return (
    <div className="segmented full" role="group" aria-labelledby={labelledBy}>
      {choices.map(c => (
        <button key={String(c.value)} type="button" className={String(c.value) === value ? "active" : ""} disabled={disabled} aria-pressed={String(c.value) === value} onClick={() => onChange(String(c.value))}>
          {c.label}
        </button>
      ))}
    </div>
  );
}

function Stepper({ value, min, max, labelledBy, disabled, onChange }: { value: number; min: number; max: number; labelledBy: string; disabled?: boolean; onChange: (v: number) => void }) {
  const clamp = (n: number) => Math.min(max, Math.max(min, Number.isFinite(n) ? n : min));
  return (
    <div className="stepper" role="group" aria-labelledby={labelledBy}>
      <button type="button" disabled={disabled || value <= min} aria-label="Fewer copies" onClick={() => onChange(clamp(value - 1))}>−</button>
      <NumberInput min={min} max={max} disabled={disabled} value={value} onChange={onChange} aria-label="Copies" />
      <button type="button" disabled={disabled || value >= max} aria-label="More copies" onClick={() => onChange(clamp(value + 1))}><IconPlus /></button>
    </div>
  );
}

/** Fields in their driver-reported sections, in first-seen order; ungrouped ones lead the form. */
function sections(fields: FormField[]): Map<string, FormField[]> {
  const out = new Map<string, FormField[]>();
  for (const f of fields) {
    if (!f.group)
      continue;
    const section = out.get(f.group);
    if (section)
      section.push(f);
    else
      out.set(f.group, [f]);
  }
  return out;
}

/** The choices, and any value already chosen that the printer no longer lists, so it can be seen and taken off. */
function offered(field: FormField, selected: string[]): FormChoice[] {
  const choices = field.choices ?? [];
  const dropped = selected.filter(v => !choices.some(c => String(c.value) === v));
  return [...choices, ...dropped.map(v => ({ value: v, label: `${keywordLabel(v)} (not available)` }))];
}

/** What an option left alone comes to. */
function unset(field: FormField): string {
  const choice = field.choices?.find(c => String(c.value) === String(field.default));
  const value = choice?.label ?? (field.widget === "number" ? field.default : undefined);
  return value === undefined ? "Printer default" : `Default: ${value}`;
}

/** The generated option editor: one control per printer-reported job attribute. */
export function OptionsForm({ fields, value, onChange, disabled, friendly }: Props) {
  // Sections start collapsed; the header's "N set" count says what is inside. Once the reader
  // opens or closes one, that choice sticks for the life of the form.
  const [toggled, setToggled] = useState<Record<string, boolean>>({});
  // Groups of buttons or checkboxes take their name from the visible label, which a <label> can't give them.
  const formId = useId();
  const labelId = (f: FormField) => `${formId}-${f.name}`;

  const set = (name: string, v: unknown) => {
    const next = { ...value };
    if (v === "" || v === undefined || (Array.isArray(v) && v.length === 0))
      delete next[name];
    else
      next[name] = v;
    onChange(next);
  };

  const control = (f: FormField) => {
    const current = value[f.name];
    if (friendly && f.widget === "select" && (f.choices?.length ?? 0) < 2)
      return null; // nothing to decide
    switch (f.widget) {
      case "select":
        if (friendly && f.choices && fitsSegments(f.choices)) {
          return (
            <div key={f.name} className="field">
              <span className="field-label" id={labelId(f)}>{f.label}</span>
              <Segmented choices={f.choices} value={String(current ?? f.default ?? "")} labelledBy={labelId(f)} disabled={disabled} onChange={v => set(f.name, v)} />
              {f.help && <span className="field-hint">{f.help}</span>}
            </div>
          );
        }
        return (
          <Field key={f.name} label={f.label} hint={f.help}>
            <select className="control" disabled={disabled} value={String(current ?? "")} onChange={e => set(f.name, e.target.value)}>
              {current === undefined && <option value="">{unset(f)}</option>}
              {offered(f, current === undefined ? [] : [String(current)]).map(c => <option key={String(c.value)} value={String(c.value)}>{c.label}</option>)}
            </select>
          </Field>
        );
      case "multiselect": {
        const selected = Array.isArray(current) ? current.map(String) : current === undefined ? [] : [String(current)];
        return (
          <div key={f.name} className="field wide">
            <span className="field-label" id={labelId(f)}>{f.label}</span>
            <div className="check-group" role="group" aria-labelledby={labelId(f)}>
              {offered(f, selected).map(c => (
                <label key={String(c.value)} className="check">
                  <input
                    type="checkbox"
                    disabled={disabled}
                    checked={selected.includes(String(c.value))}
                    onChange={(e) => {
                      const v = String(c.value);
                      set(f.name, e.target.checked ? [...selected.filter(s => s !== v), v] : selected.filter(s => s !== v));
                    }}
                  />
                  {c.label}
                </label>
              ))}
            </div>
            {f.help && <span className="field-hint">{f.help}</span>}
          </div>
        );
      }
      case "number":
        if (friendly && f.name === "copies") {
          return (
            <div key={f.name} className="field">
              <span className="field-label" id={labelId(f)}>{f.label}</span>
              <Stepper value={Number(current ?? f.default ?? 1)} min={f.min ?? 1} max={f.max ?? 999} labelledBy={labelId(f)} disabled={disabled} onChange={v => set(f.name, v)} />
            </div>
          );
        }
        return (
          <Field key={f.name} label={f.label} hint={f.help}>
            <input
              className="control"
              type="number"
              inputMode="numeric"
              disabled={disabled}
              min={f.min}
              max={f.max}
              placeholder={unset(f)}
              value={current === undefined ? "" : Number(current)}
              onChange={e => set(f.name, e.target.value === "" ? "" : Number(e.target.value))}
            />
          </Field>
        );
      default:
        return (
          <Field key={f.name} label={f.label} hint={f.help}>
            <input
              className="control"
              type={f.widget === "password" ? "password" : "text"}
              disabled={disabled}
              autoComplete="off"
              value={String(current ?? "")}
              onChange={e => set(f.name, e.target.value)}
            />
          </Field>
        );
    }
  };

  // The quick row is a handful of decisive options and stays flat; sections are for the long lists.
  const grouped = friendly ? new Map<string, FormField[]>() : sections(fields);
  if (grouped.size === 0)
    return <div className="form-grid">{fields.map(control)}</div>;

  const ungrouped = fields.filter(f => !f.group);

  return (
    <>
      {ungrouped.length > 0 && <div className="form-grid">{ungrouped.map(control)}</div>}
      <div className="accordion">
        {[...grouped].map(([name, section]) => {
          const chosen = section.filter(f => value[f.name] !== undefined).length;
          return (
            <details
              key={name}
              open={toggled[name] ?? false}
              onToggle={(e) => {
                const open = e.currentTarget.open;
                setToggled(t => ({ ...t, [name]: open }));
              }}
            >
              <summary>
                <IconChevron className="icon chev" />
                {name}
                <span className="section-count">
                  {chosen > 0 ? `${chosen} set` : `${section.length} option${section.length === 1 ? "" : "s"}`}
                </span>
              </summary>
              <div className="accordion-body">
                <div className="form-grid">{section.map(control)}</div>
              </div>
            </details>
          );
        })}
      </div>
    </>
  );
}
