import { Router, type IRouter } from "express";
import healthRouter from "./health";
import meRouter from "./me";
import usersRouter from "./users";
import platformCredentialsRouter from "./platformCredentials";
import connectionsRouter from "./connections";
import websitesRouter from "./websites";
import portfolioRouter from "./portfolio";
import discoveriesRouter from "./discoveries";
import syncRouter from "./sync";
import aiRouter from "./ai";
import postsRouter from "./posts";
import mediaRouter from "./media";
import auditLogsRouter from "./auditLogs";
import dataSourcesRouter from "./dataSources";
import connectedAppsRouter from "./connectedApps";
import { oauthApiRouter } from "./oauth";

const router: IRouter = Router();

router.use(healthRouter);
router.use(meRouter);
router.use(usersRouter);
router.use(platformCredentialsRouter);
router.use(connectionsRouter);
router.use(websitesRouter);
router.use(portfolioRouter);
router.use(discoveriesRouter);
router.use(syncRouter);
router.use(aiRouter);
router.use(postsRouter);
router.use(mediaRouter);
router.use(auditLogsRouter);
router.use(dataSourcesRouter);
router.use(connectedAppsRouter);
router.use(oauthApiRouter);

export default router;
