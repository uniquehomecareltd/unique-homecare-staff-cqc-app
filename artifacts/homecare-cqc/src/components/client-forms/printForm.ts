import type { ClientFormRecord } from "@workspace/api-client-react";

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

function display(kind: string, value: string) {
  if (!value) return "";
  if (kind === "date") { const d = new Date(`${value}T00:00:00`); return isNaN(d.getTime()) ? value : d.toLocaleDateString("en-GB"); }
  if (kind === "datetime") { const d = new Date(value); return isNaN(d.getTime()) ? value : d.toLocaleString("en-GB", { dateStyle: "short", timeStyle: "short" }); }
  return value;
}

/** Opens a clean printable copy (print or "Save as PDF") of a client form. */
export function printClientForm(form: ClientFormRecord, answers: Record<string, string>, clientName: string) {
  const t = form.template;
  const body = t.sections.map((s) => `
    <h2>${esc(s.title)}</h2>
    ${s.intro ? `<p class="intro">${esc(s.intro)}</p>` : ""}
    ${s.paragraphs.map((p) => `<p class="para">${esc(p)}</p>`).join("")}
    ${s.fields.map((f) => `<div class="field"><div class="label">${esc(f.label)}</div>
      <div class="value ${f.kind === "signature" ? "sig" : ""}">${esc(display(f.kind, answers[f.key] ?? "")) || "&nbsp;"}</div></div>`).join("")}`).join("");
  const status = form.status === "completed" && form.completedAt
    ? `Completed by ${esc(form.completedByName ?? "")} on ${new Date(form.completedAt).toLocaleString("en-GB")}`
    : "DRAFT — not marked complete";
  const html = `<!doctype html><html><head><meta charset="utf-8"><title>${esc(t.code)} ${esc(t.title)} — ${esc(clientName)}</title>
  <style>
    body{font-family:Arial,Helvetica,sans-serif;color:#1f2937;margin:32px;font-size:12px}
    header{border-bottom:2px solid #0f766e;padding-bottom:8px;margin-bottom:16px}
    .org{font-size:10px;letter-spacing:.08em;text-transform:uppercase;color:#0f766e;font-weight:bold}
    h1{font-size:20px;margin:4px 0} h2{font-size:14px;margin:20px 0 8px;color:#0f766e;break-after:avoid}
    .meta,.intro{color:#555} .para{text-align:justify;line-height:1.45}
    .field{border:1px solid #d1d5db;border-radius:4px;padding:6px 8px;margin-bottom:6px;break-inside:avoid}
    .label{font-size:10px;color:#6b7280;margin-bottom:2px} .value{white-space:pre-wrap;min-height:14px}
    .sig{font-family:"Brush Script MT","Segoe Script",cursive;font-size:18px}
    footer{margin-top:24px;border-top:1px solid #d1d5db;padding-top:6px;font-size:10px;color:#6b7280}
  </style></head><body>
  <header><div class="org">Unique Homecare Services Ltd · Client admission &amp; governance</div>
  <h1>${esc(t.title)}</h1><div class="meta">${esc(t.code)} · ${esc(t.regulations)} · Client: ${esc(clientName)} · ${status}</div>
  <p class="intro">${esc(t.description)}</p></header>
  ${body}
  <footer>Confidential when completed · 01995 638083 · info@unique-homecare.co.uk · Printed ${new Date().toLocaleString("en-GB")}</footer>
  </body></html>`;
  const w = window.open("", "_blank");
  if (!w) return false;
  w.document.open(); w.document.write(html); w.document.close();
  w.focus(); setTimeout(() => w.print(), 300);
  return true;
}
