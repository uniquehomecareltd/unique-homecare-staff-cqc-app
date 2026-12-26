import { and, eq, sql } from "drizzle-orm";
import {
  appDataSeedsTable,
  auditsTable,
  db,
  kloesTable,
  responsiveCareTable,
} from "@workspace/db";
import { logger } from "./logger";

export const KLO33_MAINTENANCE_SEED_KEY = "klo33-responsive-care-audits-2026-12-21";

export interface Klo33ResponsiveCareRow {
  ref: string;
  seedKey: string;
  clientName: string;
  identifiedDate: string;
  requestIdentified: string;
  raisedBy: string;
  triggerType: string;
  actionTaken: string;
  differenceMade: string;
  outcomeDirection: string;
  status: string;
  primaryKloeCode: string;
}

export interface Klo33AuditRow {
  ref: string;
  title: string;
  auditDate: string;
  recordKind: string;
  inspectionType: string;
  overallRating: null;
  notes: string;
}

export const KLO33_RESPONSIVE_CARE_ROWS: readonly Klo33ResponsiveCareRow[] = [
  {
    "ref": "RC-2026-01",
    "seedKey": "klo33-rc-2026-01",
    "clientName": "Margot Churchill",
    "identifiedDate": "2026-02-27",
    "requestIdentified": "Margot's daughter asked for extra support.",
    "raisedBy": "Family",
    "triggerType": "Family feedback",
    "actionTaken": "The office recorded the daughter's call: an extra visit was put in place for that weekend and, going forward, a visit every day Monday to Friday at lunchtime; the visits were put on the system.\n\nEvidence: AxisCare office call log 27/02/2026.\n\nNotes: Holiday pause: no record of a Margot Churchill holiday pause was found on /workspace, so none is included.\n\nSource pack ref: RC-2026-01 (verified 2026 pack, added 21/12/2026).",
    "differenceMade": "Margot received regular weekday lunchtime visits in line with her family's request.",
    "outcomeDirection": "Improved",
    "status": "Completed",
    "primaryKloeCode": "R1"
  },
  {
    "ref": "RC-2026-02",
    "seedKey": "klo33-rc-2026-02",
    "clientName": "Pattie Bennett",
    "identifiedDate": "2026-05-07",
    "requestIdentified": "On 14/03/2026 Pattie and her husband were not happy with the visit time because 4pm was too early for the meal. On 25/03/2026 her husband again said the visit was a bit early for their evening meal.",
    "raisedBy": "Family",
    "triggerType": "Family feedback",
    "actionTaken": "On 07/05/2026 the care professional spoke to the on-call person and the tea visit was changed to 6pm-7pm, as Pattie's husband said he would be at the doctors at 4pm and that 4pm was too early.\n\nEvidence: Care notes 14/03, 25/03 and 07/05/2026.\n\nSource pack ref: RC-2026-02 (verified 2026 pack, added 21/12/2026).",
    "differenceMade": "The evening visit was moved to a time that suited Pattie and her husband better for their evening meal.",
    "outcomeDirection": "Improved",
    "status": "Completed",
    "primaryKloeCode": "R1"
  },
  {
    "ref": "RC-2026-03",
    "seedKey": "klo33-rc-2026-03",
    "clientName": "Graham Holland",
    "identifiedDate": "2026-06-21",
    "requestIdentified": "On 21/06/2026 a care professional found Graham's bathroom full of flies because of a leak and dirty fluid on the floor. Graham had been waiting a long time for the council to fit a new bathroom. On 09/07/2026 a care professional noted that flies from the bathroom leaks made Graham's legs itch until they bled, and felt this was affecting his health.",
    "raisedBy": "Staff",
    "triggerType": "Increased risk",
    "actionTaken": "On 21/06/2026 the care professional sent a video of the bathroom to the office, which planned to email Graham's social worker the next day. Care professionals continued to mop and clean the bathroom while the repair was outstanding.\n\nEvidence: Care notes 21/06/2026 (video sent to office), 09/07/2026, 24/09/2026 and 01/10/2026.\n\nSource pack ref: RC-2026-03 (verified 2026 pack, added 21/12/2026).",
    "differenceMade": "By 24/09/2026 the new bathroom had been fitted and Graham was recorded as really happy with it and looking forward to showering; on 01/10/2026 he was again recorded as happier with the new bathroom.",
    "outcomeDirection": "Improved",
    "status": "Completed",
    "primaryKloeCode": "R1"
  },
  {
    "ref": "RC-2026-04",
    "seedKey": "klo33-rc-2026-04",
    "clientName": "Jean Rawstron",
    "identifiedDate": "2026-09-29",
    "requestIdentified": "Jean said she really enjoys her evening visit and would like evening visits more often; Lancashire County Council had not agreed to increase her package.",
    "raisedBy": "Client",
    "triggerType": "Client request",
    "actionTaken": "It was agreed that care professionals prepare Jean a sandwich at lunchtime for her tea, so available care time can be used for a later evening visit for companionship, comfort and safety checks and her evening routine. The arrangement is to be reviewed with Jean.\n\nEvidence: Replit Feedback Log #3 (29/09/2026), outcome recorded as completed.\n\nNotes: Continue to review the arrangement with Jean.\n\nSource pack ref: RC-2026-04 (verified 2026 pack, added 21/12/2026).",
    "differenceMade": "Jean receives more meaningful support at the time of day she benefits from most, within her existing hours.",
    "outcomeDirection": "Improved",
    "status": "Completed",
    "primaryKloeCode": "R1"
  },
  {
    "ref": "RC-2026-05",
    "seedKey": "klo33-rc-2026-05",
    "clientName": "Graham Holland",
    "identifiedDate": "2026-10-30",
    "requestIdentified": "On 30/10/2026 Graham asked a care professional to book a home eye test for him.",
    "raisedBy": "Client",
    "triggerType": "Client request",
    "actionTaken": "The care professional called and booked the home eye test for 10/11/2026 and informed the team. On 04/11/2026 the eye test took place at Graham's home while a care professional was present, and Graham was very happy with how it went.\n\nEvidence: Care notes 30/10/2026 and 04/11/2026; Replit family/feedback survey #17 (submitted 17/11/2026).\n\nSource pack ref: RC-2026-05 (verified 2026 pack, added 21/12/2026).",
    "differenceMade": "Graham received his new glasses, and the care professional who arranged the appointment helped him collect them. A survey submitted on 17/11/2026 records that he was particularly pleased to receive them.",
    "outcomeDirection": "Improved",
    "status": "Completed",
    "primaryKloeCode": "R1"
  },
  {
    "ref": "RC-2026-06",
    "seedKey": "klo33-rc-2026-06",
    "clientName": "Marjorie Hughes",
    "identifiedDate": "2026-11-04",
    "requestIdentified": "Marjorie was admitted to hospital in November 2026 and diagnosed with flu.",
    "raisedBy": "Staff",
    "triggerType": "Changing circumstances",
    "actionTaken": "Care professionals visited Marjorie in hospital (13/11 and 15/11/2026), collected belongings from her care home and dropped them at the ward (14/11 and 15/11/2026), and updated the team. On 16/11/2026, after Marjorie said she would be discharged, the care professional spoke to Michelle and arranged to go to the hospital to take her back to her care home; ward staff then said she needed to stay longer.\n\nEvidence: Care notes Marjorie Hughes 13/11-16/11/2026; November 2026 monthly audit notes ward visits.\n\nNotes: Date is the identified date recorded in the source; hospital visit dates are 13/11-16/11/2026.\n\nSource pack ref: RC-2026-06 (verified 2026 pack, added 21/12/2026).",
    "differenceMade": "Marjorie kept contact with familiar care professionals and received practical support during her hospital stay, and staff were ready to support her discharge.",
    "outcomeDirection": "Maintained",
    "status": "Completed",
    "primaryKloeCode": "R1"
  },
  {
    "ref": "RC-2026-07",
    "seedKey": "klo33-rc-2026-07",
    "clientName": "Patricia (Pat) Barton",
    "identifiedDate": "2026-11-26",
    "requestIdentified": "Pat wants to remain in her own home, comfortable and safe, with familiar carers and dignity, and to keep in contact with her daughter Heather. She prefers to avoid hospital admission where clinically appropriate, and unfamiliar carers and uncertainty can unsettle her.",
    "raisedBy": "Other",
    "triggerType": "Other",
    "actionTaken": "Person-centred draft records prepared on 26/11/2026: UH-CF-04 About me (26/11/2026 - draft), UH-CF-05 Personalised care plan and review (Draft v2 - 26/11/2026, review 26/02/2027) and UH-CF-13 Emergency and continuity plan (26/11/2026 - draft). UH-CF-13 records: 'ACP and DNACPR recorded; yellow folder by front door per prior information. Verify current document and location. Pat wishes to remain home where appropriate.' Pat's Virtual File holds a signed consent scan (Consent to Care) and 'Consent to care (26/11/2026)'.\n\nEvidence: Pat Barton UH-CF-04/05/13 drafts dated 26/11/2026; Zoho inventory of pat-barton-1 Virtual File.\n\nNotes: Care transition: the December 2026 transition of Pat's care is not documented in any file on /workspace, so no transition detail (dates, handover, family correspondence) is included. [RM to confirm] transition details before adding them. Distinct from existing entry #2 (31/08/2026 continuity of familiar carers). The financial safeguarding concern is kept separate and is not part of this entry.\n\nSource pack ref: RC-2026-07 (verified 2026 pack, added 21/12/2026).",
    "differenceMade": "Pat's wishes, including remaining at home and her recorded ACP/DNACPR, are written into her draft care and emergency plans for staff and the other provider to follow. Drafts are marked 'Pat to confirm'; no new consent or agreement is assumed.",
    "outcomeDirection": "Not yet known",
    "status": "Monitoring",
    "primaryKloeCode": "R1"
  },
  {
    "ref": "RC-2026-08",
    "seedKey": "klo33-rc-2026-08",
    "clientName": "Graham Holland",
    "identifiedDate": "2026-12-02",
    "requestIdentified": "On the morning of 02/12/2026 a care professional found Graham's front door unlocked on arrival and spoke with him about locking the door at night.",
    "raisedBy": "Staff",
    "triggerType": "Increased risk",
    "actionTaken": "The care professional discussed with the hub that the door should be locked at the last visit using the key safe, and put a note on Zoho asking staff to start doing this. Later care notes record the door being locked on leaving (02/12/2026) and locked with the key-safe key, with the key returned (04/12 and 07/12/2026).\n\nEvidence: Care notes 02/12/2026, 04/12/2026 and 07/12/2026 record the door being locked.\n\nSource pack ref: RC-2026-08 (verified 2026 pack, added 21/12/2026).",
    "differenceMade": "The home was recorded as secured at the end of later visits, reducing the risk of Graham being left with an unlocked door overnight.",
    "outcomeDirection": "Improved",
    "status": "Completed",
    "primaryKloeCode": "S2"
  },
  {
    "ref": "RC-2026-09",
    "seedKey": "klo33-rc-2026-09",
    "clientName": "Sandra & Brian Riley",
    "identifiedDate": "2026-12-08",
    "requestIdentified": "On 08/12/2026 a care professional recommended visits of an hour and 20 minutes, or an hour and 15 minutes, because Sandra is getting slower. The same day, at bedtime, another care professional recorded that Sandra was finding it extremely difficult to lower herself onto the toilet because there were no aids nearby to support her when sitting, and that she missed the toilet.",
    "raisedBy": "Staff",
    "triggerType": "Deterioration",
    "actionTaken": "The recommendation for longer visits and the difficulty with toileting were recorded in the care notes. The saved notes do not record a review of visit length or an assessment for toilet aids.\n\nEvidence: Care notes 08/12/2026; 17/12/2026 records urine on the bathroom floor around the toilet.\n\nNotes: Already logged in Continuous Improvements as Open (improvement #111); add to Responsive Care only if Michelle wants it in both tabs. Medication separation between Sandra and Brian in AxisCare is a records issue, not a documented care change, so it is covered in the audit section instead.\n\nSource pack ref: RC-2026-09 (verified 2026 pack, added 21/12/2026).",
    "differenceMade": "Not yet known - Sandra is finding it harder to move and to use the toilet safely, so visit length and toilet aids need review. [RM to confirm] review of visit length and any occupational therapy assessment for toilet aids.",
    "outcomeDirection": "Not yet known",
    "status": "Open",
    "primaryKloeCode": "R1"
  },
  {
    "ref": "RC-2026-10",
    "seedKey": "klo33-rc-2026-10",
    "clientName": "Christine Hornby",
    "identifiedDate": "2026-12-19",
    "requestIdentified": "On 19/12/2026 Christine asked the care professional to show her how her new bath seat works. The OT arranged bathroom equipment for Christine, including a rechargeable bath seat, to support safe independence at home.",
    "raisedBy": "Client",
    "triggerType": "Client request",
    "actionTaken": "With her consent, the care professional observed her using it safely to bathe, washed her back, and showed her how to put it on charge afterwards.\n\nEvidence: Care note 19/12/2026: Christine \"feels confident to use it safely going forward\".\n\nSource pack ref: RC-2026-10 (verified 2026 pack, added 21/12/2026).",
    "differenceMade": "Christine said she felt confident to use the bath seat safely going forward, supporting her independence with bathing.",
    "outcomeDirection": "Improved",
    "status": "Completed",
    "primaryKloeCode": "R3"
  },
  {
    "ref": "RC-2026-11",
    "seedKey": "klo33-rc-2026-11",
    "clientName": "Alan Carr",
    "identifiedDate": "2026-12-21",
    "requestIdentified": "Alan has Parkinson's and needs unhurried mornings with time to 'come round' before personal care and breakfast. His support includes morning/breakfast support, lunchtime support, and early evening/bedtime support. His standalone package is funded by Direct Payment managed by his daughter Mandy.",
    "raisedBy": "Family",
    "triggerType": "Changing circumstances",
    "actionTaken": "A standalone paperwork pack for Alan was prepared on 21/12/2026 (agreement date 21/12/2026): Contract of Care, UH-CF-04 About me, UH-CF-05 Personalised care plan (Draft v1 - 21/12/2026), UH-CF-07 Consent, UH-CF-08 Information sharing and UH-CF-13 Emergency plan. Contract: Direct Payment, 14 hours a week, GBP 24.50 per hour, estimated about GBP 343.00 a week, care start 04/01/2027. UH-CF-05 says Alan's visits are coordinated alongside household visits for his wife Janet Carr and not to mix Alan's Direct Payment hours with Janet's separate funding. Initial review within 6 weeks of 04/01/2027 (by 15/02/2027).\n\nEvidence: Standalone pack in /workspace/alan-carr-paperwork/; client_review_dates.json notes the pack was emailed to Mandy on 21/12/2026.\n\nNotes: [RM to confirm] whether to log a package that starts in 2027 on the 2026 Responsive Care tab. [RM to confirm] raised_by 'Family' is inferred from the pack being prepared for the family (Mandy manages the Direct Payment); no written family request is on disk. Alan is not one of the 30 active Replit care_clients rows. Keep Alan's pack separate from the joint 'Janet Carr and Alan Carr' agreement. DOB, NHS number and AxisCare client ID are '[To be completed]'.\n\nSource pack ref: RC-2026-11 (verified 2026 pack, added 21/12/2026).",
    "differenceMade": "Not yet known - care starts 04/01/2027. The plan is for Alan to remain safe, comfortable and well-supported at home with Janet, with unhurried, dignified personal care, regular meals and safe bedtime support. Consent and agreement boxes are unticked; no consent or agreement is assumed until signed.",
    "outcomeDirection": "Not yet known",
    "status": "Open",
    "primaryKloeCode": "R1"
  }
];

