import { Switch, Route, Redirect, useLocation, Router as WouterRouter } from "wouter";
import { QueryClientProvider } from "@tanstack/react-query";
import { ClerkProvider, SignIn, Show, useClerk } from "@clerk/react";
import { dark } from "@clerk/themes";
import { useEffect, useRef, useState } from "react";

import { Toaster } from "@/components/ui/toaster";
import { TooltipProvider } from "@/components/ui/tooltip";
import { queryClient } from "@/lib/queryClient";
import { ProvisionProvider } from "@/lib/provision";

import NotFound from "@/pages/not-found";
import Home from "@/pages/Home";
import Dashboard from "@/pages/Dashboard";
import DigitalAssets from "@/pages/DigitalAssets";
import WebsiteDetail from "@/pages/WebsiteDetail";
import ShareOfVoice from "@/pages/ShareOfVoice";
import GlobalCompetitors from "@/pages/GlobalCompetitors";
import Connections from "@/pages/Connections";
import SearchSurfaces from "@/pages/SearchSurfaces";
import Discoveries from "@/pages/Discoveries";
import TechnicalIssues from "@/pages/TechnicalIssues";
import ChangeLog from "@/pages/ChangeLog";
import AiSearch from "@/pages/AiSearch";
import AiSearchDetail from "@/pages/AiSearchDetail";
import PaidChannels from "@/pages/PaidChannels";
import LocalReputation from "@/pages/LocalReputation";
import DataArchive from "@/pages/DataArchive";
import PlatformCredentials from "@/pages/PlatformCredentials";
import Users from "@/pages/Users";
import SyncStatus from "@/pages/SyncStatus";
import Digest from "@/pages/Digest";
import Results from "@/pages/Results";
import Publisher from "@/pages/Publisher";
import Attribution from "@/pages/Attribution";
import UtmSettings from "@/pages/UtmSettings";
import AiUsage from "@/pages/AiUsage";
import AuditLog from "@/pages/AuditLog";
import Reports from "@/pages/Reports";
import Alerts from "@/pages/Alerts";
import AlertPreferences from "@/pages/AlertPreferences";
import ConnectClaude from "@/pages/ConnectClaude";
import TwilioSetup from "@/pages/TwilioSetup";
import OAuthConsent from "@/pages/OAuthConsent";
import ReplitProjects from "@/pages/ReplitProjects";
import GeoTool from "@/pages/GeoTool";
import Skills from "@/pages/Skills";
import SalesTeam from "@/pages/SalesTeam";
import NexusConsole from "@/pages/NexusConsole";
import NexusTools from "@/pages/NexusTools";
import NexusOpenClaw from "@/pages/NexusOpenClaw";
import NexusVoiceSettings from "@/pages/NexusVoiceSettings";
import NexusGoogleSettings from "@/pages/NexusGoogleSettings";
import NexusGoogleTools from "@/pages/NexusGoogleTools";
import AppLayout from "@/components/layout/AppLayout";
import { ErrorBoundary } from "@/components/ErrorBoundary";

const clerkPubKey = import.meta.env.VITE_CLERK_PUBLISHABLE_KEY as string;
const clerkProxyUrl = import.meta.env.VITE_CLERK_PROXY_URL;
const basePath = import.meta.env.BASE_URL.replace(/\/$/, "");

function stripBase(path: string): string {
  return basePath && path.startsWith(basePath)
    ? path.slice(basePath.length) || "/"
    : path;
}

if (!clerkPubKey) {
  throw new Error("Missing VITE_CLERK_PUBLISHABLE_KEY in .env file");
}

