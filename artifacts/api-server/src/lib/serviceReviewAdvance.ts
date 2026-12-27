import { randomUUID } from "node:crypto";
import { and, asc, eq, inArray, isNull, sql } from "drizzle-orm";
import { db, serviceReviewsTable, usersTable, type ServiceFinding, type ServiceReviewNode } from "@workspace/db";
import { packServicePieces, serviceBaseRef, serviceSnapshot, SERVICE_CONSENT_VERSION, type ServiceBatch } from "./serviceReview";
import { extractionInstruction, initialNodes, reduceServiceNotes, serviceCompare,
  SERVICE_MAX_ATTEMPTS, SERVICE_MAX_BATCHES, SERVICE_RETRY_COOLDOWN_MS, SERVICE_PASS_CHARS,
  SERVICE_SYNTHESIS_CHARS, synthesisInstruction, synthesisPlan } from "./serviceReviewModel";
import { logger } from "./logger";

export const emptyServiceProgress = { cursor: 0, intermediate: [], synthesisNodes: null,
  synthesisPasses: 0, stepAttempts: 0, retryAvailableAt: null, findings: [], included: [], completedAt: null };

type ReviewRow = typeof serviceReviewsTable.$inferSelect;
type Snapshot = Awaited<ReturnType<typeof serviceSnapshot>>;
type IncludedEntry = { ref: string; hash: string; label: string; href: string };

export function planServiceProgress(
  review: Pick<ReviewRow, "fingerprint" | "status" | "cursor" | "intermediate" | "included" | "synthesisNodes" | "synthesisPasses"> | undefined,
  snapshot: Snapshot,
): {
  same: boolean;
  preservedIncluded: IncludedEntry[];
  preservedIntermediate: ServiceFinding[];
  preservedCursor: number;
  preservedSynthesisNodes: ServiceReviewNode[] | null;
  preservedSynthesisPasses: number;
  remainingBatches: ServiceBatch[];
  evidenceCompleted: number;
  evidencePasses: number;
} {
  if (!review) {
    return {
      same: false,
      preservedIncluded: [],
      preservedIntermediate: [],
      preservedCursor: 0,
      preservedSynthesisNodes: null,
      preservedSynthesisPasses: 0,
      remainingBatches: snapshot.batches,
      evidenceCompleted: 0,
      evidencePasses: snapshot.batches.length,
    };
  }

  const same = review.fingerprint === snapshot.fingerprint;
  if (same && review.status === "ready") {
    return {
      same: true,
      preservedIncluded: review.included,
      preservedIntermediate: review.intermediate,
      preservedCursor: review.cursor,
      preservedSynthesisNodes: review.synthesisNodes,
      preservedSynthesisPasses: review.synthesisPasses,
      remainingBatches: [],
      evidenceCompleted: review.cursor,
      evidencePasses: review.cursor,
    };
  }

  // Upgrade compatibility: an in-progress row saved before fragment tracking
  // has cursor > 0 and included = [] for the exact same fingerprint.
  let savedIncluded = review.included;
  if (same && review.cursor > 0 && savedIncluded.length === 0 && snapshot.batches.length > 0) {
    savedIncluded = snapshot.batches.slice(0, review.cursor).flatMap(batch =>
      batch.items.map(item => ({ ref: item.key, hash: item.hash, label: item.label, href: item.href })));
  }

  const savedByRef = new Map<string, string>();
  for (const item of savedIncluded) {
    savedByRef.set(item.ref, item.hash);
  }

  const preservedIncluded: IncludedEntry[] = [];
  const coveredKeys = new Set<string>();
  const validBaseRefs = new Set<string>();

  for (const piece of snapshot.pieces) {
    const matchedHash = savedByRef.get(piece.key) ?? savedByRef.get(piece.ref);
    if (matchedHash && matchedHash === piece.hash) {
      coveredKeys.add(piece.key);
      validBaseRefs.add(piece.ref);
      preservedIncluded.push({ ref: piece.key, hash: piece.hash, label: piece.label, href: piece.href });
    }
  }

  const preservedIntermediate = same
    ? review.intermediate
    : review.intermediate.filter(finding =>
        finding.sourceRefs.length > 0 &&
        finding.sourceRefs.every(ref => validBaseRefs.has(serviceBaseRef(ref))));

  const preservedCursor = same
    ? review.cursor
    : preservedIncluded.length > 0
      ? Math.max(1, review.cursor)
      : 0;

  const remainingPieces = snapshot.pieces.filter(piece => !coveredKeys.has(piece.key));
  const remainingBatches = remainingPieces.length > 0 ? packServicePieces(remainingPieces) : [];

  return {
    same,
    preservedIncluded,
    preservedIntermediate,
    preservedCursor,
    preservedSynthesisNodes: same ? review.synthesisNodes : null,
    preservedSynthesisPasses: same ? review.synthesisPasses : 0,
    remainingBatches,
    evidenceCompleted: preservedCursor,
    evidencePasses: preservedCursor + remainingBatches.length,
  };
}

