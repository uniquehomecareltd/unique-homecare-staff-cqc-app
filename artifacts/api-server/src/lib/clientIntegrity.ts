export const MONTHLY_AUDIT_TEMPLATE_CHECKS = [
  {
    key: "care-log-completeness",
    section: "Care Logs",
    label: "Care logs are complete for all scheduled visits.",
  },
  {
    key: "care-log-accurate",
    section: "Care Logs",
    label: "Care log entries are accurate, timely, and reflect the care delivered.",
  },
  {
    key: "care-log-outcomes",
    section: "Care Logs",
    label: "Care log notes record changes, outcomes, and escalation where needed.",
  },
  {
    key: "mar-completeness",
    section: "Medication Records",
    label: "Medication administration records (MARs) are complete for the month.",
  },
  {
    key: "mar-signatures",
    section: "Medication Records",
    label: "MAR entries are signed by the administering care professional.",
  },
  {
    key: "mar-exceptions",
    section: "Medication Records",
    label: "Missed, refused, or changed medicines are documented and escalated.",
  },
] as const;

export function normalizeClientName(value: string | null | undefined): string {
  if (!value) return "";
  return value
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function formatUkDate(iso: string | Date | null | undefined): string {
  if (!iso) return "";
  if (iso instanceof Date) {
    const dd = String(iso.getUTCDate()).padStart(2, "0");
    const mm = String(iso.getUTCMonth() + 1).padStart(2, "0");
    return `${dd}/${mm}/${iso.getUTCFullYear()}`;
  }
  const str = String(iso).trim();
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(str);
  if (match) return `${match[3]}/${match[2]}/${match[1]}`;
  const d = new Date(str);
  if (Number.isNaN(d.getTime())) return str;
  const dd = String(d.getUTCDate()).padStart(2, "0");
  const mm = String(d.getUTCMonth() + 1).padStart(2, "0");
  return `${dd}/${mm}/${d.getUTCFullYear()}`;
}

/**
 * Escapes a value for RFC-4180 CSV and neutralises spreadsheet formula injection
 * (cells starting with =, +, -, @, tab, or carriage return).
 */
export function escapeCsvCell(value: unknown): string {
  let str = value === null || value === undefined ? "" : String(value);
  if (/^[=+\-@\t\r]/.test(str)) {
    str = `'${str}`;
  }
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function toCsvRow(cells: unknown[]): string {
  return cells.map(escapeCsvCell).join(",");
}

export interface ProfileSummary {
  id: string;
  name: string;
  preferredName: string | null;
  dateOfBirth: string | null;
  status: string;
}

export interface CareClientSummary {
  id: number;
  reference: string;
  name: string;
  archivedAt?: Date | string | null;
}

export interface ProfileShareLink {
  profileId: string;
  careClientId: number;
}

export interface DuplicateMatch {
  kind: "client_profile" | "care_client";
  id: string | number;
  name: string;
  preferredName: string | null;
  reference: string | null;
  dateOfBirth: string | null;
  status: string | null;
  href: string;
  reason: string;
}

function nameTokens(value: string): Set<string> {
  return new Set(normalizeClientName(value).split(" ").filter((t) => t.length >= 2));
}

function sharesAnyToken(a: string, b: string): boolean {
  const ta = nameTokens(a);
  const tb = nameTokens(b);
  for (const t of ta) {
    if (tb.has(t)) return true;
  }
  return false;
}

export function findPossibleDuplicatesForInput(
  input: {
    name: string;
    preferredName?: string | null;
    dateOfBirth?: string | null;
    excludeProfileId?: string | null;
    excludeCareClientId?: number | null;
  },
  profiles: ProfileSummary[],
  careClients: CareClientSummary[],
): DuplicateMatch[] {
  const normName = normalizeClientName(input.name);
  const normPref = normalizeClientName(input.preferredName);
  const inputDob = input.dateOfBirth ? String(input.dateOfBirth).slice(0, 10) : null;
  const inputNames = new Set([normName, normPref].filter(Boolean));
  const matches: DuplicateMatch[] = [];

  for (const p of profiles) {
    if (p.status === "archived") continue;
    if (input.excludeProfileId && p.id === input.excludeProfileId) continue;

    const pNorm = normalizeClientName(p.name);
    const pPref = normalizeClientName(p.preferredName);
    const nameMatch = Boolean((pNorm && inputNames.has(pNorm)) || (pPref && inputNames.has(pPref)));
    const dobMatch = Boolean(inputDob && p.dateOfBirth && p.dateOfBirth.slice(0, 10) === inputDob);

    if (nameMatch || dobMatch) {
      const reasons: string[] = [];
      if (nameMatch) reasons.push("Matching normalised name");
      if (dobMatch) reasons.push(`Matching date of birth (${formatUkDate(p.dateOfBirth)})`);
      matches.push({
        kind: "client_profile",
        id: p.id,
        name: p.name,
        preferredName: p.preferredName,
        reference: null,
        dateOfBirth: p.dateOfBirth,
        status: p.status,
        href: `/client-profiles/${p.id}`,
        reason: reasons.join(" and "),
      });
    }
  }

  for (const c of careClients) {
    if (input.excludeCareClientId && c.id === input.excludeCareClientId) continue;
    const cNorm = normalizeClientName(c.name);
    if (cNorm && inputNames.has(cNorm)) {
      matches.push({
        kind: "care_client",
        id: c.id,
        name: c.name,
        preferredName: null,
        reference: c.reference,
        dateOfBirth: null,
        status: null,
        href: `/clients/${c.id}`,
        reason: "Matching normalised name in Client Care Plans",
      });
    }
  }

  return matches;
}

export interface DuplicateClientGroup {
  key: string;
  label: string;
  reason: string;
  records: Array<{
    kind: "client_profile" | "care_client";
    id: string | number;
    name: string;
    preferredName: string | null;
    reference: string | null;
    dateOfBirth: string | null;
    status: string | null;
    href: string;
  }>;
}

/**
 * Groups likely duplicate clients across non-archived Client Profiles and Client Care Plans,
 * excluding intentional 1:1 links stored in client_profile_shares.
 */
export function groupPossibleDuplicateClients(
  profiles: ProfileSummary[],
  careClients: CareClientSummary[],
  shares: ProfileShareLink[],
): DuplicateClientGroup[] {
  const activeProfiles = profiles.filter((p) => p.status !== "archived");
  const linkedPairs = new Set(shares.map((s) => `${s.profileId}:${s.careClientId}`));

  type Node = {
    uid: string;
    kind: "client_profile" | "care_client";
    id: string | number;
    name: string;
    preferredName: string | null;
    reference: string | null;
    dateOfBirth: string | null;
    status: string | null;
    href: string;
    normNames: string[];
  };

  const nodes: Node[] = [
    ...activeProfiles.map((p) => ({
      uid: `p:${p.id}`,
      kind: "client_profile" as const,
      id: p.id,
      name: p.name,
      preferredName: p.preferredName,
      reference: null,
      dateOfBirth: p.dateOfBirth,
      status: p.status,
      href: `/client-profiles/${p.id}`,
      normNames: [normalizeClientName(p.name), normalizeClientName(p.preferredName)].filter(Boolean),
    })),
    ...careClients.map((c) => ({
      uid: `c:${c.id}`,
      kind: "care_client" as const,
      id: c.id,
      name: c.name,
      preferredName: null,
      reference: c.reference,
      dateOfBirth: null,
      status: null,
      href: `/clients/${c.id}`,
      normNames: [normalizeClientName(c.name)].filter(Boolean),
    })),
  ];

  // Union-Find to cluster overlapping duplicates cleanly
  const parent = new Map<string, string>(nodes.map((n) => [n.uid, n.uid]));
  const reasonsByPair = new Map<string, string>();
  const find = (x: string): string => {
    const p = parent.get(x)!;
    if (p === x) return x;
    const root = find(p);
    parent.set(x, root);
    return root;
  };
  const union = (a: string, b: string, reason: string) => {
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) parent.set(rb, ra);
    reasonsByPair.set(`${a}|${b}`, reason);
  };

  for (let i = 0; i < nodes.length; i++) {
    for (let j = i + 1; j < nodes.length; j++) {
      const a = nodes[i];
      const b = nodes[j];
      // Ignore intentional 1:1 profile <-> care_client share links
      if (a.kind === "client_profile" && b.kind === "care_client" && linkedPairs.has(`${a.id}:${b.id}`)) {
        continue;
      }
      if (b.kind === "client_profile" && a.kind === "care_client" && linkedPairs.has(`${b.id}:${a.id}`)) {
        continue;
      }

      const sharedName = a.normNames.some((na) => b.normNames.includes(na));
      const sharedDob = Boolean(a.dateOfBirth && b.dateOfBirth && a.dateOfBirth.slice(0, 10) === b.dateOfBirth.slice(0, 10));

      if (sharedName && sharedDob) {
        union(a.uid, b.uid, `Matching normalised name and date of birth (${formatUkDate(a.dateOfBirth)})`);
      } else if (sharedName) {
        union(a.uid, b.uid, "Matching normalised name (unlinked)");
      } else if (sharedDob && sharesAnyToken(a.name, b.name)) {
        union(a.uid, b.uid, `Matching date of birth (${formatUkDate(a.dateOfBirth)}) and shared name`);
      }
    }
  }

  const buckets = new Map<string, Node[]>();
  for (const node of nodes) {
    const root = find(node.uid);
    const list = buckets.get(root) ?? [];
    list.push(node);
    buckets.set(root, list);
  }

  const groups: DuplicateClientGroup[] = [];
  for (const [root, members] of buckets.entries()) {
    if (members.length < 2) continue;
    const memberUids = new Set(members.map((m) => m.uid));
    const groupReasons = new Set<string>();
    for (const [pair, reason] of reasonsByPair.entries()) {
      const [u1, u2] = pair.split("|");
      if (memberUids.has(u1) && memberUids.has(u2)) groupReasons.add(reason);
    }
    groups.push({
      key: root,
      label: members[0].name,
      reason: Array.from(groupReasons).join("; ") || "Possible duplicate client",
      records: members.map((m) => ({
        kind: m.kind,
        id: m.id,
        name: m.name,
        preferredName: m.preferredName,
        reference: m.reference,
        dateOfBirth: m.dateOfBirth,
        status: m.status,
        href: m.href,
      })),
    });
  }

  return groups.sort((a, b) => a.label.localeCompare(b.label, "en-GB"));
}

export interface RosterClient {
  key: string;
  name: string;
  preferredName: string | null;
  reference: string | null;
  profileId: string | null;
  profileStatus: string | null;
  careClientId: number | null;
  source: "linked" | "profile_only" | "care_plan_only";
  href: string;
  matchKeys: string[];
}

/**
 * Reconciles active clients across Client Profiles (clients, status !== 'archived')
 * and active Client Care Plans (care_clients, archivedAt == null) using client_profile_shares.
 * - Archived care clients (leavers) are excluded from the active roster; non-archived profiles
 *   linked to an archived care client remain in the roster as profile_only.
 * - Linked pairs are merged into one active roster entry.
 * - Unlinked care_clients whose normalised name matches an archived Client Profile are excluded.
 * - Unlinked care_clients whose normalised name matches a non-archived Client Profile are merged
 *   into that profile entry so the same person is not double-counted in coverage denominators.
 */
export function buildActiveClientRoster(
  profiles: ProfileSummary[],
  careClients: CareClientSummary[],
  shares: ProfileShareLink[],
): RosterClient[] {
  const activeCareClients = careClients.filter((c) => !c.archivedAt);
  const archivedNames = new Set(
    profiles
      .filter((p) => p.status === "archived")
      .flatMap((p) => [normalizeClientName(p.name), normalizeClientName(p.preferredName)])
      .filter(Boolean),
  );
  const shareByProfile = new Map<string, number>();
  for (const s of shares) {
    shareByProfile.set(s.profileId, s.careClientId);
  }
  const careById = new Map(activeCareClients.map((c) => [c.id, c]));

  const roster: RosterClient[] = [];
  const profileByNormName = new Map<string, RosterClient>();
  const consumedCareIds = new Set<number>();

  for (const p of profiles) {
    if (p.status === "archived") continue;
    const linkedCareId = shareByProfile.get(p.id) ?? null;
    const linkedCare = linkedCareId ? careById.get(linkedCareId) ?? null : null;
    if (linkedCare) consumedCareIds.add(linkedCare.id);

    const matchKeys = Array.from(
      new Set(
        [
          normalizeClientName(p.name),
          normalizeClientName(p.preferredName),
          normalizeClientName(linkedCare?.name),
          normalizeClientName(linkedCare?.reference),
        ].filter(Boolean),
      ),
    );

    const entry: RosterClient = {
      key: `profile:${p.id}`,
      name: p.name,
      preferredName: p.preferredName,
      reference: linkedCare?.reference ?? null,
      profileId: p.id,
      profileStatus: p.status,
      careClientId: linkedCare?.id ?? null,
      source: linkedCare ? "linked" : "profile_only",
      href: `/client-profiles/${p.id}`,
      matchKeys,
    };
    roster.push(entry);
    const norm = normalizeClientName(p.name);
    if (norm && !profileByNormName.has(norm)) profileByNormName.set(norm, entry);
  }

  for (const c of activeCareClients) {
    if (consumedCareIds.has(c.id)) continue;
    const norm = normalizeClientName(c.name);
    if (norm && archivedNames.has(norm)) continue;

    // If an unlinked care_client has the exact same normalised name as an active profile, attach reference/id rather than double-counting.
    const existing = norm ? profileByNormName.get(norm) : undefined;
    if (existing && existing.careClientId === null) {
      existing.careClientId = c.id;
      existing.reference = c.reference;
      existing.source = "linked";
      const refNorm = normalizeClientName(c.reference);
      if (refNorm && !existing.matchKeys.includes(refNorm)) existing.matchKeys.push(refNorm);
      continue;
    }

    roster.push({
      key: `care:${c.id}`,
      name: c.name,
      preferredName: null,
      reference: c.reference,
      profileId: null,
      profileStatus: null,
      careClientId: c.id,
      source: "care_plan_only",
      href: `/clients/${c.id}`,
      matchKeys: Array.from(new Set([norm, normalizeClientName(c.reference)].filter(Boolean))),
    });
  }

  return roster.sort((a, b) => a.name.localeCompare(b.name, "en-GB"));
}

export interface MonthlyAuditRowSummary {
  id: number;
  clientName: string;
  clientIdentifier: string | null;
  month: string;
  status: string;
  signedOffAt: Date | string | null;
  signedOffByName: string | null;
}

export interface RosterAuditEntry {
  key: string;
  clientName: string;
  reference: string | null;
  source: RosterClient["source"];
  href: string;
  auditId: number | null;
  auditStatus: string | null;
  signedOffAt: string | null;
  signedOffByName: string | null;
  matchedBy?: "exact" | "variant";
  matchedAuditName?: string | null;
}

export interface MonthCoverageSummary {
  month: string;
  activeClientCount: number;
  auditedCount: number;
  signedOffCount: number;
  inProgressCount: number;
  draftCount: number;
  notAuditedCount: number;
  signedOff: RosterAuditEntry[];
  inProgress: RosterAuditEntry[];
  notAudited: RosterAuditEntry[];
  unmatchedAudits: Array<{
    id: number;
    clientName: string;
    clientIdentifier: string | null;
    status: string;
  }>;
}

interface ParsedVariantName {
  given: string;
  middle: string | null;
  surname: string;
}

// Disjoint common English given-name alias groups. Keep groups strictly separate (e.g. do not merge margaret with margot).
const GIVEN_NAME_ALIAS_GROUPS: ReadonlyArray<ReadonlyArray<string>> = [
  ["patricia", "pat", "patty", "pattie", "tricia", "trish"],
  ["anthony", "tony", "ant"],
  ["kathleen", "katherine", "kathryn", "catherine", "kath", "kathy", "kathie", "kate", "katie"],
  ["robert", "bob", "bobby", "rob", "robbie"],
  ["william", "bill", "billy", "will", "willie", "liam"],
  ["margaret", "maggie", "maggy", "meg", "peggy", "peggie", "marge"],
  ["raymond", "ray"],
  ["elizabeth", "liz", "lizzie", "beth", "betty"],
  ["christopher", "chris"],
  ["richard", "rick", "ricky", "rich", "dick"],
  ["michael", "mike", "mick", "mickey"],
  ["edward", "ed", "eddie", "ted", "teddy"],
  ["thomas", "tom", "tommy"],
  ["james", "jim", "jimmy", "jamie"],
  ["joseph", "joe", "joey"],
  ["david", "dave", "davey"],
  ["stephen", "steven", "steve"],
  ["peter", "pete"],
  ["andrew", "andy"],
  ["susan", "sue", "susie", "suzy"],
  ["deborah", "debbie", "deb"],
  ["barbara", "barb", "babs"],
  ["dorothy", "dot", "dotty", "dottie"],
  ["jonathan", "johnathan", "jon", "jonny"],
];

const GIVEN_NAME_GROUP_BY_TOKEN = new Map<string, number>();
GIVEN_NAME_ALIAS_GROUPS.forEach((group, idx) => {
  for (const token of group) {
    GIVEN_NAME_GROUP_BY_TOKEN.set(token, idx);
  }
});

function isJointHouseholdName(raw: string, tokens: string[]): boolean {
  return raw.includes("&") || tokens.includes("and");
}

function parseVariantName(raw: string | null | undefined): ParsedVariantName | null {
  if (!raw) return null;
  const norm = normalizeClientName(raw);
  if (!norm) return null;
  const tokens = norm.split(" ").filter(Boolean);
  if (isJointHouseholdName(raw, tokens)) return null;
  if (tokens.length === 2) {
    return { given: tokens[0], middle: null, surname: tokens[1] };
  }
  if (tokens.length === 3) {
    return { given: tokens[0], middle: tokens[1], surname: tokens[2] };
  }
  return null;
}

function givenNamesMatch(a: string, b: string): boolean {
  if (a === b) return true;
  const ga = GIVEN_NAME_GROUP_BY_TOKEN.get(a);
  const gb = GIVEN_NAME_GROUP_BY_TOKEN.get(b);
  return ga !== undefined && ga === gb;
}

function middleNamesCompatible(a: string | null, b: string | null): boolean {
  if (!a || !b) return true;
  if (a === b) return true;
  if (a.length === 1 && b.startsWith(a)) return true;
  if (b.length === 1 && a.startsWith(b)) return true;
  return false;
}

function rosterVariantCandidates(client: RosterClient): ParsedVariantName[] {
  const parsedName = parseVariantName(client.name);
  if (!parsedName) return [];
  const candidates: ParsedVariantName[] = [parsedName];

  if (client.preferredName && !client.preferredName.includes("&")) {
    const prefNorm = normalizeClientName(client.preferredName);
    const prefTokens = prefNorm ? prefNorm.split(" ").filter(Boolean) : [];
    if (prefTokens.length === 1 && prefTokens[0] !== "and") {
      candidates.push({
        given: prefTokens[0],
        middle: parsedName.middle,
        surname: parsedName.surname,
      });
    }
  }
  return candidates;
}

export function computeMonthlyAuditCoverage(
  month: string,
  roster: RosterClient[],
  monthAudits: MonthlyAuditRowSummary[],
): MonthCoverageSummary {
  const matchedAuditIds = new Set<number>();
  const matchedByClientKey = new Map<string, { audit: MonthlyAuditRowSummary; matchedBy: "exact" | "variant" }>();

  // Pass 1: exact normalised match of audit clientName or clientIdentifier against client.matchKeys (greedy roster order).
  for (const client of roster) {
    const match = monthAudits.find((a) => {
      if (matchedAuditIds.has(a.id)) return false;
      const aName = normalizeClientName(a.clientName);
      const aIdent = normalizeClientName(a.clientIdentifier);
      return (aName && client.matchKeys.includes(aName)) || (aIdent && client.matchKeys.includes(aIdent));
    });
    if (match) {
      matchedAuditIds.add(match.id);
      matchedByClientKey.set(client.key, { audit: match, matchedBy: "exact" });
    }
  }

  // Pass 2: safe 1-to-1 name-variant matching for remaining unmatched roster clients and audits.
  const unmatchedClients = roster.filter((c) => !matchedByClientKey.has(c.key));
  const remainingAudits = monthAudits.filter((a) => !matchedAuditIds.has(a.id));

  const clientCandidates = new Map<string, ParsedVariantName[]>();
  for (const client of unmatchedClients) {
    const candidates = rosterVariantCandidates(client);
    if (candidates.length > 0) clientCandidates.set(client.key, candidates);
  }

  const auditsByClientKey = new Map<string, MonthlyAuditRowSummary[]>();
  const clientsByAuditId = new Map<number, RosterClient[]>();

  for (const audit of remainingAudits) {
    const parsedAudit = parseVariantName(audit.clientName);
    if (!parsedAudit) continue;
    for (const client of unmatchedClients) {
      const candidates = clientCandidates.get(client.key);
      if (!candidates) continue;
      const matches = candidates.some(
        (cand) =>
          cand.surname === parsedAudit.surname &&
          givenNamesMatch(cand.given, parsedAudit.given) &&
          middleNamesCompatible(cand.middle, parsedAudit.middle),
      );
      if (matches) {
        const aList = auditsByClientKey.get(client.key) ?? [];
        aList.push(audit);
        auditsByClientKey.set(client.key, aList);

        const cList = clientsByAuditId.get(audit.id) ?? [];
        cList.push(client);
        clientsByAuditId.set(audit.id, cList);
      }
    }
  }

  for (const [clientKey, matchedAudits] of auditsByClientKey.entries()) {
    if (matchedAudits.length !== 1) continue;
    const audit = matchedAudits[0];
    const matchedClients = clientsByAuditId.get(audit.id) ?? [];
    if (matchedClients.length !== 1) continue;
    matchedAuditIds.add(audit.id);
    matchedByClientKey.set(clientKey, { audit, matchedBy: "variant" });
  }

  const signedOff: RosterAuditEntry[] = [];
  const inProgress: RosterAuditEntry[] = [];
  const notAudited: RosterAuditEntry[] = [];
  let draftCount = 0;

  for (const client of roster) {
    const matched = matchedByClientKey.get(client.key);
    if (!matched) {
      notAudited.push({
        key: client.key,
        clientName: client.name,
        reference: client.reference,
        source: client.source,
        href: client.href,
        auditId: null,
        auditStatus: null,
        signedOffAt: null,
        signedOffByName: null,
      });
      continue;
    }

    const { audit: match, matchedBy } = matched;
    const entry: RosterAuditEntry = {
      key: client.key,
      clientName: client.name,
      reference: client.reference,
      source: client.source,
      href: client.href,
      auditId: match.id,
      auditStatus: match.status,
      signedOffAt: match.signedOffAt instanceof Date ? match.signedOffAt.toISOString() : match.signedOffAt,
      signedOffByName: match.signedOffByName,
      matchedBy,
      matchedAuditName: match.clientName,
    };

    if (match.status === "completed") {
      signedOff.push(entry);
    } else {
      if (match.status === "draft") draftCount++;
      inProgress.push(entry);
    }
  }

  const unmatchedAudits = monthAudits
    .filter((a) => !matchedAuditIds.has(a.id))
    .map((a) => ({
      id: a.id,
      clientName: a.clientName,
      clientIdentifier: a.clientIdentifier,
      status: a.status,
    }));

  return {
    month,
    activeClientCount: roster.length,
    auditedCount: signedOff.length + inProgress.length,
    signedOffCount: signedOff.length,
    inProgressCount: inProgress.length,
    draftCount,
    notAuditedCount: notAudited.length,
    signedOff,
    inProgress,
    notAudited,
    unmatchedAudits,
  };
}
