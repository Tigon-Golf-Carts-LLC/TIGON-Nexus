import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { useUser } from "@clerk/react";
import { queryClient } from "@/lib/queryClient";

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
  }, [isSignedIn, user]);

  return <ProvisionContext.Provider value={state}>{children}</ProvisionContext.Provider>;
}

export function useProvisionStatus(): ProvisionState {
  return useContext(ProvisionContext);
}
