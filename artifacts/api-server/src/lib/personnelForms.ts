import type { PersonnelFormEntry, PersonnelFormTemplate, personnelItemsTable } from "@workspace/db";
import { PortalError, requireValue } from "./portalAccess";

type Item = typeof personnelItemsTable.$inferSelect;
export function preparePersonnelForm(item: Item, input: {
  formAnswers?: Record<string, string>; formTemplateVersion?: number; formDeclaration?: boolean; acknowledgedVersion?: string;
}, submit: boolean, current: PersonnelFormTemplate | undefined): PersonnelFormEntry {
  // A person's saved draft stays on the version they started until they choose to switch, so an
  // organisation change never silently alters an in-progress form. Anything else must use the current version.
  const pinned = item.formDraft?.template;
  const template = current && input.formTemplateVersion === current.version ? current
    : pinned && pinned.category === item.category && input.formTemplateVersion === pinned.version ? pinned : undefined;
  requireValue(template, "The form version has changed. Reload before completing it.");
  requireValue(input.formAnswers && typeof input.formAnswers === "object", "Enter the form answers.");
  const keys = new Set(template.fields.map(f => f.key));
  if (Object.keys(input.formAnswers).some(k => !keys.has(k))) throw new PortalError(400, "This form contains an unknown field.");
  const answers: Record<string, string> = {};
  for (const field of template.fields) {
    const raw = input.formAnswers[field.key] ?? "";
    requireValue(typeof raw === "string" && raw.length <= 4000, `Check ${field.label}.`);
    const value = raw.trim();
    if (submit && field.required) requireValue(value, `Complete ${field.label}.`);
    if (value && field.kind === "select") requireValue(field.options.includes(value), `Choose an option for ${field.label}.`);
    if (submit && value && field.kind === "date") {
      const parsed = new Date(`${value}T00:00:00Z`);
      requireValue(/^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value, `Enter a valid date for ${field.label}.`);
    }
    if (submit && value && field.kind === "email") requireValue(/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value), `Enter a valid email for ${field.label}.`);
    answers[field.key] = value;
  }
  if (submit) {
    requireValue(input.formDeclaration === true, "Confirm that your answers are accurate before submitting.");
    if (["policy", "contract"].includes(item.category)) {
      requireValue(item.policyVersion.trim() && item.instructions.trim(), "Your manager must provide the document instructions and version before you can acknowledge it.");
      if (item.category === "policy") requireValue(answers.read === "Yes" && answers.understood === "Yes", "Ask your manager for the policy or clarification before acknowledging it.");
      if (item.category === "contract") requireValue(answers.understood === "Yes", "Ask your manager to clarify the terms before acknowledging them.");
    }
    if (item.policyVersion) requireValue(input.acknowledgedVersion === item.policyVersion, "Acknowledge the current document version.");
  }
  return { template, answers, declaration: input.formDeclaration === true,
    submittedAt: submit ? new Date().toISOString() : null,
    policyVersion: item.policyVersion, instructions: item.instructions };
}