let backgroundWorkerEnabled = false;
let activeBackgroundRun: Promise<void> | null = null;
let backgroundInterval: ReturnType<typeof setInterval> | null = null;

export function isServiceReviewBackgroundEnabled() {
  return backgroundWorkerEnabled;
}

export function startServiceReviewBackgroundWorker() {
  backgroundWorkerEnabled = true;
  if (!backgroundInterval) {
    backgroundInterval = setInterval(() => {
      kickServiceReviewWorker();
    }, 15_000);
    backgroundInterval.unref();
  }
  kickServiceReviewWorker();
}

export function stopServiceReviewBackgroundWorker() {
  backgroundWorkerEnabled = false;
  if (backgroundInterval) {
    clearInterval(backgroundInterval);
    backgroundInterval = null;
  }
}

export function kickServiceReviewWorker(requesterId?: string): Promise<void> | null {
  if (!backgroundWorkerEnabled) return null;
  if (activeBackgroundRun) return activeBackgroundRun;
  activeBackgroundRun = runServiceReviewLoop(requesterId)
    .catch(err => {
      logger.error({ err }, "Background whole-service review loop failed");
    })
    .finally(() => {
      activeBackgroundRun = null;
    });
  return activeBackgroundRun;
}

async function runServiceReviewLoop(initialRequesterId?: string) {
  for (let steps = 0; steps < SERVICE_MAX_BATCHES + 64; steps++) {
    if (!backgroundWorkerEnabled) return;
    const [settings] = await db.select().from(serviceReviewsTable).where(eq(serviceReviewsTable.id, 1));
    if (!settings?.enabled || settings.consentVersion !== SERVICE_CONSENT_VERSION) return;
    if (settings.leaseToken && settings.leaseUntil && settings.leaseUntil > new Date()) return;
    if (settings.status === "failed" && !settings.leaseToken) return;
    const requesterId = initialRequesterId ?? settings.acknowledgedBy;
    if (!requesterId) return;
    if (settings.status === "ready") {
      const snapshot = await serviceSnapshot().catch(() => null);
      if (!snapshot || snapshot.fingerprint === settings.fingerprint) return;
    }
    const progressed = await advanceServiceReview(requesterId);
    if (!progressed) return;
    const [after] = await db.select({ status: serviceReviewsTable.status, enabled: serviceReviewsTable.enabled })
      .from(serviceReviewsTable).where(eq(serviceReviewsTable.id, 1));
    if (!after?.enabled || after.status !== "pending") return;
    await new Promise(resolve => setTimeout(resolve, 50));
  }
}

