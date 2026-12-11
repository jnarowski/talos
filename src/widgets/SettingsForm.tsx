import { useEffect, useState } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import { ClaudeFolder } from "../ai/ClaudeFolder";
import type { ChecklistOption, Config, ConfigField } from "./types";

type Props = {
  fields: ConfigField[];
  config: Config;
  onDone: (patch: Config) => void;
  onCancel: () => void;
};

const toInput = (f: ConfigField, v: unknown) =>
  f.kind === "lines" ? ((v as string[] | undefined) ?? f.seed ?? []).join("\n") : v;

const fromInput = (f: ConfigField, v: unknown) => {
  if (f.kind === "lines") return String(v).split("\n").map((s) => s.trim()).filter(Boolean);
  if (f.kind === "number") return Number(v);
  return v;
};

// "Edit Widget": a form generated from the widget type's field schema.
export function SettingsForm({ fields, config, onDone, onCancel }: Props) {
  const saved = fields.filter((f) => f.kind !== "claude-folder");
  const [draft, setDraft] = useState<Config>(() =>
    Object.fromEntries(saved.map((f) => [f.key, toInput(f, config[f.key])])),
  );
  const set = (k: string, v: unknown) => setDraft((d) => ({ ...d, [k]: v }));
  const save = () => onDone(Object.fromEntries(saved.map((f) => [f.key, fromInput(f, draft[f.key])])));

  return (
    <form
      className="settings"
      onSubmit={(e) => {
        e.preventDefault();
        save();
      }}
      onKeyDown={(e) => {
        e.stopPropagation(); // keep Esc/typing inside the form
        if (e.key === "Escape") onCancel();
      }}
    >
      {fields.map((f) => {
        const v = draft[f.key];
        const common = { id: f.key, placeholder: f.placeholder };
        return (
          f.kind === "claude-folder" ? (
            <div key={f.key} className="settings-field">
              <span>{f.label}</span>
              <ClaudeFolder />
              {f.help && <small>{f.help}</small>}
            </div>
          ) : f.kind === "checklist" ? (
            <div key={f.key} className="settings-field">
              <span>{f.label}</span>
              <Checklist field={f} value={(v as string[] | undefined) ?? []} onChange={(x) => set(f.key, x)} />
              {f.help && <small>{f.help}</small>}
            </div>
          ) : (
            <label key={f.key} className={f.kind === "toggle" ? "settings-toggle" : undefined}>
              <span>{f.label}</span>
              {f.kind === "textarea" || f.kind === "lines" ? (
                <textarea
                  {...common}
                  className={f.code ? "code" : undefined}
                  rows={f.kind === "lines" ? (f.rows ?? 3) : 8}
                  value={String(v ?? "")}
                  onChange={(e) => set(f.key, e.target.value)}
                />
              ) : f.kind === "select" ? (
                <Select field={f} value={String(v ?? "")} onChange={(x) => set(f.key, x)} />
              ) : f.kind === "file" ? (
                <span className="settings-file">
                  <input {...common} type="text" value={String(v ?? "")} onChange={(e) => set(f.key, e.target.value)} />
                  <button
                    type="button"
                    onClick={async () => {
                      const p = await open({
                        multiple: false,
                        filters: f.extensions ? [{ name: f.label, extensions: f.extensions }] : undefined,
                      });
                      if (typeof p === "string") set(f.key, p);
                    }}
                  >
                    Choose…
                  </button>
                </span>
              ) : f.kind === "toggle" ? (
                <input type="checkbox" checked={Boolean(v)} onChange={(e) => set(f.key, e.target.checked)} />
              ) : (
                <input
                  {...common}
                  type={f.kind === "number" ? "number" : f.kind === "url" ? "url" : "text"}
                  min={f.min}
                  max={f.max}
                  value={String(v ?? "")}
                  onChange={(e) => set(f.key, e.target.value)}
                />
              )}
              {f.help && <small>{f.help}</small>}
            </label>
          )
        );
      })}
      <div className="settings-actions">
        <button type="button" onClick={onCancel}>
          Cancel
        </button>
        <button type="submit" className="primary">
          Done
        </button>
      </div>
    </form>
  );
}

/** A dropdown of `options`, then any from `loadOptions`, loaded when the form opens. */
function Select({ field, value, onChange }: { field: ConfigField; value: string; onChange: (v: string) => void }) {
  const [loaded, setLoaded] = useState<ChecklistOption[]>([]);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    field.loadOptions?.().then(setLoaded, (e) => setError(String(e)));
  }, [field]);
  return (
    <>
      <select id={field.key} value={value} onChange={(e) => onChange(e.target.value)}>
        {[...(field.options ?? []), ...loaded].map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
      {error && <small>⚠︎ {error}</small>}
    </>
  );
}

/** Checkboxes for options loaded on open, grouped under `group` headings. */
function Checklist({ field, value, onChange }: { field: ConfigField; value: string[]; onChange: (v: string[]) => void }) {
  const [options, setOptions] = useState<ChecklistOption[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    field.loadOptions?.().then(setOptions, (e) => setError(String(e)));
  }, [field]);
  if (error) return <small>⚠︎ {error}</small>;
  if (!options) return <small>Loading…</small>;
  const toggle = (val: string, on: boolean) => onChange(on ? [...value, val] : value.filter((x) => x !== val));
  let lastGroup: string | undefined;
  return (
    <div className="settings-checklist">
      {options.map((o) => {
        const heading = o.group !== lastGroup ? o.group : undefined;
        lastGroup = o.group;
        return (
          <div key={o.value}>
            {heading && <div className="settings-checklist-group">{heading}</div>}
            <label className="settings-checklist-item">
              <input type="checkbox" checked={value.includes(o.value)} onChange={(e) => toggle(o.value, e.target.checked)} />
              {o.color && <span className="cal-dot" style={{ background: o.color }} />}
              {o.label}
            </label>
          </div>
        );
      })}
    </div>
  );
}