export const KLO33_AUDIT_ROWS: readonly Klo33AuditRow[] = [
  {
    "ref": "AUD-2026-01",
    "title": "Zoho Connect monthly client care-note, MAR and compliance audits (March-November 2026) - roll-up",
    "auditDate": "2026-11-30",
    "recordKind": "inspection",
    "inspectionType": "internal",
    "overallRating": null,
    "notes": "Audit type: Monthly Care Notes & MAR Audit Roll-up\nOverall rating: [RM to confirm] - left unrated pending the Registered Manager's decision.\nAudit date note: Roll-up date is approximate: the inventory lists audit titles by month only (latest month named is November 2026). [RM to confirm] the date to record.\n\nScope: Audit manuals in the Zoho Connect client groups, as listed in the 17/12/2026 Zoho inventory (titles only; audit contents not on disk).\n\nKey findings:\n- 26 of the 27 Zoho client groups in scope have an Audits manual with monthly audits (28 groups listed; Jean Bampton's group is left out of scope; Christine Hornby has none).\n- Monthly audits are titled from March 2026 (e.g., 'Monthly Audit March 2026 (KLOE)') through to October or November 2026 depending on the client.\n- Christine Hornby has no Audit manual (client checklist summary 17/12/2026).\n- Findings and scores of the individual monthly audits are not on disk, so none are stated here.\n\nActions taken and open: Roll-up entry only, to show monthly auditing continued through 2026. [RM to confirm] whether to add this roll-up and which date to use.\n\nKLOE links: W2, S4\nSource pack ref: AUD-2026-01 (verified 2026 pack, added 21/12/2026)."
  },
  {
    "ref": "AUD-2026-02",
    "title": "Client File Checklist (CQC client records audit) - 17 December 2026",
    "auditDate": "2026-12-17",
    "recordKind": "inspection",
    "inspectionType": "internal",
    "overallRating": null,
    "notes": "Audit type: Client Care Plan & Review Audit\nOverall rating: [RM to confirm] - left unrated pending the Registered Manager's decision.\n\nScope: 31 AxisCare client records (30 people; Laurie Smith has two records) x 21 checklist items = 651 cells, checked against the Zoho inventory of 28 client groups.\n\nKey findings:\n- Status counts: In Zoho 276, Held locally 39, Unknown 313, Missing 20, Parked 3.\n- Every Zoho client group has a holistic care plan and risk assessments; almost all have monthly audits.\n- Contracts e-signed (by filename) for Kathleen Winder, Sandra Fenwick, Christine Hornby and Julie-Ann Mausolf; 15 other clients have a 2026 Contract of Care PDF in Zoho with signature status unknown; Laurie Smith and Mark Jolly parked.\n- Missing in Zoho: contract, consent and information sharing for Dorothy Smith, Kath Pogson, Graham Holland, Jean Rawstron and Tony Woodruff; contract for Pat Barton (2026 draft withdrawn).\n- Mostly Unknown: initial assessments, MAR arrangements, capacity/best interests, LPA records, emergency plans, DNACPR/ReSPECT, communication needs.\n\nActions taken and open: Prioritised to-do list to 31/12/2026 produced (Read & Agree packs, UH-CF-07/08 forms, Client File manual proposals, gap list). Open for Michelle: confirm signed status of uploaded 2026 contracts, parked contracts, Pat Barton's agreement, LPA checks, DNACPR/ReSPECT locations.\n\nKLOE links: W2, R1\nSource pack ref: AUD-2026-02 (verified 2026 pack, added 21/12/2026)."
  },
  {
    "ref": "AUD-2026-03",
    "title": "Replit CQC Compliance Portal audit (read-only) - 18 December 2026",
    "auditDate": "2026-12-18",
    "recordKind": "inspection",
    "inspectionType": "internal",
    "overallRating": null,
    "notes": "Audit type: Cross-System CQC Readiness & Compliance Audit\nOverall rating: [RM to confirm] - left unrated pending the Registered Manager's decision.\n\nScope: All sections of the Replit CQC portal (homecare-kloe-cqc.replit.app), read-only.\n\nKey findings:\n- Dashboard showed 20/20 KLOEs evaluated (7 Outstanding, 13 Good) but every domain and the overall rating showed 'Not Rated'.\n- Audit Log held 3 legacy records (Mar-May 2025) marked 'Legacy record - inspection type unclassified'.\n- Monthly Audits: 0 audits for December 2026 at that date; page showed no client roster.\n- Documents: only 3 of the policy suite uploaded.\n- Responsive Care misuse: Amy Walton's record contains a staff performance letter.\n- Safeguarding: 0 incidents recorded.\n- Action Plan owners shown as 'Jane Smith (Registered Manager)' and 'Care Coordinator' (seed/demo-looking).\n\nActions taken and open: Fixes and population followed on 18-21/12/2026 (e.g., 21 of the 2027 Edition policy files done by 21/12/2026; December 2026 monthly audits created). Still open per KLO-31: all 5 domain ratings null; service review status 'failed'.\n\nKLOE links: W2, W4\nSource pack ref: AUD-2026-03 (verified 2026 pack, added 21/12/2026)."
  },
  {
    "ref": "AUD-2026-04",
    "title": "Staff training cross-reference and online training assessment (Skills for Care / CQC) - 18 December 2026",
    "auditDate": "2026-12-18",
    "recordKind": "inspection",
    "inspectionType": "internal",
    "overallRating": null,
    "notes": "Audit type: Staff File & Recruitment CQC Audit\nOverall rating: [RM to confirm] - left unrated pending the Registered Manager's decision.\n\nScope: Replit staff portal training records vs AxisCare Certification Status Report (exported 18/12/2026); online training app content, quizzes and completions.\n\nKey findings:\n- 5 staff marked 'received' for training on the Replit portal had zero training logged in AxisCare (all 23 certificates missing): Andrew Parnell, Cheryl Sodeau, Lauren Turner, Lawal Odunayo, Metin Selvi.\n- 18 certificates expired in AxisCare: Michelle Thompson 15 (all 30/11/2026), Sharon McDonald 2 (30/11/2026), Anna Burkill Care Certificate (10/02/2026).\n- Online training app: 79 courses, 55 published, 24 draft. Course 31 (Safeguarding Adults) and course 37 (Safeguarding Children) had final quizzes on the wrong topic.\n- Fire Safety, Care Certificate Standard 16 (learning disability and autism) and Oliver McGowan courses were draft.\n- 57 staff completions on 11 blended courses were at 'practical evidence pending' (as at 18/12/2026).\n\nActions taken and open: AxisCare upload log 18/12/2026: 58 certification entries recorded (49 added, 9 renewed), all 'Valid confirmed'. KLO-31 (21/12/2026): mandatory training 129 of 165 completed (78.2%); 0 expired or expiring within 60 days on the training app. Open: draft courses #68, #75 and Oliver McGowan courses (Michelle to decide).\n\nKLOE links: E2, S1, W2\nSource pack ref: AUD-2026-04 (verified 2026 pack, added 21/12/2026)."
  },
  {
    "ref": "AUD-2026-05",
    "title": "Client agreements and Read & Agree pack preparation - 18 December 2026",
    "auditDate": "2026-12-18",
    "recordKind": "inspection",
    "inspectionType": "internal",
    "overallRating": null,
    "notes": "Audit type: Client & Staff Agreements & 2027 Policy Governance Audit\nOverall rating: [RM to confirm] - left unrated pending the Registered Manager's decision.\n\nScope: 2026 client Contracts of Care, consent (UH-CF-07) and information sharing (UH-CF-08) prepared in Read & Agree format.\n\nKey findings:\n- 59 Read & Agree documents prepared: 16 Contract of Care 2026 packs, 22 UH-CF-07 consent forms and 21 UH-CF-08 information sharing forms.\n- 16 private Read & Agree contract links listed in the Replit Agreements app on 20/12/2026.\n- Signature status of the uploaded 2026 contracts unknown (Michelle, 18/12/2026).\n- No send or agree log for client agreements was found on disk (client reconciliation 21/12/2026).\n\nActions taken and open: Packs and links prepared. Open: send contracts for agreement and confirm which are agreed; parked contracts (Laurie Smith, Mark Jolly); Alan Carr standalone contract to be added separately.\n\nKLOE links: W2, R1, C2\nSource pack ref: AUD-2026-05 (verified 2026 pack, added 21/12/2026)."
  },
  {
    "ref": "AUD-2026-06",
    "title": "Staff File Audit (CQC Regulation 19 / Schedule 3) - updated 20 December 2026",
    "auditDate": "2026-12-20",
    "recordKind": "inspection",
    "inspectionType": "internal",
    "overallRating": null,
    "notes": "Audit type: Staff File & Recruitment CQC Audit\nOverall rating: [RM to confirm] - left unrated pending the Registered Manager's decision.\n\nScope: 14 active staff; 182 checklist entries. Navpreet Kaur and Kaili Guo excluded as no longer active.\n\nKey findings:\n- 103 of 182 entries count as done: 75 on file and 28 confirmed by the Registered Manager.\n- 10 retrospective interview records on file awaiting RM sign-off; 46 need confirming; 23 outstanding.\n- Right to work: dated Right to Work Check Record published for 14 of 14 staff.\n- Health declarations: 10 of 14 submitted via the Replit Staff Portal; 4 outstanding (Anna Burkill, Beth Hartley, Lawal Odunayo, Lauren Turner).\n- Signed employment contracts not confirmed for any of the 14.\n- No file fully complete yet.\n\nActions taken and open: Improvements since 15/12/2026 recorded (RTW, DBS uCheck reports for Ann Goode, Annie Hopton, Beth Hartley and Matthew Lee, reference risk assessments for 10 staff, contracts published 15/12/2026). Open: signed contracts, 4 health declarations, photo ID, proof of address, references, RM sign-off of interview records.\n\nKLOE links: S1, W2, E2\nSource pack ref: AUD-2026-06 (verified 2026 pack, added 21/12/2026)."
  },
  {
    "ref": "AUD-2026-07",
    "title": "Policies and Procedures 2027 Edition regulatory audit - 20 December 2026",
    "auditDate": "2026-12-20",
    "recordKind": "inspection",
    "inspectionType": "internal",
    "overallRating": null,
    "notes": "Audit type: Client & Staff Agreements & 2027 Policy Governance Audit\nOverall rating: [RM to confirm] - left unrated pending the Registered Manager's decision.\n\nScope: Volumes 14, 15, 16, 19 and 20 of the Zoho policy suite, reviewed for the 2027 Edition.\n\nKey findings:\n- The five volumes are well written but still drafts: 'Version 1.0 | Prepared for provider approval | 29 September 2026'; none has an approval, effective date or next-review date.\n- Three items in Volume 20 were out of date as of 20/12/2026 (harassment-law changes, deprivation-of-liberty judgment date, statutory sick pay changes).\n- Gaps for 2027 listed, e.g., Oliver McGowan Code of Practice not named; Employment Rights Act 2025 duties from 01/01/2027.\n\nActions taken and open: 2027 Edition prepared: 21 volumes (00-20) in /workspace/zoho_policies_2027; KLO-31 records 21 2027 Edition files in portal Documents, all done. Staff transfer manifest: 14 staff employment contracts; no signed staff contracts on disk; Michelle to choose which suite staff agree to.\n\nKLOE links: W1, W2\nSource pack ref: AUD-2026-07 (verified 2026 pack, added 21/12/2026)."
  },
  {
    "ref": "AUD-2026-08",
    "title": "October-November 2026 monthly care-note and MAR audits - preparation pack, 21 December 2026",
    "auditDate": "2026-12-21",
    "recordKind": "inspection",
    "inspectionType": "internal",
    "overallRating": null,
    "notes": "Audit type: Monthly Care Notes & MAR Audit Roll-up\nOverall rating: [RM to confirm] - left unrated pending the Registered Manager's decision.\n\nScope: 31 open audits: 20 October + 11 November 2026 (Jean Bampton October #75 skipped and out of scope).\n\nKey findings:\n- Bucket A (clear / ready to sign off): 0. Bucket B (ready to enter 6/6 with open actions): 26 (October 17, November 9). Bucket C (needs Michelle's decision first): 5.\n- Every one of the 31 has at least one Concern, mainly because almost all care notes are still 'Not Certified' in AxisCare.\n- Bucket C: leaver audits #72 and #11 (Egidijus Jegorenkovas), #20 and #12 (Stephanie Bell), and duplicate Laurie Smith October #71.\n- MAR checks updated from 14 verified MAR re-exports of 21/12/2026.\n\nActions taken and open: Proposed checklist prepared only; nothing entered or signed off. KLO-31 (as at 11:44 GMT 21/12/2026): December 2026 28 completed; November 9 completed, 2 in progress; October 18 completed, 4 in progress; 181 open monthly-audit actions; 1 overdue (action #3, Laurie Smith October).\n\nKLOE links: S4, W2\nSource pack ref: AUD-2026-08 (verified 2026 pack, added 21/12/2026)."
  },
  {
    "ref": "AUD-2026-09",
    "title": "Client care plan and review dates cross-reference (AxisCare / Zoho / Replit) - 21 December 2026",
    "auditDate": "2026-12-21",
    "recordKind": "inspection",
    "inspectionType": "internal",
    "overallRating": null,
    "notes": "Audit type: Client Care Plan & Review Audit\nOverall rating: [RM to confirm] - left unrated pending the Registered Manager's decision.\n\nScope: 30 active Replit care_clients rows reconciled against Zoho Connect and files on disk (Jean Bampton out of scope).\n\nKey findings:\n- Only 3 of 30 active rows have a review date (Dorothy Smith 01/10/2026, Jean Rawstron 01/12/2026, Laurie Smith 01/03/2027); 27 have none.\n- Overdue: Dorothy Smith 01/10/2026 and Jean Rawstron 01/12/2026.\n- Next review due date recovered for 1 client: Patricia Barton 26/02/2027.\n- 10 Replit client profiles in draft.\n- AxisCare joint record for Sandra & Brian Riley: DOB blank for Sandra; medications mixed between Sandra and Brian.\n\nActions taken and open: Open: enter review dates in Replit, complete overdue reviews, review 10 draft profiles, correct Riley records (address typo, Brian's DOB, mixed medications). Related AxisCare work 20/12/2026: person-centred care plans present for 25 active clients; GP linked/updated for 15 records (13 set to Garstang Medical Practice, 2 linked to Ash Trees Surgery), 2 with GP text but not linked, 11 records missing GP.\n\nKLOE links: W2, R1, S4\nSource pack ref: AUD-2026-09 (verified 2026 pack, added 21/12/2026)."
  },
  {
    "ref": "AUD-2026-10",
    "title": "Staff HR checklist and document expiry reconciliation - 21 December 2026",
    "auditDate": "2026-12-21",
    "recordKind": "inspection",
    "inspectionType": "internal",
    "overallRating": null,
    "notes": "Audit type: Staff File & Recruitment CQC Audit\nOverall rating: [RM to confirm] - left unrated pending the Registered Manager's decision.\n\nScope: Staff HR documents for the active staff, cross-referenced across Zoho, AxisCare and the Replit staff portal HR checklists (Kaili Guo, Navpreet Kaur and leavers excluded).\n\nKey findings:\n- 39 dated records in the expiry tracker (staff_hr_expiries.json): Driving Licence 14, Passport 13, Car Insurance 8, MOT 4. The reconciliation summary counts 37 verified document expiry dates; the tracker also holds later additions (Andrew Parnell driving licence and car insurance, uploaded 21/12/2026).\n- Expired car insurance: Anna Burkill 16/07/2026, Sharon McDonald 20/09/2026, Matthew Lee 20/11/2026.\n- Metin Selvi driving licence (Zoho scan) expired 31/03/2026; AxisCare shows a licence expiring 05/06/2036, renewed card image not on disk.\n- Expiring within 90 days include Gemma Coates passport 21/01/2027, Metin Selvi car insurance 09/02/2027, Matthew Lee MOT 27/01/2027, Anna Burkill MOT 20/02/2027.\n- KLO-31: 171 staff HR documents created on or after 21/12/2026, matching the '171 Clean non-DBS originals'; 0 DBS documents stored; 0 HR items RM-verified; 0 expiry dates recorded in the portal.\n\nActions taken and open: Tracker produced for the HR expiry follow-up. Open: chase renewed car insurance (Anna, Matthew, Sharon), Metin's updated licence, RM verification of HR items, DBS certificate numbers.\n\nKLOE links: S1, W2\nSource pack ref: AUD-2026-10 (verified 2026 pack, added 21/12/2026)."
  }
];

