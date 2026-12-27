import type { ClientFormField, ClientFormTemplate } from "@workspace/api-client-react";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";

const selectCls = "flex h-9 w-full rounded-md border border-input bg-background px-3 text-sm";

function readValue(f: ClientFormField, v: string) {
  if (!v) return <span className="text-muted-foreground">Not recorded</span>;
  if (f.kind === "date") { const d = new Date(`${v}T00:00:00`); return isNaN(d.getTime()) ? v : d.toLocaleDateString("en-GB"); }
  if (f.kind === "datetime") { const d = new Date(v); return isNaN(d.getTime()) ? v : d.toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" }); }
  if (f.kind === "signature") return <span className="font-[cursive] text-lg">{v}</span>;
  return <span className="whitespace-pre-wrap">{v}</span>;
}

/** Renders every section of a client form, either editable or read-only. */
export function FormFields({ template, answers, editable, onChange }: {
  template: ClientFormTemplate; answers: Record<string, string>; editable: boolean; onChange?: (key: string, value: string) => void;
}) {
  const set = (k: string, v: string) => onChange?.(k, v);
  const input = (f: ClientFormField) => {
    const id = `cf-${f.key}`, v = answers[f.key] ?? "";
    const common = { id, value: v, "data-testid": `input-cf-${f.key}` };
    switch (f.kind) {
      case "textarea": return <Textarea {...common} rows={3} maxLength={10000} onChange={(e) => set(f.key, e.target.value)} />;
      case "select": return <select {...common} className={selectCls} onChange={(e) => set(f.key, e.target.value)}>
        <option value="">Choose…</option>{f.options.map((o) => <option key={o} value={o}>{o}</option>)}</select>;
      case "date": return <Input {...common} type="date" onChange={(e) => set(f.key, e.target.value)} />;
      case "datetime": return <Input {...common} type="datetime-local" onChange={(e) => set(f.key, e.target.value)} />;
      case "signature": return <Input {...common} className="font-[cursive] text-lg" placeholder="Type full name to sign" autoComplete="off" onChange={(e) => set(f.key, e.target.value)} />;
      default: return <Input {...common} type={f.kind === "tel" ? "tel" : f.kind === "email" ? "email" : "text"} maxLength={10000} onChange={(e) => set(f.key, e.target.value)} />;
    }
  };
  return <>{template.sections.map((s) => <section key={s.title} className="space-y-3">
    <h3 className="border-b pb-1 font-semibold text-primary">{s.title}</h3>
    {s.intro && <p className="text-sm text-muted-foreground">{s.intro}</p>}
    {s.paragraphs.length > 0 && <div className="max-h-80 space-y-2 overflow-y-auto rounded-md border bg-muted/30 p-3 text-sm leading-relaxed">
      {s.paragraphs.map((p, i) => <p key={i}>{p}</p>)}</div>}
    <div className="grid gap-4 sm:grid-cols-2">
      {s.fields.map((f) => <div key={f.key} className={f.kind === "textarea" || f.label.length > 60 ? "space-y-1.5 sm:col-span-2" : "space-y-1.5"}>
        {editable
          ? <><Label htmlFor={`cf-${f.key}`}>{f.label}{f.required && <span className="text-destructive"> *</span>}</Label>{input(f)}</>
          : <><p className="text-xs text-muted-foreground">{f.label}</p><p className="text-sm">{readValue(f, answers[f.key] ?? "")}</p></>}
        {editable && f.hint && <p className="text-xs text-muted-foreground">{f.hint}</p>}
      </div>)}
    </div>
  </section>)}</>;
}