const clerkAppearance = {
  theme: dark,
  cssLayerName: "clerk",
  options: {
    logoPlacement: "inside" as const,
    logoLinkUrl: basePath || "/",
    logoImageUrl: `${window.location.origin}${basePath}/tigon-logo.png`,
  },
  variables: {
    colorPrimary: "hsl(184 100% 40%)",
    colorForeground: "hsl(210 20% 98%)",
    colorMutedForeground: "hsl(215 20.2% 65.1%)",
    colorDanger: "hsl(0 62.8% 30.6%)",
    colorBackground: "hsl(222 47% 11%)",
    colorInput: "hsl(217.2 32.6% 17.5%)",
    colorInputForeground: "hsl(210 20% 98%)",
    colorNeutral: "hsl(216 34% 17%)",
    fontFamily: '"Inter", sans-serif',
    borderRadius: "0.25rem",
  },
  elements: {
    rootBox: "w-full flex justify-center",
    cardBox: "!bg-transparent !border-0 !shadow-none !rounded-none w-full",
    card: "!shadow-none !border-0 !bg-transparent !rounded-none",
    footer: "!shadow-none !border-0 !bg-transparent !rounded-none",
    headerTitle: "text-2xl font-bold text-foreground",
    headerSubtitle: "text-sm text-muted-foreground",
    socialButtonsBlockButtonText: "font-medium",
    formFieldLabel: "text-sm font-medium",
    footerActionLink: "text-primary hover:text-primary/90",
    footerActionText: "text-muted-foreground",
    dividerText: "text-muted-foreground",
    identityPreviewEditButton: "text-primary",
    formFieldSuccessText: "text-emerald-500",
    alertText: "text-destructive",
    logoBox: "h-8 mb-4",
    logoImage: "h-full w-auto",
    socialButtonsBlockButton: "border-border hover:bg-accent hover:text-accent-foreground",
    formButtonPrimary: "bg-primary text-primary-foreground hover:bg-primary/90",
    formFieldInput: "bg-input border-border text-foreground rounded flex h-10 w-full px-3 py-2 text-sm",
    footerAction: "mt-4",
    dividerLine: "bg-border",
    alert: "bg-destructive/10 border border-destructive text-destructive px-4 py-3 rounded",
    otpCodeFieldInput: "border-border",
    formFieldRow: "space-y-2",
    main: "p-6",
  },
};

const RETURN_KEY = "tigon_return_to";
const DEST_KEY = "tigon_login_destination";
type LoginDest = "/nexus" | "/dashboard";

function readDest(): LoginDest {
  try {
    return localStorage.getItem(DEST_KEY) === "/nexus" ? "/nexus" : "/dashboard";
  } catch {
    return "/dashboard";
  }
}

function SignInPage() {
  const [restricted, setRestricted] = useState(false);
  const [dest, setDest] = useState<LoginDest>(readDest);
  const [hasReturn] = useState(() => {
    try { return !!sessionStorage.getItem(RETURN_KEY); } catch { return false; }
  });
  const choose = (d: LoginDest) => {
    setDest(d);
    try { localStorage.setItem(DEST_KEY, d); } catch { /* ignore */ }
  };

  useEffect(() => {
    try {
      if (sessionStorage.getItem("tigon_access_restricted") === "1") {
        setRestricted(true);
        sessionStorage.removeItem("tigon_access_restricted");
      }
    } catch {
      // sessionStorage may be unavailable; ignore.
    }
  }, []);

  return (
    <div className="flex min-h-[100dvh] items-center justify-center bg-background px-4">
      <div className="w-[440px] max-w-full">
        {restricted && (
          <div className="mb-4 rounded-md border border-destructive bg-destructive/10 px-4 py-3 text-sm text-destructive">
            Access is restricted to Tigon Golf Carts team members. Please sign in
            with your <strong>@tigongolfcarts.com</strong> account.
          </div>
        )}
        {!hasReturn && (
          <div className="mb-4 rounded-md border border-border bg-card p-3" role="radiogroup" aria-label="Open after sign in">
            <p className="mb-2 font-mono text-[10px] uppercase tracking-[0.2em] text-muted-foreground">Open after sign in</p>
            <div className="grid grid-cols-2 gap-2">
              {([
                ["/nexus", "NEXUS Assistant", "Voice and chat copilot"],
                ["/dashboard", "Dashboard", "Portfolio overview"],
              ] as const).map(([d, label, sub]) => (
                <button
                  key={d}
                  type="button"
                  role="radio"
                  aria-checked={dest === d}
                  onClick={() => choose(d)}
                  className={`rounded-md border px-3 py-2 text-left transition-colors ${dest === d ? "border-primary bg-primary/10" : "border-border hover:border-primary/40"}`}
                >
                  <span className="block text-sm font-semibold text-foreground">{label}</span>
                  <span className="block text-xs text-muted-foreground">{sub}</span>
                </button>
              ))}
            </div>
          </div>
        )}
        <div className="overflow-hidden rounded-md border border-border bg-card shadow-md">
          <SignIn routing="path" path={`${basePath}/sign-in`} />
          <div className="border-t border-border px-6 py-4 text-center">
            <a
              href="https://tigongolfcarts.com"
              target="_blank"
              rel="noopener noreferrer"
              className="text-sm font-medium text-primary transition-colors hover:text-primary/90"
            >
              TIGON Golf Carts
            </a>
          </div>
        </div>
      </div>
    </div>
  );
}