type DbLike = Pick<typeof db, "select" | "insert" | "execute">;

function norm(value: string | null | undefined): string {
  return (value ?? "").trim().toLowerCase();
}

export interface Klo33MaintenanceSummary {
  skipped: boolean;
  insertedResponsiveCare: { ref: string; id: number }[];
  skippedResponsiveCare: { ref: string; reason: string }[];
  insertedAudits: { ref: string; id: number }[];
  skippedAudits: { ref: string; reason: string }[];
}

export async function runKlo33MaintenanceTx(
  tx: DbLike,
  responsiveCareRows: readonly Klo33ResponsiveCareRow[] = KLO33_RESPONSIVE_CARE_ROWS,
  auditRows: readonly Klo33AuditRow[] = KLO33_AUDIT_ROWS,
): Promise<Klo33MaintenanceSummary> {
  await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${KLO33_MAINTENANCE_SEED_KEY}))`);

  const [existingSeed] = await tx
    .select({ key: appDataSeedsTable.key })
    .from(appDataSeedsTable)
    .where(eq(appDataSeedsTable.key, KLO33_MAINTENANCE_SEED_KEY));
  if (existingSeed) {
    return {
      skipped: true,
      insertedResponsiveCare: [],
      skippedResponsiveCare: [],
      insertedAudits: [],
      skippedAudits: [],
    };
  }

  const allKloes = await tx
    .select({ id: kloesTable.id, code: kloesTable.code })
    .from(kloesTable);
  const kloeIdByCode = new Map(allKloes.map((k) => [k.code.trim().toUpperCase(), k.id]));

  const insertedResponsiveCare: { ref: string; id: number }[] = [];
  const skippedResponsiveCare: { ref: string; reason: string }[] = [];

  for (const row of responsiveCareRows) {
    if (norm(row.clientName).includes("bampton")) {
      skippedResponsiveCare.push({ ref: row.ref, reason: "bampton_excluded" });
      continue;
    }

    const [dupBySeed] = await tx
      .select({ id: responsiveCareTable.id })
      .from(responsiveCareTable)
      .where(eq(responsiveCareTable.seedKey, row.seedKey))
      .limit(1);
    if (dupBySeed) {
      skippedResponsiveCare.push({ ref: row.ref, reason: "duplicate_seed_key" });
      continue;
    }

    const [dupByClientDate] = await tx
      .select({ id: responsiveCareTable.id })
      .from(responsiveCareTable)
      .where(
        and(
          sql`lower(btrim(${responsiveCareTable.clientName})) = lower(btrim(${row.clientName}))`,
          eq(responsiveCareTable.identifiedDate, row.identifiedDate),
        ),
      )
      .limit(1);
    if (dupByClientDate) {
      skippedResponsiveCare.push({ ref: row.ref, reason: "duplicate_client_and_date" });
      continue;
    }

    const kloeId = kloeIdByCode.get(row.primaryKloeCode.trim().toUpperCase()) ?? null;

    const [inserted] = await tx
      .insert(responsiveCareTable)
      .values({
        seedKey: row.seedKey,
        clientName: row.clientName,
        identifiedDate: row.identifiedDate,
        requestIdentified: row.requestIdentified,
        raisedBy: row.raisedBy,
        triggerType: row.triggerType,
        actionTaken: row.actionTaken,
        implementedDate: null,
        decisionParticipants: null,
        responseSpeed: null,
        differenceMade: row.differenceMade,
        outcomeDirection: row.outcomeDirection,
        impactAreas: [],
        status: row.status,
        kloeId,
      })
      .returning({ id: responsiveCareTable.id });

    if (inserted) {
      insertedResponsiveCare.push({ ref: row.ref, id: inserted.id });
    }
  }

  const insertedAudits: { ref: string; id: number }[] = [];
  const skippedAudits: { ref: string; reason: string }[] = [];

  for (const row of auditRows) {
    const [dupByTitle] = await tx
      .select({ id: auditsTable.id })
      .from(auditsTable)
      .where(sql`lower(btrim(${auditsTable.title})) = lower(btrim(${row.title}))`)
      .limit(1);
    if (dupByTitle) {
      skippedAudits.push({ ref: row.ref, reason: "duplicate_title" });
      continue;
    }

    const [inserted] = await tx
      .insert(auditsTable)
      .values({
        title: row.title,
        auditDate: row.auditDate,
        recordKind: "inspection",
        inspectionType: "internal",
        overallRating: null,
        notes: row.notes,
        conductedBy: null,
      })
      .returning({ id: auditsTable.id });

    if (inserted) {
      insertedAudits.push({ ref: row.ref, id: inserted.id });
    }
  }

  await tx
    .insert(appDataSeedsTable)
    .values({ key: KLO33_MAINTENANCE_SEED_KEY })
    .onConflictDoNothing();

  return {
    skipped: false,
    insertedResponsiveCare,
    skippedResponsiveCare,
    insertedAudits,
    skippedAudits,
  };
}

export async function runKlo33Maintenance(): Promise<Klo33MaintenanceSummary> {
  const [existingSeed] = await db
    .select({ key: appDataSeedsTable.key })
    .from(appDataSeedsTable)
    .where(eq(appDataSeedsTable.key, KLO33_MAINTENANCE_SEED_KEY));
  if (existingSeed) {
    return {
      skipped: true,
      insertedResponsiveCare: [],
      skippedResponsiveCare: [],
      insertedAudits: [],
      skippedAudits: [],
    };
  }

  const summary = await db.transaction((tx) => runKlo33MaintenanceTx(tx));
  if (!summary.skipped) {
    logger.info(summary, "KLO-33 one-time Responsive Care and Audit Log maintenance committed");
  }
  return summary;
}
