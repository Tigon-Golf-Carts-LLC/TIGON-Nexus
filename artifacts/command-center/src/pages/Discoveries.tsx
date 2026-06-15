import { useState } from "react";
import { 
  useListDiscoveries, 
  getListDiscoveriesQueryKey,
  useRunDiscovery,
  useUpdateDiscovery,
  useGetMe
} from "@workspace/api-client-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle, CardFooter } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { useQueryClient } from "@tanstack/react-query";
import { Radar, Plus, Check, X, Search, AlertCircle, Globe } from "lucide-react";
import { SiGooglesearchconsole, SiCloudflare } from "react-icons/si";
import { format, parseISO } from "date-fns";

export default function Discoveries() {
  const { data: discoveries, isLoading } = useListDiscoveries();
  const { data: me } = useGetMe();
  const isAdmin = me?.role === "admin";
  const queryClient = useQueryClient();
  const runDiscovery = useRunDiscovery();
  const updateDiscovery = useUpdateDiscovery();

  const [filter, setFilter] = useState<'new' | 'reviewed' | 'dismissed' | 'merged' | 'all'>('new');

  const handleRunScan = () => {
    runDiscovery.mutate(undefined, {
      onSuccess: () => {
        queryClient.invalidateQueries({ queryKey: getListDiscoveriesQueryKey() });
      }
    });
  };

  const handleUpdateStatus = (id: number, status: 'reviewed' | 'dismissed' | 'merged') => {
    updateDiscovery.mutate(
      { discoveryId: id, data: { status } },
      {
        onSuccess: () => {
          queryClient.invalidateQueries({ queryKey: getListDiscoveriesQueryKey() });
        }
      }
    );
  };

  const getSourceIcon = (source: string) => {
    switch (source) {
      case 'google_search_console': return <SiGooglesearchconsole className="h-5 w-5 text-[#4285F4]" />;
      case 'cloudflare': return <SiCloudflare className="h-5 w-5 text-[#F38020]" />;
      case 'bing_webmaster': return <Globe className="h-5 w-5 text-[#00898A]" />;
      default: return <Search className="h-5 w-5 text-muted-foreground" />;
    }
  };

  const getSourceName = (source: string) => {
    return source.split('_').map(w => w.charAt(0).toUpperCase() + w.slice(1)).join(' ');
  };

  const filteredDiscoveries = discoveries?.filter(d => filter === 'all' || d.status === filter) || [];

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-3xl font-bold tracking-tight">Discoveries</h1>
          <p className="text-muted-foreground mt-2">New digital properties found across your connected platforms.</p>
        </div>
        {isAdmin && (
          <Button onClick={handleRunScan} disabled={runDiscovery.isPending}>
            <Radar className={`h-4 w-4 mr-2 ${runDiscovery.isPending ? 'animate-spin' : ''}`} />
            Run Scan
          </Button>
        )}
      </div>

      <div className="flex gap-2 pb-2 overflow-x-auto">
        {(['new', 'reviewed', 'dismissed', 'merged', 'all'] as const).map(f => (
          <Button
            key={f}
            variant={filter === f ? "default" : "outline"}
            size="sm"
            onClick={() => setFilter(f)}
            className="capitalize"
          >
            {f}
          </Button>
        ))}
      </div>

      <div className="grid gap-4">
        {isLoading ? (
          Array(3).fill(0).map((_, i) => <Skeleton key={i} className="h-32 w-full" />)
        ) : filteredDiscoveries.length === 0 ? (
          <Card className="flex flex-col items-center justify-center py-12 text-center bg-muted/20 border-dashed">
            <div className="p-4 bg-muted rounded-full mb-4">
              <Search className="h-8 w-8 text-muted-foreground" />
            </div>
            <h3 className="text-lg font-medium">No {filter !== 'all' ? filter : ''} discoveries found</h3>
            <p className="text-sm text-muted-foreground mt-1 max-w-sm">
              We haven't found any new properties. Run a scan to check connected platforms for unmanaged websites.
            </p>
          </Card>
        ) : (
          filteredDiscoveries.map(discovery => (
            <Card key={discovery.id} className="transition-all hover:bg-muted/10">
              <CardContent className="p-6">
                <div className="flex flex-col sm:flex-row gap-6 justify-between sm:items-center">
                  <div className="flex items-start gap-4">
                    <div className="p-2.5 bg-background border rounded-md shrink-0">
                      {getSourceIcon(discovery.source)}
                    </div>
                    <div className="space-y-1">
                      <div className="flex items-center gap-2">
                        <h3 className="text-lg font-bold">{discovery.domain}</h3>
                        <Badge variant={discovery.status === 'new' ? 'default' : 'secondary'} className="capitalize">
                          {discovery.status}
                        </Badge>
                      </div>
                      <div className="text-sm text-muted-foreground flex flex-wrap items-center gap-x-3 gap-y-1">
                        <span>Found via {getSourceName(discovery.source)}</span>
                        <span>•</span>
                        <span>{format(parseISO(discovery.discoveredAt), "MMM d, yyyy")}</span>
                      </div>
                      {discovery.message && (
                        <p className="text-sm mt-2">{discovery.message}</p>
                      )}
                    </div>
                  </div>
                  
                  {discovery.status === 'new' && (
                    <div className="flex items-center gap-2 shrink-0">
                      <Button variant="outline" size="sm" className="text-destructive hover:text-destructive" onClick={() => handleUpdateStatus(discovery.id, 'dismissed')}>
                        <X className="h-4 w-4 mr-2" /> Dismiss
                      </Button>
                      <Button size="sm" onClick={() => handleUpdateStatus(discovery.id, 'reviewed')}>
                        <Check className="h-4 w-4 mr-2" /> Mark Reviewed
                      </Button>
                    </div>
                  )}
                </div>
              </CardContent>
            </Card>
          ))
        )}
      </div>
    </div>
  );
}