function postLoginTarget(): string {
  try {
    const ret = sessionStorage.getItem(RETURN_KEY);
    if (ret) {
      sessionStorage.removeItem(RETURN_KEY);
      if (ret.startsWith("/") && !ret.startsWith("//")) return ret;
    }
  } catch { /* ignore */ }
  return readDest();
}

function SignedInRedirect() {
  const [target] = useState(postLoginTarget);
  return <Redirect to={target} />;
}

function SignedOutRedirect() {
  const [location] = useLocation();
  useEffect(() => {
    try { sessionStorage.setItem(RETURN_KEY, location + window.location.search); } catch { /* ignore */ }
  }, [location]);
  return <Redirect to="/" />;
}

function HomeRedirect() {
  return (
    <>
      <Show when="signed-in">
        <SignedInRedirect />
      </Show>
      <Show when="signed-out">
        <Home />
      </Show>
    </>
  );
}

function ProtectedRoute({ component: Component, standalone = false }: { component: React.ComponentType; standalone?: boolean }) {
  const [location] = useLocation();
  return (
    <>
      <Show when="signed-in">
        {standalone ? <ErrorBoundary resetKey={location}><Component /></ErrorBoundary> : <AppLayout>
          <ErrorBoundary resetKey={location}>
            <Component />
          </ErrorBoundary>
        </AppLayout>}
      </Show>
      <Show when="signed-out">
        <SignedOutRedirect />
      </Show>
    </>
  );
}

function ClerkQueryClientCacheInvalidator() {
  const { addListener } = useClerk();
  const prevUserIdRef = useRef<string | null | undefined>(undefined);

  useEffect(() => {
    const unsubscribe = addListener(({ user }) => {
      const userId = user?.id ?? null;
      if (
        prevUserIdRef.current !== undefined &&
        prevUserIdRef.current !== userId
      ) {
        queryClient.clear();
      }
      prevUserIdRef.current = userId;
    });
    return unsubscribe;
  }, [addListener]);

  return null;
}

