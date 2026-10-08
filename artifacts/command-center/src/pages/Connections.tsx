import { useListConnections, getListConnectionsQueryKey, useInitiateOAuth, useRefreshConnection, useReconnectConnection, useDeleteConnection, useConnectWithToken, useGetMe, useResetSampleData } from "@workspace/api-client-react";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Card, CardContent, CardDescription, CardHeader, CardTitle, CardFooter } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { useQueryClient } from "@tanstack/react-query";
import { Link2, AlertCircle, RefreshCw, Trash2, Plus, Search, Globe, ShoppingBag, Megaphone, Phone, Star } from "lucide-react";
import { SiGoogle, SiGoogleanalytics, SiCloudflare, SiYandexcloud, SiYoutube, SiX, SiMeta, SiGoogleads, SiGooglemaps } from "react-icons/si";
import { FaLinkedin } from "react-icons/fa6";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { useEffect, useRef, useState } from "react";
import { useToast } from "@/hooks/use-toast";

const PLATFORMS = [
  { id: 'google_search_console', name: 'Google Search Console', icon: SiGoogle, color: '#4285F4', type: 'oauth' },
  { id: 'google_analytics', name: 'Google Analytics', icon: SiGoogleanalytics, color: '#E37400', type: 'oauth' },
  { id: 'youtube', name: 'YouTube', icon: SiYoutube, color: '#FF0000', type: 'oauth' },
  { id: 'meta', name: 'Meta (Facebook/Instagram)', icon: SiMeta, color: '#0866FF', type: 'oauth' },
  { id: 'x', name: 'X (Twitter)', icon: SiX, color: '#000000', type: 'oauth' },
  { id: 'linkedin', name: 'LinkedIn', icon: FaLinkedin, color: '#0A66C2', type: 'oauth' },
  { id: 'merchant_center', name: 'Google Merchant Center', icon: ShoppingBag, color: '#4285F4', type: 'oauth' },
  { id: 'cloudflare', name: 'Cloudflare', icon: SiCloudflare, color: '#F38020', type: 'token' },
  { id: 'bing', name: 'Bing Webmaster', icon: Globe, color: '#00898A', type: 'token' },
  { id: 'yandex', name: 'Yandex Webmaster', icon: SiYandexcloud, color: '#FFCC00', type: 'token' },
  { id: 'google_ads', name: 'Google Ads', icon: SiGoogleads, color: '#4285F4', type: 'token' },
  { id: 'microsoft_ads', name: 'Microsoft Advertising', icon: Megaphone, color: '#0078D4', type: 'token' },
  { id: 'callrail', name: 'CallRail', icon: Phone, color: '#1FB6FF', type: 'token' },
  { id: 'google_business', name: 'Google Business Profile', icon: SiGooglemaps, color: '#4285F4', type: 'token' },
];

