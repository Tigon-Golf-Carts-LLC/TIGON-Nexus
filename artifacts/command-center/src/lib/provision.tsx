import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { useUser, useClerk } from "@clerk/react";
import { queryClient } from "@/lib/queryClient";

const signInUrl = `${import.meta.env.BASE_URL}sign-in`;

export type ProvisionState = "idle" | "provisioning" | "ready" | "error";

const ProvisionContext = createContext<ProvisionState>("idle");

/**
 * Just-in-time user provisioning. A signed-in Clerk user does not yet have an
 * application user row until `/api/me/provision` is called — without it, every
 * `requireAuth`-gated request (including the MCP OAuth consent POST) returns
 * 403 "Access denied. Please contact your administrator." This provider runs the
 * provision call exactly once per Clerk session and exposes its status so
 * consumers (e.g. the OAuth consent page) can wait for it.
 */
export function ProvisionProvider({ children }: { children: ReactNode }) {
  const { isSignedIn, user } = useUser();
  const { signOut } = useClerk();
  const [state, setState] = useState<ProvisionState>("idle");
  const attemptedFor = useRef<string | null>(null);

  useEffect(() => {
    if (!isSignedIn || !user) return;
    const email = user.primaryEmailAddress?.emailAddress;
    if (!email) return;
    if (attemptedFor.current === user.id) return;
    attemptedFor.current = user.id;

    let cancelled = false;
    setState("provisioning");
    fetch("/api/me/provision", {
      method: "POST",
      credentials: "include",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        email,
        name: user.fullName ?? undefined,
        avatarUrl: user.imageUrl ?? undefined,
      }),
    })
      .then((res) => {
        // 403 = email is not on the @tigongolfcarts.com domain. App sign-in is
        // restricted to team members, so immediately sign the Clerk session out
        // and bounce back to the sign-in screen with an explanatory banner.
        // (This is separate from — and does NOT affect — which Google/other
        // accounts can be linked as data sources in Connections.)
        if (res.status === 403) {
          if (cancelled) return;
          try {
            sessionStorage.setItem("tigon_access_restricted", "1");
          } catch {
            // sessionStorage may be unavailable; the sign-out below still runs.
          }
          void signOut({ redirectUrl: signInUrl });
          return;
        }
        if (!res.ok) throw new Error(`Provision failed (${res.status})`);
        if (cancelled) return;
        setState("ready");
        // The user row now exists; let any 403'd `requireAuth` queries refetch.
        queryClient.invalidateQueries();
      })
      .catch(() => {
        if (cancelled) return;
        attemptedFor.current = null; // allow a retry on next render/sign-in
        setState("error");
      });

    return () => {
      cancelled = true;
    };
  }, [isSignedIn, user, signOut]);

  return <ProvisionContext.Provider value={state}>{children}</ProvisionContext.Provider>;
}

export function useProvisionStatus(): ProvisionState {
  return useContext(ProvisionContext);
}
