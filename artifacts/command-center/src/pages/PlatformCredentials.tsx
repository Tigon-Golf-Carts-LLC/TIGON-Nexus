import { useListPlatformCredentials, getListPlatformCredentialsQueryKey, useSavePlatformCredential, useTestPlatformCredential, useGetMe } from "@workspace/api-client-react";
import SlackWebhookCard from "@/components/SlackWebhookCard";
import { Card, CardContent, CardDescription, CardHeader, CardTitle, CardFooter } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from "@/components/ui/accordion";
import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useToast } from "@/hooks/use-toast";
import { CheckCircle2, XCircle, Loader2, Copy, Check } from "lucide-react";

export default function PlatformCredentials() {
  const { data: platforms, isLoading } = useListPlatformCredentials();
  const { data: me } = useGetMe();
  const isAdmin = me?.role === "admin";
  const queryClient = useQueryClient();
  const { toast } = useToast();
  
  const saveCredential = useSavePlatformCredential();
  const testCredential = useTestPlatformCredential();

  const [formData, setFormData] = useState<Record<string, { clientId: string, clientSecret: string }>>({});
  const [testing, setTesting] = useState<Record<string, boolean>>({});
  const [copiedUri, setCopiedUri] = useState<string | null>(null);

  const handleCopyUri = async (uri: string, platform: string) => {
    try {
      await navigator.clipboard.writeText(uri);
      setCopiedUri(platform);
      setTimeout(() => setCopiedUri(null), 2000);
    } catch {
      toast({ title: "Couldn't copy", description: "Copy the redirect URI manually.", variant: "destructive" });
    }
  };

  const handleInputChange = (platform: string, field: 'clientId' | 'clientSecret', value: string) => {
    setFormData(prev => ({
      ...prev,
      [platform]: {
        ...prev[platform],
        [field]: value
      }
    }));
  };

  const handleSave = (platform: any) => {
    const data = formData[platform.platform];
    if (!data || !data.clientId || !data.clientSecret) {
      toast({ title: "Error", description: "Client ID and Secret are required", variant: "destructive" });
      return;
    }

    saveCredential.mutate(
      { platform: platform.platform, data },
      {
        onSuccess: () => {
          toast({ title: "Success", description: "Credentials saved successfully" });
          queryClient.invalidateQueries({ queryKey: getListPlatformCredentialsQueryKey() });
          setFormData(prev => {
            const next = { ...prev };
            delete next[platform.platform];
            return next;
          });
        },
        onError: (err: any) => {
          toast({ title: "Error", description: err.message || "Failed to save", variant: "destructive" });
        }
      }
    );
  };

  const handleTest = (platform: string) => {
    setTesting(prev => ({ ...prev, [platform]: true }));
    testCredential.mutate(
      { platform },
      {
        onSuccess: (res) => {
          if (res.success) {
            toast({ title: "Test Passed", description: res.message });
          } else {
            toast({ title: "Test Failed", description: res.message, variant: "destructive" });
          }
          queryClient.invalidateQueries({ queryKey: getListPlatformCredentialsQueryKey() });
        },
        onError: (err: any) => {
          toast({ title: "Error", description: err.message || "Test failed", variant: "destructive" });
        },
        onSettled: () => {
          setTesting(prev => ({ ...prev, [platform]: false }));
        }
      }
    );
  };

  return (
    <div className="space-y-6 max-w-4xl mx-auto">
      <div>
        <h1 className="text-3xl font-bold tracking-tight">Platform Credentials</h1>
        <p className="text-muted-foreground mt-2">Configure OAuth credentials for external platforms.</p>
      </div>

      <div className="space-y-4">
        {isLoading ? (
          <div className="space-y-4">
            <Skeleton className="h-[200px]" />
            <Skeleton className="h-[200px]" />
          </div>
        ) : (
          platforms?.map((platform) => (
            <Card key={platform.platform} className={platform.configured ? "border-primary/50 bg-primary/5" : ""}>
              <CardHeader className="flex flex-row items-center justify-between">
                <div>
                  <CardTitle>{platform.displayName}</CardTitle>
                  <CardDescription>Setup your OAuth app in the {platform.displayName} console</CardDescription>
                </div>
                <div className="flex items-center gap-2">
                  {platform.testPassed === true && <CheckCircle2 className="h-5 w-5 text-emerald-500" />}
                  {platform.testPassed === false && <XCircle className="h-5 w-5 text-destructive" />}
                  <Badge variant={platform.configured ? "default" : "secondary"}>
                    {platform.configured ? "Configured" : "Not Configured"}
                  </Badge>
                </div>
              </CardHeader>
              <CardContent className="space-y-6">
                
                <Accordion type="single" collapsible className="w-full">
                  <AccordionItem value="steps">
                    <AccordionTrigger className="text-sm font-medium">Setup Guide</AccordionTrigger>
                    <AccordionContent>
                      <div className="space-y-4 text-sm text-muted-foreground pl-4">
                        <ol className="list-decimal space-y-2">
                          {platform.setupSteps?.map((step, i) => (
                            <li key={i}>{step}</li>
                          ))}
                        </ol>
                        <div className="mt-4 p-3 bg-muted rounded-md font-mono text-xs">
                          <p className="font-semibold text-foreground mb-1">Authorized Redirect URI:</p>
                          <div className="flex items-center gap-2">
                            <span className="break-all">{platform.redirectUri}</span>
                            <Button
                              type="button"
                              variant="ghost"
                              size="icon"
                              className="h-6 w-6 shrink-0"
                              title="Copy redirect URI"
                              onClick={() => handleCopyUri(platform.redirectUri ?? "", platform.platform)}
                            >
                              {copiedUri === platform.platform ? (
                                <Check className="h-3 w-3 text-emerald-500" />
                              ) : (
                                <Copy className="h-3 w-3" />
                              )}
                            </Button>
                          </div>
                        </div>
                      </div>
                    </AccordionContent>
                  </AccordionItem>
                </Accordion>

                <div className="space-y-4 pt-4 border-t">
                  {platform.managed ? (
                    <div className="space-y-4">
                      <div className="bg-muted p-4 rounded-lg">
                        <h4 className="font-semibold mb-2">Replit Managed AI Integration</h4>
                        <p className="text-sm text-muted-foreground">
                          This platform is powered by Replit AI Integrations. No API keys are required. Usage is billed directly to your Replit credits.
                        </p>
                      </div>
                      <div className="flex gap-2">
                        <Button 
                          variant="secondary" 
                          onClick={() => handleTest(platform.platform)}
                          disabled={testing[platform.platform]}
                        >
                          {testing[platform.platform] && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                          Test Connection
                        </Button>
                      </div>
                    </div>
                  ) : (
                    <>
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                        <div className="space-y-2">
                          <Label htmlFor={`${platform.platform}-clientId`}>Client ID</Label>
                          <Input 
                            id={`${platform.platform}-clientId`} 
                            placeholder={platform.configured ? "••••••••••••••••" : "Enter Client ID"}
                            value={formData[platform.platform]?.clientId || ""}
                            onChange={e => handleInputChange(platform.platform, 'clientId', e.target.value)}
                          />
                        </div>
                        <div className="space-y-2">
                          <Label htmlFor={`${platform.platform}-clientSecret`}>Client Secret</Label>
                          <Input 
                            id={`${platform.platform}-clientSecret`} 
                            type="password"
                            placeholder={platform.configured ? "••••••••••••••••" : "Enter Client Secret"}
                            value={formData[platform.platform]?.clientSecret || ""}
                            onChange={e => handleInputChange(platform.platform, 'clientSecret', e.target.value)}
                          />
                        </div>
                      </div>
                      
                      <div className="flex gap-2">
                        <Button 
                          onClick={() => handleSave(platform)} 
                          disabled={saveCredential.isPending || !formData[platform.platform]?.clientId || !formData[platform.platform]?.clientSecret}
                        >
                          {saveCredential.isPending ? "Saving..." : "Save Credentials"}
                        </Button>
                        
                        {platform.configured && (
                          <Button 
                            variant="secondary" 
                            onClick={() => handleTest(platform.platform)}
                            disabled={testing[platform.platform]}
                          >
                            {testing[platform.platform] && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                            Test Connection
                          </Button>
                        )}
                      </div>
                    </>
                  )}
                </div>
              </CardContent>
            </Card>
          ))
        )}

        {isAdmin && <SlackWebhookCard />}
      </div>
    </div>
  );
}
