import express, { type Express } from "express";
import compression from "compression";
import cors from "cors";
import pinoHttp from "pino-http";
import { clerkMiddleware } from "@clerk/express";
import { publishableKeyFromHost } from "@clerk/shared/keys";
import {
  CLERK_PROXY_PATH,
  clerkProxyMiddleware,
  getClerkProxyHost,
} from "./middlewares/clerkProxyMiddleware";
import router from "./routes";
import { oauthPublicRouter } from "./routes/oauth";
import { handleMcpRequest } from "./lib/mcp/handler";
import { logger } from "./lib/logger";

const app: Express = express();

app.use(
  pinoHttp({
    logger,
    serializers: {
      req(req) {
        return {
          id: req.id,
          method: req.method,
          url: req.url?.split("?")[0],
        };
      },
      res(res) {
        return {
          statusCode: res.statusCode,
        };
      },
    },
  }),
);

app.use(CLERK_PROXY_PATH, clerkProxyMiddleware());

// Gzip responses — the ranking/keyword endpoints return large JSON payloads
// (tens of thousands of rows) that compress ~10x, which matters most on the
// deployed site where responses cross the public internet. File downloads and
// streamed CSV exports are excluded so they keep flushing progressively.
app.use(
  compression({
    filter: (req, res) => {
      const disposition = String(res.getHeader("Content-Disposition") ?? "");
      if (disposition.toLowerCase().includes("attachment")) return false;
      const type = String(res.getHeader("Content-Type") ?? "");
      if (/text\/csv|application\/octet-stream/i.test(type)) return false;
      return compression.filter(req, res);
    },
  }),
);

app.use(cors({ credentials: true, origin: true }));
// 5mb: bulk keyword imports can carry up to 10,000 keywords in one request.
app.use(express.json({ limit: "5mb" }));
app.use(express.urlencoded({ extended: true }));

app.use(
  clerkMiddleware((req) => ({
    publishableKey: publishableKeyFromHost(
      getClerkProxyHost(req) ?? "",
      process.env.CLERK_PUBLISHABLE_KEY,
    ),
  })),
);

// Public OAuth 2.1 protocol routes (well-known discovery, DCR, token, revoke)
// and the remote MCP endpoint. These live at the host root, outside `/api`.
app.use(oauthPublicRouter);
app.post("/mcp", handleMcpRequest);
app.get("/mcp", (_req, res) => {
  res.status(405).json({
    jsonrpc: "2.0",
    error: { code: -32000, message: "Method not allowed. Use POST." },
    id: null,
  });
});
app.delete("/mcp", (_req, res) => {
  res.status(405).json({
    jsonrpc: "2.0",
    error: { code: -32000, message: "Method not allowed. Use POST." },
    id: null,
  });
});

app.use("/api", router);

export default app;
