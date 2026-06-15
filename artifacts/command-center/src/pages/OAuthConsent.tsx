import { useMemo, useState } from "react";
import { SignIn, Show, useUser } from "@clerk/react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { ShieldCheck, Plug, AlertCircle } from "lucide-react";
import { useProvisionStatus } from "@/lib/provision";

const basePath = import.meta.env.BASE_URL.replace(/\/$/, "");

interface AuthParams {
  responseType: string | null;
  clientId: string | null;
  redirectUri: string | null;
  codeChallenge: string | null;
  codeChallengeMethod: string | null;
  state: string | null;
  scope: string | null;
}

function useAuthParams(): AuthParams {
  return useMemo(() => {
    const p = new URLSearchParams(window.location.search);
    return {
      responseType: p.get("response_type"),
      clientId: p.get("client_id"),
      redirectUri: p.get("redirect_uri"),
      codeChallenge: p.get("code_challenge"),
      codeChallengeMethod: p.get("code_challenge_method"),
      state: p.get("state"),
      scope: p.get("scope"),
    };
  }, []);
}

function ConsentCard() {
  const params = useAuthParams();
  const { user } = useUser();
  const provisionState = useProvisionStatus();
  const [submitting, setSubmitting] = useState<"approve" | "deny" | null>(null);
  const [error, setError] = useState<string | null>(null);

  const missing = !params.clientId || !params.redirectUri || !params.codeChallenge;
  const notReady = provisionState !== "ready";

  const submit = async (decision: "approve" | "deny") => {
    setSubmitting(decision);
    setError(null);
    try {
      const res = await fetch("/api/oauth/authorize", {
        method: "POST",
        credentials: "include",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          action: decision,
          client_id: params.clientId,
          redirect_uri: params.redirectUri,
          code_challenge: params.codeChallenge,
          code_challenge_method: params.codeChallengeMethod ?? "S256",
          state: params.state,
          scope: params.scope,
        }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error ?? `Authorization failed (${res.status})`);
      }
      const data = (await res.json()) as { redirectUrl: string };
      window.location.href = data.redirectUrl;
    } catch (e) {
      setError(e instanceof Error ? e.message : "Authorization failed.");
      setSubmitting(null);
    }
  };

  if (missing) {
    return (
      <Card className="w-[440px] max-w-full">
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-destructive">
            <AlertCircle className="h-5 w-5" /> Invalid request
          </CardTitle>
          <CardDescription>
            This authorization link is missing required parameters. Start the connection again from
            your MCP client.
          </CardDescription>
        </CardHeader>
      </Card>
    );
  }

  let host = params.redirectUri ?? "";
  try {
    host = new URL(params.redirectUri!).host;
  } catch {
    /* keep raw */
  }

  return (
    <Card className="w-[440px] max-w-full">
      <CardHeader>
        <div className="mb-2 flex h-10 w-10 items-center justify-center rounded-md bg-primary/10">
          <Plug className="h-5 w-5 text-primary" />
        </div>
        <CardTitle>Authorize MCP access</CardTitle>
        <CardDescription>
          An external app wants to connect to TIGON Nexus on your behalf
          {user?.primaryEmailAddress ? ` (${user.primaryEmailAddress.emailAddress})` : ""}.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="rounded-md border border-border bg-muted/30 p-3 text-sm">
          <div className="flex items-start gap-2">
            <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-emerald-500" />
            <div>
              <p className="font-medium text-foreground">Read-only access</p>
              <p className="text-muted-foreground">
                This connection can read your marketing data (portfolio metrics, websites, insights,
                connections, sync status). It cannot make any changes.
              </p>
            </div>
          </div>
        </div>
        <p className="text-xs text-muted-foreground">
          Redirects to <span className="font-mono text-foreground">{host}</span>
        </p>
        {provisionState === "error" && (
          <p className="rounded border border-destructive bg-destructive/10 px-3 py-2 text-sm text-destructive">
            We couldn't verify your TIGON Nexus account. Make sure you signed in with your
            @tigongolfcarts.com Google account, then reload this page.
          </p>
        )}
        {error && (
          <p className="rounded border border-destructive bg-destructive/10 px-3 py-2 text-sm text-destructive">
            {error}
          </p>
        )}
        <div className="flex gap-2">
          <Button
            variant="outline"
            className="flex-1"
            onClick={() => submit("deny")}
            disabled={submitting !== null || notReady}
          >
            {submitting === "deny" ? "Cancelling…" : "Deny"}
          </Button>
          <Button
            className="flex-1"
            onClick={() => submit("approve")}
            disabled={submitting !== null || notReady}
          >
            {submitting === "approve"
              ? "Authorizing…"
              : provisionState === "provisioning"
                ? "Preparing…"
                : "Authorize"}
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}

export default function OAuthConsent() {
  const returnUrl =
    typeof window !== "undefined" ? window.location.pathname + window.location.search : undefined;

  return (
    <div className="flex min-h-[100dvh] items-center justify-center bg-background px-4">
      <Show when="signed-in">
        <ConsentCard />
      </Show>
      <Show when="signed-out">
        <SignIn routing="path" path={`${basePath}/sign-in`} forceRedirectUrl={returnUrl} />
      </Show>
    </div>
  );
}
