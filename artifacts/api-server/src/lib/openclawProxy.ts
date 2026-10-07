import { createProxyMiddleware, fixRequestBody } from "http-proxy-middleware";
import { OPENCLAW_TARGET } from "./openclawService";
export const openclawProxy = createProxyMiddleware({
  target: OPENCLAW_TARGET,
  changeOrigin: false,
  pathRewrite: (_path, req) => (req as { originalUrl?: string }).originalUrl ?? req.url ?? "/",
  on: {
    proxyRes: proxyRes => {
      proxyRes.headers["x-frame-options"] = "SAMEORIGIN";
      const csp = proxyRes.headers["content-security-policy"];
      if (typeof csp === "string") proxyRes.headers["content-security-policy"] = csp.replace(/frame-ancestors[^;]*/g, "frame-ancestors 'self'");
    },
    proxyReq: (proxyReq, req) => {
      fixRequestBody(proxyReq, req);
      proxyReq.removeHeader("cookie");
      proxyReq.removeHeader("authorization");
    },
    proxyReqWs: proxyReq => { proxyReq.removeHeader("cookie"); proxyReq.removeHeader("authorization"); },
  },
});