export default function Connections() {
  const { data: connections, isLoading } = useListConnections();
  const queryClient = useQueryClient();
  const initiateOAuth = useInitiateOAuth();
  const refreshConnection = useRefreshConnection();
  const reconnectConnection = useReconnectConnection();
  const deleteConnection = useDeleteConnection();
  const connectWithToken = useConnectWithToken();
  const { data: me } = useGetMe();
  const isAdmin = me?.role === "admin";
  const resetSampleData = useResetSampleData();
  const { toast } = useToast();

  const handleResetSampleData = () => {
    resetSampleData.mutate(undefined, {
      onSuccess: (result) => {
        toast({
          title: "Sample data removed",
          description: `Cleared ${result.deletedWebsites} demo domains and their data. Connect your real accounts below to discover your own domains.`,
        });
        queryClient.invalidateQueries();
      },
      onError: () => {
        toast({
          title: "Couldn't remove sample data",
          description: "Please try again. If this persists, contact your administrator.",
          variant: "destructive",
        });
      },
    });
  };

  const [isDialogOpen, setIsDialogOpen] = useState(false);

  // Token-based connect dialog state (Cloudflare, Bing, Yandex, Google Ads,
  // Microsoft Ads, CallRail, Google Business Profile).
  const [tokenPlatform, setTokenPlatform] = useState<{ id: string; name: string } | null>(null);
  const [tokenValue, setTokenValue] = useState("");
  const [accountLabel, setAccountLabel] = useState("");

  // Surface the outcome of the OAuth redirect (the callback sends us back with
  // ?connect=success|error). Then strip the params so a refresh won't re-toast.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const result = params.get("connect");
    if (!result) return;

    if (result === "success") {
      toast({ title: "Account connected", description: "Your account is now linked." });
      queryClient.invalidateQueries({ queryKey: getListConnectionsQueryKey() });
    } else if (result === "error") {
      const reason = params.get("reason");
      const messages: Record<string, string> = {
        denied: "You cancelled the authorization.",
        domain: "That Google account couldn't be connected. Please try a different account.",
        credentials:
          "This platform isn't configured yet. An admin needs to add OAuth credentials under Settings → Platform Credentials.",
        auth: "Your session expired. Please sign in again and retry.",
        forbidden: "Your account couldn't be verified. Please sign in again.",
        state: "The authorization couldn't be verified. Please start the connection again.",
        state_expired: "The authorization link expired. Please start the connection again.",
        user_mismatch: "The authorization didn't match your account. Please start the connection again.",
        unsupported: "This platform can't be connected automatically yet.",
        missing_code: "The provider didn't return an authorization code. Please try again.",
        token_exchange: "The provider rejected the authorization. Double-check the OAuth credentials and redirect URI.",
        userinfo: "Connected, but we couldn't read your account profile from the provider. Please try again.",
        server_error: "Something went wrong during authorization. Please try again.",
      };
      // token_exchange failures carry the provider's error code as a suffix
      // (e.g. "token_exchange.invalid_grant") so we can say WHY it failed.
      const providerCodeMessages: Record<string, string> = {
        invalid_grant:
          "The authorization code was stale or already used. Please try connecting again in one fresh attempt (no back button or retries of an old tab).",
        redirect_uri_mismatch:
          "The redirect URI isn't authorized for this OAuth client. Add this app's /api/connections/oauth/callback URL to the client's Authorized redirect URIs in the Google Cloud console.",
        invalid_client:
          "Google rejected the app's Client ID or secret. Re-check the values saved under Settings → Platform Credentials.",
        unauthorized_client:
          "This OAuth client isn't allowed to perform this authorization. Check the client type (should be Web application) in the Google Cloud console.",
        access_denied: "The provider denied access for that account.",
      };
      let description =
        messages[reason ?? ""] ?? "Something went wrong during authorization. Please try again.";
      if (reason?.startsWith("token_exchange.")) {
        const code = reason.slice("token_exchange.".length);
        description =
          providerCodeMessages[code] ??
          `The provider rejected the authorization (error: ${code}). Double-check the OAuth credentials and redirect URI.`;
      }
      toast({
        title: "Couldn't connect account",
        description,
        variant: "destructive",
      });
    }

    params.delete("connect");
    params.delete("reason");
    params.delete("platform");
    const qs = params.toString();
    window.history.replaceState({}, "", window.location.pathname + (qs ? `?${qs}` : ""));
  }, [toast, queryClient]);

  // Deep-link from a per-asset "Connect" button (e.g. /connections?platform=youtube).
  // Auto-start that platform's connect flow: OAuth platforms redirect to the
  // provider, token platforms open the token dialog. Runs once, then strips the
  // param so a refresh won't re-trigger it.
  const autoConnectHandled = useRef(false);
  useEffect(() => {
    if (autoConnectHandled.current) return;
    const params = new URLSearchParams(window.location.search);
    // Skip when we're returning from an OAuth callback (handled above).
    if (params.get("connect")) return;
    const requested = params.get("platform");
    if (!requested) return;
    autoConnectHandled.current = true;

    const def = PLATFORMS.find((p) => p.id === requested);
    params.delete("platform");
    const qs = params.toString();
    window.history.replaceState({}, "", window.location.pathname + (qs ? `?${qs}` : ""));

    if (!def) return;
    if (def.type === "oauth") {
      handleConnect(def.id);
    } else {
      openTokenDialog(def.id, def.name);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleConnect = (platform: string) => {
    initiateOAuth.mutate(
      { data: { platform, redirectTo: window.location.href } },
      {
        onSuccess: (data) => {
          window.location.href = data.authUrl;
        },
        onError: (err: any) => {
          toast({
            title: "Couldn't start connection",
            description:
              err?.response?.data?.error ||
              err?.message ||
              "Unable to start the authorization flow. Please try again.",
            variant: "destructive",
          });
        },
      }
    );
  };

  const openTokenDialog = (id: string, name: string) => {
    setTokenPlatform({ id, name });
    setTokenValue("");
    setAccountLabel("");
  };

  const handleTokenConnect = () => {
    if (!tokenPlatform || !tokenValue.trim()) return;
    connectWithToken.mutate(
      {
        data: {
          platform: tokenPlatform.id,
          apiToken: tokenValue.trim(),
          accountLabel: accountLabel.trim() || null,
        },
      },
      {
        onSuccess: () => {
          queryClient.invalidateQueries({ queryKey: getListConnectionsQueryKey() });
          toast({ title: "Connected", description: `${tokenPlatform.name} is now linked.` });
          setTokenPlatform(null);
          setTokenValue("");
          setAccountLabel("");
        },
        onError: (err: any) => {
          toast({
            title: "Couldn't connect",
            description:
              err?.response?.data?.error ||
              err?.message ||
              "Unable to connect with that token. Please try again.",
            variant: "destructive",
          });
        },
      },
    );
  };

  const handleRefresh = (id: number) => {
    refreshConnection.mutate(
      { connectionId: id },
      {
        onSuccess: () => {
          queryClient.invalidateQueries({ queryKey: getListConnectionsQueryKey() });
        }
      }
    );
  };

  // For token-based platforms: reuse the stored token — no re-entry needed.
  const handleReconnect = (conn: { id: number; platform: string; accountName: string }) => {
    const def = PLATFORMS.find((p) => p.id === conn.platform);
    if (def?.type === 'token') {
      reconnectConnection.mutate(
        { connectionId: conn.id },
        {
          onSuccess: () => {
            queryClient.invalidateQueries({ queryKey: getListConnectionsQueryKey() });
            toast({ title: "Reconnected", description: `${def.name} is now active again.` });
          },
          onError: (err: any) => {
            const msg = err?.response?.data?.error ?? "Could not reconnect with the stored token.";
            toast({
              title: "Reconnect failed",
              description: msg + " Please disconnect and add a fresh token.",
              variant: "destructive",
            });
          },
        }
      );
    } else {
      handleConnect(conn.platform);
    }
  };

  const handleDelete = (id: number) => {
    if (confirm("Are you sure you want to delete this connection?")) {
      deleteConnection.mutate(
        { connectionId: id },
        {
          onSuccess: () => {
            queryClient.invalidateQueries({ queryKey: getListConnectionsQueryKey() });
          }
        }
      );
    }
  };

  const getPlatformIcon = (platform: string) => {
    switch (platform) {
      case 'google_search_console': return <SiGoogle className="h-6 w-6 text-[#4285F4]" />;
      case 'google_analytics': return <SiGoogleanalytics className="h-6 w-6 text-[#E37400]" />;
      case 'youtube': return <SiYoutube className="h-6 w-6 text-[#FF0000]" />;
      case 'meta': return <SiMeta className="h-6 w-6 text-[#0866FF]" />;
      case 'x': return <SiX className="h-6 w-6" />;
      case 'linkedin': return <FaLinkedin className="h-6 w-6 text-[#0A66C2]" />;
      case 'merchant_center': return <ShoppingBag className="h-6 w-6 text-[#4285F4]" />;
      case 'cloudflare': return <SiCloudflare className="h-6 w-6 text-[#F38020]" />;
      default: return <Link2 className="h-6 w-6 text-muted-foreground" />;
    }
  };

  const getPlatformName = (platform: string) => {
    return platform.split('_').map(w => w.charAt(0).toUpperCase() + w.slice(1)).join(' ');
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-y-2">
        <div>
          <h1 className="text-3xl font-bold tracking-tight">Connections</h1>
          <p className="text-muted-foreground mt-2">Manage integrations with external marketing platforms.</p>
        </div>
      </div>

      {isAdmin && (
        <Card className="border-destructive/40">
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <AlertCircle className="h-4 w-4 text-destructive" />
              Remove sample data
            </CardTitle>
            <CardDescription>
              Clears the demo golf-cart domains and all their placeholder metrics.
              Your connections and credentials are kept. After clearing, connect
              your real Cloudflare and Google accounts below to discover your own
              domains.
            </CardDescription>
          </CardHeader>
          <CardFooter>
            <AlertDialog>
              <AlertDialogTrigger asChild>
                <Button variant="destructive" disabled={resetSampleData.isPending}>
                  <Trash2 className="h-4 w-4 mr-2" />
                  {resetSampleData.isPending ? "Removing…" : "Remove sample data"}
                </Button>
              </AlertDialogTrigger>
              <AlertDialogContent>
                <AlertDialogHeader>
                  <AlertDialogTitle>Remove all sample data?</AlertDialogTitle>
                  <AlertDialogDescription>
                    This permanently deletes every domain currently in the system
                    along with its metrics, sync history, and discoveries. This
                    cannot be undone. Connections and platform credentials are not
                    affected.
                  </AlertDialogDescription>
                </AlertDialogHeader>
                <AlertDialogFooter>
                  <AlertDialogCancel>Cancel</AlertDialogCancel>
                  <AlertDialogAction onClick={handleResetSampleData}>
                    Remove sample data
                  </AlertDialogAction>
                </AlertDialogFooter>
              </AlertDialogContent>
            </AlertDialog>
          </CardFooter>
        </Card>
      )}

      <div className="grid gap-6 md:grid-cols-2 lg:grid-cols-3">
        {isLoading ? (
          <>
            <Skeleton className="h-[200px]" />
            <Skeleton className="h-[200px]" />
            <Skeleton className="h-[200px]" />
          </>
        ) : (
          connections?.map((conn) => (
            <Card key={conn.id} className="flex flex-col">
              <CardHeader className="flex flex-row items-start justify-between space-y-0">
                <div className="flex items-center gap-3">
                  <div className="p-2 bg-muted rounded-md">
                    {getPlatformIcon(conn.platform)}
                  </div>
                  <div>
                    <CardTitle className="text-lg">{getPlatformName(conn.platform)}</CardTitle>
                    <CardDescription>{conn.accountName}</CardDescription>
                  </div>
                </div>
                <Badge variant={
                  conn.status === 'connected' ? 'default' : 
                  conn.status === 'expired' ? 'destructive' : 
                  conn.status === 'syncing' ? 'secondary' : 'destructive'
                }>
                  {conn.status}
                </Badge>
              </CardHeader>
              <CardContent className="flex-1">
                <div className="text-sm text-muted-foreground space-y-2 mt-4">
                  <div className="flex justify-between">
                    <span>Properties</span>
                    <span className="font-medium text-foreground">{conn.propertyCount}</span>
                  </div>
                  <div className="flex justify-between">
                    <span>Last Synced</span>
                    <span className="font-medium text-foreground">
                      {conn.lastSynced ? new Date(conn.lastSynced).toLocaleDateString() : 'Never'}
                    </span>
                  </div>
                  {conn.errorMessage && (
                    <div className="flex items-start gap-2 text-destructive mt-4 p-2 bg-destructive/10 rounded">
                      <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
                      <span className="text-xs">{conn.errorMessage}</span>
                    </div>
                  )}
                </div>
              </CardContent>
              <CardFooter className="flex justify-between border-t border-border pt-4 bg-muted/20">
                <Button variant="ghost" size="sm" onClick={() => handleDelete(conn.id)} className="text-destructive hover:text-destructive hover:bg-destructive/10">
                  <Trash2 className="h-4 w-4 mr-2" /> Disconnect
                </Button>
                {conn.status === 'expired' || conn.status === 'error' ? (
                  <Button
                    size="sm"
                    disabled={reconnectConnection.isPending}
                    onClick={() => handleReconnect(conn)}
                  >
                    <RefreshCw className={`h-4 w-4 mr-2 ${reconnectConnection.isPending ? 'animate-spin' : ''}`} />
                    {reconnectConnection.isPending ? 'Reconnecting…' : 'Reconnect'}
                  </Button>
                ) : (
                  <Button variant="outline" size="sm" onClick={() => handleRefresh(conn.id)} disabled={refreshConnection.isPending}>
                    <RefreshCw className={`h-4 w-4 mr-2 ${refreshConnection.isPending ? 'animate-spin' : ''}`} /> Refresh
                  </Button>
                )}
              </CardFooter>
            </Card>
          ))
        )}

        <Dialog open={isDialogOpen} onOpenChange={setIsDialogOpen}>
          <DialogTrigger asChild>
            <Card className="flex flex-col border-dashed border-2 bg-transparent hover:bg-muted/50 transition-colors cursor-pointer">
              <CardContent className="flex flex-1 flex-col items-center justify-center py-12 text-center">
                <div className="p-3 bg-primary/10 rounded-full mb-4">
                  <Plus className="h-6 w-6 text-primary" />
                </div>
                <h3 className="text-lg font-medium text-foreground">Add New Connection</h3>
                <p className="text-sm text-muted-foreground mt-2 max-w-[200px]">Connect another search engine, analytics, or edge platform.</p>
              </CardContent>
            </Card>
          </DialogTrigger>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Add Connection</DialogTitle>
              <DialogDescription>
                Select a platform to connect. OAuth platforms will redirect you to authorize access.
              </DialogDescription>
            </DialogHeader>
            <div className="grid gap-3 py-4">
              {PLATFORMS.map((platform) => {
                const Icon = platform.icon;
                return (
                  <Button
                    key={platform.id}
                    variant="outline"
                    className="justify-start h-14 px-4"
                    onClick={() => {
                      if (platform.type === 'oauth') {
                        handleConnect(platform.id);
                      } else {
                        openTokenDialog(platform.id, platform.name);
                      }
                      setIsDialogOpen(false);
                    }}
                  >
                    <Icon className="h-6 w-6 mr-4" style={{ color: platform.color }} />
                    <div className="flex flex-col items-start">
                      <span className="font-semibold">{platform.name}</span>
                      <span className="text-xs text-muted-foreground">
                        {platform.type === 'oauth' ? 'OAuth Connection' : 'API Token Required'}
                      </span>
                    </div>
                  </Button>
                );
              })}
            </div>
          </DialogContent>
        </Dialog>

        <Dialog open={!!tokenPlatform} onOpenChange={(open) => !open && setTokenPlatform(null)}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Connect {tokenPlatform?.name}</DialogTitle>
              <DialogDescription>
                Paste the API token from {tokenPlatform?.name}. It's encrypted and stored securely.
              </DialogDescription>
            </DialogHeader>
            <div className="grid gap-4 py-2">
              <div className="grid gap-2">
                <Label htmlFor="api-token">API Token</Label>
                <Input
                  id="api-token"
                  type="password"
                  autoComplete="off"
                  placeholder="Paste your API token"
                  value={tokenValue}
                  onChange={(e) => setTokenValue(e.target.value)}
                />
              </div>
              <div className="grid gap-2">
                <Label htmlFor="account-label">Account label (optional)</Label>
                <Input
                  id="account-label"
                  placeholder={tokenPlatform?.name ?? "Account name"}
                  value={accountLabel}
                  onChange={(e) => setAccountLabel(e.target.value)}
                />
              </div>
            </div>
            <div className="flex justify-end gap-2">
              <Button variant="outline" onClick={() => setTokenPlatform(null)}>
                Cancel
              </Button>
              <Button
                onClick={handleTokenConnect}
                disabled={!tokenValue.trim() || connectWithToken.isPending}
              >
                {connectWithToken.isPending ? "Connecting…" : "Connect"}
              </Button>
            </div>
          </DialogContent>
        </Dialog>
      </div>
    </div>
  );
}