export async function advanceServiceReview(requesterId: string): Promise<boolean> {
  const [settings] = await db.select().from(serviceReviewsTable).where(eq(serviceReviewsTable.id, 1));
  if (!settings?.enabled || settings.consentVersion !== SERVICE_CONSENT_VERSION) return false;
  // A lease is admission, not proof a provider call did not happen. Never steal it.
  if (settings.leaseToken) {
    if (!settings.leaseUntil || settings.leaseUntil <= new Date())
      await db.update(serviceReviewsTable).set({ status: "failed",
        error: "The previous AI pass was interrupted; its outcome is unknown. Explicit retry is required. Saved passes are retained." })
        .where(and(eq(serviceReviewsTable.id, 1), eq(serviceReviewsTable.leaseToken, settings.leaseToken),
          eq(serviceReviewsTable.version, settings.version)));
    return false;
  }
  const snapshot = await serviceSnapshot();
  const same = settings.fingerprint === snapshot.fingerprint;
  if (same && (settings.status === "ready" || settings.status === "failed")) return false;
  if (snapshot.error) {
    await db.update(serviceReviewsTable).set({ status: "failed", error: snapshot.error,
      fingerprint: snapshot.fingerprint, ...(!same ? emptyServiceProgress : {}) })
      .where(and(eq(serviceReviewsTable.id, 1), eq(serviceReviewsTable.version, settings.version),
        isNull(serviceReviewsTable.leaseToken)));
    return false;
  }
  const plan = planServiceProgress(settings, snapshot);
  const token = randomUUID();
  const stepAttempts = same ? settings.stepAttempts + 1 : 1;
  const leaseUntil = new Date(Date.now() + 120_000);
  const preservePatch = same ? {} : {
    cursor: plan.preservedCursor,
    intermediate: plan.preservedIntermediate,
    included: plan.preservedIncluded,
    synthesisNodes: null,
    synthesisPasses: 0,
    findings: [],
    completedAt: null,
  };
  // Increment version on admission too: a poll that read the old checkpoint
  // cannot claim a second call after the first worker has already released it.
  const [claimed] = await db.update(serviceReviewsTable)
    .set({ ...preservePatch, fingerprint: snapshot.fingerprint,
      status: "running", version: settings.version + 1, leaseToken: token,
      stepAttempts, leaseUntil,
      // Persist a conservative deadline before the uncertain provider call so a
      // dead worker cannot leave an exhausted step permanently locked.
      retryAvailableAt: stepAttempts >= SERVICE_MAX_ATTEMPTS
        ? new Date(leaseUntil.getTime() + SERVICE_RETRY_COOLDOWN_MS) : null })
    .where(and(eq(serviceReviewsTable.id, 1), eq(serviceReviewsTable.version, settings.version),
      isNull(serviceReviewsTable.leaseToken),
      sql`${same ? settings.stepAttempts : 0} < ${SERVICE_MAX_ATTEMPTS}`))
    .returning();
  if (!claimed) return false;
  const owned = and(eq(serviceReviewsTable.id, 1), eq(serviceReviewsTable.leaseToken, token),
    eq(serviceReviewsTable.version, claimed.version), eq(serviceReviewsTable.enabled, 1),
    eq(serviceReviewsTable.consentVersion, SERVICE_CONSENT_VERSION));
  try {
    const actorIds = [...new Set([requesterId, claimed.acknowledgedBy!])];
    const actors = await db.select({ role: usersTable.role }).from(usersTable)
      .where(inArray(usersTable.id, actorIds));
    const [before] = await db.select().from(serviceReviewsTable).where(owned);
    if (!before || actors.length !== actorIds.length || actors.some(a => a.role !== "admin"))
      throw new Error("Authorising manager no longer has authority. Renew consent before reviewing.");
    let patch: Partial<typeof serviceReviewsTable.$inferInsert>;
    if (plan.remainingBatches.length > 0) {
      const batch = plan.remainingBatches[0];
      const findings = await serviceCompare(batch.text, batch.refs, new Set(), extractionInstruction, SERVICE_PASS_CHARS);
      const nextIncluded = [
        ...claimed.included,
        ...batch.items.map(item => ({ ref: item.key, hash: item.hash, label: item.label, href: item.href })),
      ];
      const nextIntermediate = [...claimed.intermediate, ...findings];
      const nextCursor = claimed.cursor + 1;
      const latest = await serviceSnapshot();
      if (latest.fingerprint === snapshot.fingerprint) {
        patch = { cursor: nextCursor, intermediate: nextIntermediate, included: nextIncluded };
      } else {
        const latestHashes = new Map(latest.inventory.map(item => [item.ref, item.hash]));
        const batchStillValid = batch.items.every(item => latestHashes.get(item.ref) === item.hash);
        if (!batchStillValid)
          throw new Error("Evidence changed during this pass. No stale findings were saved.");
        const updatedPlan = planServiceProgress({
          ...claimed,
          fingerprint: snapshot.fingerprint,
          cursor: nextCursor,
          intermediate: nextIntermediate,
          included: nextIncluded,
        }, latest);
        patch = {
          fingerprint: latest.fingerprint,
          cursor: updatedPlan.preservedCursor,
          intermediate: updatedPlan.preservedIntermediate,
          included: updatedPlan.preservedIncluded,
          synthesisNodes: null,
          synthesisPasses: 0,
        };
      }
    } else {
      const nodes = claimed.synthesisNodes ?? initialNodes(claimed.intermediate);
      const sPlan = synthesisPlan(claimed.intermediate, nodes, snapshot.criteria, snapshot.inventory);
      if (sPlan.kind === "reduce") {
        const node = await reduceServiceNotes(sPlan);
        const latest = await serviceSnapshot();
        if (latest.fingerprint !== snapshot.fingerprint) {
          const updatedPlan = planServiceProgress(claimed, latest);
          patch = {
            fingerprint: latest.fingerprint,
            cursor: updatedPlan.preservedCursor,
            intermediate: updatedPlan.preservedIntermediate,
            included: updatedPlan.preservedIncluded,
            synthesisNodes: null,
            synthesisPasses: 0,
          };
        } else {
          patch = { synthesisNodes: [node, ...nodes.slice(sPlan.selected.length)],
            synthesisPasses: claimed.synthesisPasses + 1 };
        }
      } else {
        const findings = await serviceCompare(sPlan.text, sPlan.refs, sPlan.questions, synthesisInstruction, SERVICE_SYNTHESIS_CHARS);
        const latest = await serviceSnapshot();
        if (latest.fingerprint !== snapshot.fingerprint) {
          const updatedPlan = planServiceProgress(claimed, latest);
          patch = {
            fingerprint: latest.fingerprint,
            cursor: updatedPlan.preservedCursor,
            intermediate: updatedPlan.preservedIntermediate,
            included: updatedPlan.preservedIncluded,
            synthesisNodes: null,
            synthesisPasses: 0,
          };
        } else {
          patch = { status: "ready", findings, included: snapshot.inventory, completedAt: new Date(),
            synthesisPasses: claimed.synthesisPasses + 1 };
        }
      }
    }
    // Serialize authority revocation with the final write, rather than checking
    // only the settings row (a demoted consent owner must not publish results).
    await db.transaction(async tx => {
      const actors = await tx.select({ role: usersTable.role }).from(usersTable)
        .where(inArray(usersTable.id, actorIds)).orderBy(asc(usersTable.id)).for("update");
      if (actors.length !== actorIds.length || actors.some(a => a.role !== "admin"))
        throw new Error("Manager authority was revoked during the AI pass. No output saved.");
      await tx.update(serviceReviewsTable).set({ status: "pending", ...patch, error: null,
        stepAttempts: 0, retryAvailableAt: null, leaseToken: null, leaseUntil: null }).where(owned);
    });
    return true;
  } catch (e) {
    if ((e as { code?: string }).code === "AI_DISABLED") {
      await db.update(serviceReviewsTable).set({ status: "pending", error: null,
        leaseToken: null, leaseUntil: null }).where(owned);
      return false;
    }
    await db.update(serviceReviewsTable).set({ status: "failed", error: (e as Error).message,
      retryAvailableAt: claimed.stepAttempts >= SERVICE_MAX_ATTEMPTS
        ? new Date(Date.now() + SERVICE_RETRY_COOLDOWN_MS) : null,
      leaseToken: null, leaseUntil: null }).where(owned);
    return true;
  }
}