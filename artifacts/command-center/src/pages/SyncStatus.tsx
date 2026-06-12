import { useGetSyncStatus, getGetSyncStatusQueryKey, useTriggerSync } from "@workspace/api-client-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { Skeleton } from "@/components/ui/skeleton";
import { useQueryClient } from "@tanstack/react-query";
import { useToast } from "@/hooks/use-toast";
import { formatDistanceToNow } from "date-fns";
import { RefreshCw, Play, AlertCircle, CheckCircle2 } from "lucide-react";
import { useState, useEffect } from "react";

export default function SyncStatus() {
  const { data: jobs, isLoading } = useGetSyncStatus({
    query: { refetchInterval: 5000, queryKey: getGetSyncStatusQueryKey() } // Poll every 5s
  });
  
  const triggerSync = useTriggerSync();
  const queryClient = useQueryClient();
  const { toast } = useToast();

  const handleTrigger = (source: 'google_search_console' | 'google_analytics' | 'cloudflare' | 'all') => {
    triggerSync.mutate(
      { data: { source } },
      {
        onSuccess: () => {
          toast({ title: "Sync triggered", description: `Started sync for ${source}` });
          queryClient.invalidateQueries({ queryKey: getGetSyncStatusQueryKey() });
        },
        onError: (err: any) => {
          toast({ title: "Failed to trigger sync", description: err.message, variant: "destructive" });
        }
      }
    );
  };

  const isSyncing = jobs?.some(j => j.status === 'pending' || j.status === 'running');

  return (
    <div className="space-y-6 max-w-5xl mx-auto">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-3xl font-bold tracking-tight">Sync Status</h1>
          <p className="text-muted-foreground mt-2">Monitor background jobs and data ingestion.</p>
        </div>
        <Button onClick={() => handleTrigger('all')} disabled={triggerSync.isPending || isSyncing}>
          <Play className="h-4 w-4 mr-2" /> 
          Trigger Full Sync
        </Button>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Recent Sync Jobs</CardTitle>
          <CardDescription>Automatically refreshed every 5 seconds.</CardDescription>
        </CardHeader>
        <CardContent>
          <div className="rounded-md border">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Source</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead className="w-[30%]">Progress</TableHead>
                  <TableHead>Started</TableHead>
                  <TableHead>Duration</TableHead>
                  <TableHead>Details</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {isLoading ? (
                  <TableRow><TableCell colSpan={6} className="text-center py-8"><Skeleton className="h-8 w-full" /></TableCell></TableRow>
                ) : jobs?.length === 0 ? (
                  <TableRow><TableCell colSpan={6} className="text-center py-8 text-muted-foreground">No sync history available.</TableCell></TableRow>
                ) : (
                  jobs?.map((job) => (
                    <TableRow key={job.id}>
                      <TableCell className="font-medium capitalize">{job.source.replace(/_/g, ' ')}</TableCell>
                      <TableCell>
                        <div className="flex items-center gap-2">
                          {job.status === 'completed' && <CheckCircle2 className="h-4 w-4 text-emerald-500" />}
                          {job.status === 'failed' && <AlertCircle className="h-4 w-4 text-destructive" />}
                          {(job.status === 'running' || job.status === 'pending') && <RefreshCw className="h-4 w-4 text-primary animate-spin" />}
                          <span className="capitalize text-sm">{job.status}</span>
                        </div>
                      </TableCell>
                      <TableCell>
                        <div className="flex items-center gap-2">
                          <Progress value={job.progress || (job.status === 'completed' ? 100 : 0)} className="h-2 flex-1" />
                          <span className="text-xs text-muted-foreground w-8">{job.progress ?? 0}%</span>
                        </div>
                      </TableCell>
                      <TableCell className="text-sm text-muted-foreground">
                        {formatDistanceToNow(new Date(job.startedAt), { addSuffix: true })}
                      </TableCell>
                      <TableCell className="text-sm text-muted-foreground">
                        {job.completedAt 
                          ? `${Math.round((new Date(job.completedAt).getTime() - new Date(job.startedAt).getTime()) / 1000)}s`
                          : '-'}
                      </TableCell>
                      <TableCell className="text-xs max-w-[200px] truncate">
                        {job.status === 'failed' && job.errorMessage ? (
                          <span className="text-destructive" title={job.errorMessage}>{job.errorMessage}</span>
                        ) : job.status === 'completed' ? (
                          <span className="text-muted-foreground">
                            {job.propertiesSynced ? `${job.propertiesSynced} updated ` : ''}
                            {job.newPropertiesFound ? `(${job.newPropertiesFound} new)` : ''}
                          </span>
                        ) : '-'}
                      </TableCell>
                    </TableRow>
                  ))
                )}
              </TableBody>
            </Table>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
