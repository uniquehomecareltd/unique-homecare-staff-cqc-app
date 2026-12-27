import { Router, type IRouter, type Request, type Response, type NextFunction } from "express";
import healthRouter from "./health";
import authRouter from "./auth";
import domainsRouter from "./domains";
import kloesRouter from "./kloes";
import evidenceRouter from "./evidence";
import actionsRouter from "./actions";
import actionProposalsRouter from "./action-proposals";
import auditsRouter from "./audits";
import auditDraftsRouter from "./audit-drafts";
import monthlyAuditsRouter from "./monthly-audits";
import dashboardRouter from "./dashboard";
import storageRouter from "./storage";
import documentsRouter from "./documents";
import questionnairesRouter from "./questionnaires";
import staffSurveysRouter from "./staff-surveys";
import familySurveysRouter from "./family-surveys";
import feedbackRouter from "./feedback";
import improvementsRouter from "./improvements";
import responsiveCareRouter from "./responsive-care";
import visitSpotChecksRouter from "./visit-spot-checks";
import narrativeAssistRouter from "./narrative-assist";
import clientsRouter from "./clients";
import clientFormsRouter from "./client-forms";
import clientFormPublicRouter from "./client-form-public";
import clientProfilesRouter from "./client-profiles";
import clientProfileSharingRouter from "./client-profile-sharing";
import clientCrossCheckRouter from "./client-cross-check";
import serviceReviewRouter from "./service-review";
import staffHealthRouter from "./staff-health";
import personnelRouter from "./personnel";
import personnelFilesRouter from "./personnel-files";
import personnelSigningRouter from "./personnel-signing";
import safeguardingRouter from "./safeguarding";
import portalEmailRouter from "./portal-email";
import dataReviewRouter from "./data-review";
import managerReadinessRouter from "./manager-readiness";
import klo93FeaturesRouter from "./klo93-features"; // KLO93
import replitImportRouter from "./replit-import";

const router: IRouter = Router();

// Always public
router.use(healthRouter);

// Auth routes — setup, login, logout, invite verification are public;
// invite creation and staff list are protected inside the handler itself.
router.use(authRouter);
router.use(replitImportRouter);
// These narrowly named routes authenticate staff or their own scoped applicant/
// referee token; no applicant is admitted as a normal staff session.
router.use(personnelRouter);
router.use(personnelFilesRouter);
router.use(personnelSigningRouter);

// Access is checked by the handler: live session OR a validated public survey link.
router.use(narrativeAssistRouter);

// Fill-in-and-sign links for one client form; the token is the only credential.
router.use(clientFormPublicRouter);

// Dispatch only the token response endpoints before unrelated manager-only
// routers. Passing the global auth guard alone is not enough: a later router's
// router-wide guard would otherwise reject valid public links.
router.use((req: Request, res: Response, next: NextFunction) => {
  if (req.method === "GET" || req.method === "POST") {
    if (/^\/staff-surveys\/respond\/[^/]+$/.test(req.path)) {
      staffSurveysRouter(req, res, next);
      return;
    }
    if (/^\/family-surveys\/respond\/[^/]+$/.test(req.path)) {
      familySurveysRouter(req, res, next);
      return;
    }
  }
  if (
    (req.method === "GET" && /^\/questionnaires\/public\/[^/]+$/.test(req.path)) ||
    (req.method === "PUT" && /^\/questionnaires\/public\/[^/]+\/answers$/.test(req.path))
  ) {
    questionnairesRouter(req, res, next);
    return;
  }
  next();
});

// All remaining endpoints still require a logged-in user.
router.use((req: Request, res: Response, next: NextFunction) => {
  if (!req.isAuthenticated()) {
    res.status(401).json({ error: "Unauthorized" });
    return;
  }
  next();
});

router.use(staffHealthRouter);
// Staff may report; manager-only reads are enforced in each handler.
router.use(safeguardingRouter);
router.use(portalEmailRouter);
router.use(domainsRouter);
router.use(kloesRouter);
router.use(evidenceRouter);
router.use(actionsRouter);
router.use(actionProposalsRouter);
router.use(dataReviewRouter);
router.use(managerReadinessRouter);
router.use(auditsRouter);
router.use(auditDraftsRouter);
router.use(visitSpotChecksRouter);
// Mount scoped client routes before manager-only routers with router-wide middleware.
router.use(clientFormsRouter);
router.use(clientsRouter);
router.use(clientProfileSharingRouter);
router.use(clientCrossCheckRouter);
router.use(serviceReviewRouter);
router.use(clientProfilesRouter);
router.use(monthlyAuditsRouter);
router.use(dashboardRouter);
router.use(storageRouter);
router.use(documentsRouter);
router.use(questionnairesRouter);
router.use(staffSurveysRouter);
router.use(familySurveysRouter);
router.use(feedbackRouter);
router.use(improvementsRouter);
router.use(responsiveCareRouter);

router.use(klo93FeaturesRouter); // KLO93

export default router;
