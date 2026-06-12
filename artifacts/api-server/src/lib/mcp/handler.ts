import type { Request, Response } from "express";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { resolveMcpBearer } from "./auth";
import { checkRateLimit } from "./rateLimit";
import { createMcpServer } from "./server";
import { getBaseUrl } from "../oauthStore";

/**
 * Express handler for the remote MCP endpoint (`/mcp`). Stateless: a fresh
 * server + transport are created per request (sessionIdGenerator undefined), as
 * recommended for simple stateless deployments of the Streamable HTTP transport.
 */
export async function handleMcpRequest(req: Request, res: Response): Promise<void> {
  const auth = await resolveMcpBearer(req);

  if (!auth) {
    // MCP/OAuth: advertise where to discover the protected-resource metadata so
    // the client can begin the OAuth flow.
    res.setHeader(
      "WWW-Authenticate",
      `Bearer resource_metadata="${getBaseUrl(req)}/.well-known/oauth-protected-resource"`,
    );
    res.status(401).json({
      jsonrpc: "2.0",
      error: { code: -32001, message: "Unauthorized: a valid Bearer access token is required." },
      id: null,
    });
    return;
  }

  const limit = checkRateLimit(auth.user.id);
  if (!limit.allowed) {
    res.setHeader("Retry-After", String(limit.retryAfterSeconds));
    res.status(429).json({
      jsonrpc: "2.0",
      error: { code: -32000, message: "Rate limit exceeded. Slow down and retry shortly." },
      id: null,
    });
    return;
  }

  const server = createMcpServer(auth.user);
  const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });

  res.on("close", () => {
    transport.close();
    server.close();
  });

  try {
    await server.connect(transport);
    await transport.handleRequest(req, res, req.body);
  } catch (err) {
    req.log.error({ err }, "MCP request handling failed");
    if (!res.headersSent) {
      res.status(500).json({
        jsonrpc: "2.0",
        error: { code: -32603, message: "Internal server error." },
        id: null,
      });
    }
  }
}