function ClerkProviderWithRoutes() {
  const [, setLocation] = useLocation();

  return (
    <ClerkProvider
      publishableKey={clerkPubKey}
      proxyUrl={clerkProxyUrl}
      appearance={clerkAppearance}
      signInUrl={`${basePath}/sign-in`}
      localization={{
        signIn: {
          start: {
            title: "TIGON Nexus",
            subtitle: "Sign in to access marketing intelligence",
          },
        },
      }}
      routerPush={(to) => setLocation(stripBase(to))}
      routerReplace={(to) => setLocation(stripBase(to), { replace: true })}
    >
      <QueryClientProvider client={queryClient}>
        <ClerkQueryClientCacheInvalidator />
        <ProvisionProvider>
        <Switch>
          <Route path="/" component={HomeRedirect} />
          <Route path="/sign-in/*?" component={SignInPage} />
          <Route path="/oauth/authorize" component={OAuthConsent} />
          <Route path="/nexus/openclaw"><ProtectedRoute standalone component={NexusOpenClaw} /></Route>
          <Route path="/nexus/console"><ProtectedRoute standalone component={NexusConsole} /></Route>
          <Route path="/nexus/google"><ProtectedRoute component={NexusGoogleTools} /></Route>
          <Route path="/nexus/tools"><ProtectedRoute standalone component={NexusTools} /></Route>
          <Route path="/nexus"><ProtectedRoute standalone component={NexusOpenClaw} /></Route>
          <Route path="/dashboard"><ProtectedRoute component={Dashboard} /></Route>
          <Route path="/assets"><ProtectedRoute component={DigitalAssets} /></Route>
          <Route path="/discoveries"><ProtectedRoute component={Discoveries} /></Route>
          <Route path="/changelog"><ProtectedRoute component={ChangeLog} /></Route>
          <Route path="/technical"><ProtectedRoute component={TechnicalIssues} /></Route>
          <Route path="/ai-search/:id"><ProtectedRoute component={AiSearchDetail} /></Route>
          <Route path="/ai-search"><ProtectedRoute component={AiSearch} /></Route>
          <Route path="/paid"><ProtectedRoute component={PaidChannels} /></Route>
          <Route path="/reviews"><ProtectedRoute component={LocalReputation} /></Route>
          <Route path="/archive"><ProtectedRoute component={DataArchive} /></Route>
          <Route path="/search-surfaces"><ProtectedRoute component={SearchSurfaces} /></Route>
          <Route path="/competitors"><ProtectedRoute component={GlobalCompetitors} /></Route>
          <Route path="/websites/:id/competitors"><ProtectedRoute component={ShareOfVoice} /></Route>
          <Route path="/websites/:id"><ProtectedRoute component={WebsiteDetail} /></Route>
          <Route path="/connections"><ProtectedRoute component={Connections} /></Route>
          <Route path="/publisher"><ProtectedRoute component={Publisher} /></Route>
          <Route path="/attribution"><ProtectedRoute component={Attribution} /></Route>
          <Route path="/alerts"><ProtectedRoute component={Alerts} /></Route>
          <Route path="/geo"><ProtectedRoute component={GeoTool} /></Route>
          <Route path="/sales"><ProtectedRoute component={SalesTeam} /></Route>
          <Route path="/skills"><ProtectedRoute component={Skills} /></Route>
          <Route path="/reports"><ProtectedRoute component={Reports} /></Route>
          <Route path="/digest"><ProtectedRoute component={Digest} /></Route>
          <Route path="/results"><ProtectedRoute component={Results} /></Route>
          <Route path="/replit-projects"><ProtectedRoute component={ReplitProjects} /></Route>
          <Route path="/settings/connect-claude"><ProtectedRoute component={ConnectClaude} /></Route>
          <Route path="/settings/twilio"><ProtectedRoute component={TwilioSetup} /></Route>
          <Route path="/settings/platform-credentials"><ProtectedRoute component={PlatformCredentials} /></Route>
          <Route path="/settings/users"><ProtectedRoute component={Users} /></Route>
          <Route path="/settings/sync"><ProtectedRoute component={SyncStatus} /></Route>
          <Route path="/settings/utm"><ProtectedRoute component={UtmSettings} /></Route>
          <Route path="/settings/ai-usage"><ProtectedRoute component={AiUsage} /></Route>
          <Route path="/settings/audit"><ProtectedRoute component={AuditLog} /></Route>
          <Route path="/settings/nexus-google"><ProtectedRoute component={NexusGoogleSettings} /></Route>
          <Route path="/settings/nexus"><ProtectedRoute component={NexusVoiceSettings} /></Route>
          <Route path="/settings/alerts"><ProtectedRoute component={AlertPreferences} /></Route>
          <Route component={NotFound} />
        </Switch>
        </ProvisionProvider>
      </QueryClientProvider>
    </ClerkProvider>
  );
}

function App() {
  return (
    <TooltipProvider>
      <WouterRouter base={basePath}>
        <ClerkProviderWithRoutes />
      </WouterRouter>
      <Toaster />
    </TooltipProvider>
  );
}

export default App;
