import type { PersonnelFormField as Field, PersonnelFormTemplate as Template } from "@workspace/db";

const field = (key: string, label: string, kind: Field["kind"] = "text", required = true, hint = "", options: string[] = []): Field =>
  ({ key, label, kind, required, hint, options });
const text = (key: string, label: string, hint = "") => field(key, label, "textarea", true, hint);
const date = (key: string, label: string, required = false) => field(key, label, "date", required);
const select = (key: string, label: string, options: string[]) => field(key, label, "select", true, "", options);
const template = (category: string, title: string, description: string, fields: Field[]): Template =>
  ({ category, title, description, version: 1, fields });
const na = "If this does not apply, explain why. A manager decides whether the check is required.";
const noHealth = "Do not include health information here; use your separate confidential health questionnaire.";

export const personnelFormTemplates: Template[] = [
  template("personal_details", "Personal and contact details", noHealth, [
    field("fullName", "Full legal name"), field("preferredName", "Preferred name", "text", false),
    field("phone", "Telephone number", "tel"), field("email", "Contact email", "email"),
    text("address", "Home address and postcode"), text("contactPreferences", "Preferred contact method and availability"),
  ]),
  template("employment_details", "Employment and availability", "Provide your details, not agreed contractual terms. Your manager must confirm any arrangements.", [
    field("role", "Role or job title"), date("startDate", "Start date (if known)"),
    text("availability", "Days and times available"), text("otherWork", "Other employment and working hours", "State none where applicable."),
    text("travel", "Travel arrangements for work", "Do not include driving licence numbers."),
  ]),
  template("vehicle_details", "Car details", "Complete this if you use a car for work. If you do not drive for work, select No and leave the vehicle fields blank. Managers can mark the vehicle checks not applicable.", [
    select("workDriving", "Do you use a car for work?", ["Yes", "No", "Please discuss with me"]),
    field("registration", "Vehicle registration", "text", false),
    field("makeModel", "Make and model", "text", false),
    field("colour", "Colour", "text", false),
    field("notes", "Changes or additional details", "textarea", false, "Tell your manager if you change vehicle. Do not include driving licence numbers."),
  ]),
  template("vehicle_insurance", "Car insurance", "Upload your insurance certificate below. A manager must check that the cover is suitable for your work, including business use where required. Uploading a certificate does not authorise driving for work.", [
    select("coverStatus", "Insurance position", ["I have insurance to submit", "I need to arrange or renew cover", "I do not drive for work"]),
    field("registration", "Vehicle registration", "text", false),
    field("insurer", "Insurance provider", "text", false),
    select("businessUse", "Does your policy cover your work-related driving?", ["Yes", "No", "Unsure", "Not applicable"]),
    date("expiryDate", "Policy expiry date"),
    field("notes", "Notes for your manager", "textarea", false),
  ]),
  template("vehicle_mot", "MOT certificate", "Upload your MOT certificate below if one is required. If your vehicle is exempt or not yet due for its first MOT, explain below. A manager must check the evidence and record the verified expiry date.", [
    select("motStatus", "MOT position", ["I have an MOT certificate to submit", "MOT is due or expired", "Vehicle is exempt or not yet due", "I do not drive for work"]),
    field("registration", "Vehicle registration", "text", false),
    date("testDate", "MOT test date"),
    date("expiryDate", "MOT expiry date"),
    field("notes", "Exemption explanation or notes for your manager", "textarea", false),
  ]),
  template("declarations", "Staff declarations", "Use your organisation's instructions. Do not enter convictions, medical history, bank details or identity-document numbers here.", [
    select("conflicts", "Do you have a conflict of interest to discuss?", ["No", "Yes — please contact me", "Unsure — please contact me"]),
    text("conflictDetails", "Non-sensitive conflict details or request to discuss", "State none, or ask for a private discussion."),
    select("confidentiality", "Confidentiality and data handling", ["I understand my responsibilities", "I need a manager to explain them"]),
    select("conduct", "Professional conduct and safeguarding reporting", ["I understand my responsibilities", "I need a manager to explain them"]),
    text("questions", "Questions or support needed", "State none if you have no questions."),
  ]),
  template("identity", "Identity details", "A declaration is not an identity check. A manager must inspect the appropriate original evidence.", [
    field("fullName", "Full name shown on identity evidence"), text("previousNames", "Previous names relevant to checks", "State none where applicable."),
    field("documentType", "Type of identity evidence available"), text("arrangements", "Arrangements to show the original", "Do not enter a full passport or identity-document number."),
  ]),
  template("right_to_work", "Right-to-work information", "This does not establish a right to work. Your manager must carry out the appropriate statutory check.", [
    select("evidence", "Evidence available", ["Documents available", "Online check available", "Need manager guidance"]),
    date("permissionExpiry", "Permission expiry date (if applicable)"),
    text("restrictions", "Work restrictions or checks to discuss", "State none or ask your manager. Share sensitive checking details through an agreed secure channel."),
  ]),
  template("dbs", "DBS check information", "Do not enter offence details. The manager decides the appropriate check and verifies the evidence. Full certificate uploads need a documented retention reason.", [
    select("checkStatus", "Current check status", ["Certificate available", "Check in progress", "No current certificate", "Need manager guidance"]),
    field("certificateNumber", "Certificate number (if available)", "text", false), date("issueDate", "Certificate issue date"),
    select("updateService", "DBS Update Service", ["Registered", "Not registered", "Unsure", "Not applicable"]),
    text("nextSteps", "Evidence arrangements or questions", "Do not include criminal-record or medical details."),
  ]),
  template("qualification", "Qualifications", "List relevant qualifications; originals or certificates still need checking.", [
    text("qualifications", "Qualification names and levels", na), text("awardingBodies", "Awarding organisations"),
    text("dates", "Completion dates or expected completion"), text("evidence", "Certificates available or support needed"),
  ]),
  template("registration", "Professional registration", "Your manager checks any registration required for your role.", [
    select("applicable", "Registration position", ["Registered", "Application pending", "Not applicable to my role", "Need manager guidance"]),
    field("body", "Professional body (if applicable)", "text", false), field("registrationNumber", "Registration number (if applicable)", "text", false),
    date("renewalDate", "Renewal date"), text("restrictions", "Restrictions, conditions or clarification needed", na),
  ]),
  template("reference", "Referee details", "These are contact details, not a reference. Managers send separate confidential forms directly to referees.", [
    field("name", "Referee name"), field("organisation", "Organisation"), field("relationship", "Working relationship"),
    field("email", "Referee email", "email"), field("phone", "Referee telephone", "tel", false),
    text("employmentDates", "Employment dates covered"), select("permission", "May we contact this referee?", ["Yes", "Please speak to me first"]),
  ]),
  template("contract", "Contract acknowledgement", "Your manager must supply the actual contract or terms and version in the instructions. This records your acknowledgement, not an automatically generated employment contract.", [
    field("document", "Contract or terms document received"), date("receivedDate", "Date received", true),
    select("understood", "Have you read and understood the terms?", ["Yes", "I need clarification before agreeing"]),
    text("questions", "Questions or points to clarify", "State none if you have no questions."),
  ]),
  template("policy", "Policy acknowledgement", "Read the manager-provided policy and version before responding. Asking for clarification does not mean the policy is agreed.", [
    select("read", "Have you read this policy?", ["Yes", "I need a copy or help reading it"]),
    select("understood", "Do you understand your responsibilities?", ["Yes", "I need clarification"]),
    text("questions", "Questions or support needed", "State none if you have no questions."),
  ]),
  template("emergency_contact", "Emergency contacts", "Tell your contact that you are sharing their details for emergency use.", [
    field("name", "Primary contact full name"), field("relationship", "Relationship to you"), field("phone", "Primary contact telephone", "tel"),
    field("alternativePhone", "Alternative telephone", "tel", false), field("secondName", "Second contact name", "text", false),
    field("secondPhone", "Second contact telephone", "tel", false), text("instructions", "Contact instructions", "State none if there are no special instructions."),
  ]),
  template("induction", "Induction record", "Record the induction you received. A manager confirms completion and any gaps.", [
    date("date", "Induction date"), field("lead", "Person leading induction"),
    text("topics", "Topics covered"), text("outstanding", "Outstanding topics or questions"), text("support", "Further support needed"),
  ]),
  template("training", "Training record", "Course completion does not itself confirm competence. A manager checks evidence and renewal dates.", [
    field("course", "Course or training title"), field("provider", "Training provider"),
    date("completed", "Completion date"), date("renewal", "Renewal or refresher date"),
    text("learning", "What you learned"), text("evidence", "Certificate or evidence available"),
  ]),
  template("competency", "Competency self-reflection", "This is your reflection, not an assessor's sign-off. Do not identify clients.", [
    field("skill", "Skill or task"), select("confidence", "Current confidence", ["Confident", "Need more practice", "Not yet trained"]),
    text("examples", "Learning or practice completed", "Do not include client names or care details."),
    text("support", "Training or assessment needed"), field("assessor", "Assessor or mentor (if arranged)", "text", false),
  ]),
  template("supervision", "Supervision preparation and record", `${noHealth} Do not include identifiable client information. A manager confirms agreed actions.`, [
    date("date", "Supervision date"), field("supervisor", "Supervisor"),
    text("progress", "Progress and achievements"), text("challenges", "Work topics to discuss"),
    text("support", "Support or training requested"), text("actions", "Proposed or discussed actions"),
  ]),
  template("appraisal", "Appraisal self-assessment", `${noHealth} Manager review is separate from this self-assessment.`, [
    field("period", "Review period"), text("achievements", "Achievements"), text("development", "Areas for development"),
    text("goals", "Goals for the next period"), text("support", "Support and training requested"),
  ]),
  template("other", "Additional paperwork", "Follow your manager's instructions. Do not enter health details, bank details or credentials.", [
    field("subject", "Subject"), text("details", "Details requested"), text("questions", "Questions or follow-up needed"),
  ]),
];
export const formTemplateFor = (category: string) => personnelFormTemplates.find(t => t.category === category);

/** Prefix reserved for organisation-added questions so they can never collide with built-in answer keys. */
export const CUSTOM_KEY_PREFIX = "org_";
/** The built-in form followed by the organisation's questions, at an explicit version. */
export function withCustomFields(base: Template, customFields: Field[], version: number): Template {
  return { ...base, version, fields: [...base.fields, ...customFields] };
}
