import { useListConnections, getListConnectionsQueryKey, useInitiateOAuth, useRefreshConnection, useDeleteConnection } from "@workspace/api-client-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle, CardFooter } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { useQueryClient } from "@tanstack/react-query";
import { Link2, AlertCircle, RefreshCw, Trash2, Plus, Search, Globe, ShoppingBag, Megaphone, Phone, Star } from "lucide-react";
import { SiGoogle, SiGoogleanalytics, SiCloudflare, SiYandexcloud, SiYoutube, SiX, SiMeta, SiGoogleads, SiGooglemaps } from "react-icons/si";
import { FaLinkedin } from "react-icons/fa6";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { useEffect, useState } from "react";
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
  const deleteConnection = useDeleteConnection();
  const { toast } = useToast();

  const [isDialogOpen, setIsDialogOpen] = useState(false);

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
        denied: "You cancelled the authorization on Google.",
        domain: "That Google account isn't on the @tigongolfcarts.com domain.",
        credentials:
          "Google isn't configured yet. An admin needs to add OAuth credentials under Settings → Platform Credentials.",
        auth: "Your session expired. Please sign in again and retry.",
        state: "The authorization couldn't be verified. Please start the connection again.",
        state_expired: "The authorization link expired. Please start the connection again.",
        user_mismatch: "The authorization didn't match your account. Please start the connection again.",
        unsupported: "This platform can't be connected automatically yet.",
        token_exchange: "Google rejected the authorization. Double-check the OAuth credentials and redirect URI.",
      };
      toast({
        title: "Couldn't connect account",
        description: messages[reason ?? ""] ?? "Something went wrong during authorization. Please try again.",
        variant: "destructive",
      });
    }

    params.delete("connect");
    params.delete("reason");
    params.delete("platform");
    const qs = params.toString();
    window.history.replaceState({}, "", window.location.pathname + (qs ? `?${qs}` : ""));
  }, [toast, queryClient]);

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
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-3xl font-bold tracking-tight">Connections</h1>
          <p className="text-muted-foreground mt-2">Manage integrations with external marketing platforms.</p>
        </div>
      </div>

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
                  <Button size="sm" onClick={() => handleConnect(conn.platform)}>
                    <RefreshCw className="h-4 w-4 mr-2" /> Reconnect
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
                        // For token-based platforms in Phase 2, we would route to the credentials page
                        // but since we're just wiring the picker, we can alert or redirect to settings
                        window.location.href = "/settings/platform-credentials";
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
      </div>
    </div>
  );
}
