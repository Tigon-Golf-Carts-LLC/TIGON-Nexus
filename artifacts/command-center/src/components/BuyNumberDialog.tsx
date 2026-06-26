import { useState } from "react";
import {
  useSearchTwilioNumbers,
  getSearchTwilioNumbersQueryKey,
  usePurchaseTwilioNumber,
  getGetWebsiteQueryKey,
} from "@workspace/api-client-react";
import type { TwilioAvailableNumber } from "@workspace/api-client-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { useToast } from "@/hooks/use-toast";
import { useQueryClient } from "@tanstack/react-query";
import { Search, Loader2, Phone } from "lucide-react";

export function BuyNumberDialog({
  websiteId,
  open,
  onOpenChange,
}: {
  websiteId: number;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { toast } = useToast();
  const queryClient = useQueryClient();

  const [country, setCountry] = useState("US");
  const [areaCode, setAreaCode] = useState("");
  const [contains, setContains] = useState("");
  const [activeSearch, setActiveSearch] = useState<{
    country: string;
    areaCode?: string;
    contains?: string;
  } | null>(null);
  const [pendingNumber, setPendingNumber] = useState<TwilioAvailableNumber | null>(null);

  const searchParams = activeSearch ?? { country: "US" };
  const { data, isFetching, isError } = useSearchTwilioNumbers(searchParams, {
    query: {
      enabled: open && activeSearch !== null,
      queryKey: getSearchTwilioNumbersQueryKey(searchParams),
    },
  });

  const purchase = usePurchaseTwilioNumber();

  const handleSearch = () => {
    setActiveSearch({
      country: country.trim().toUpperCase() || "US",
      areaCode: areaCode.trim() || undefined,
      contains: contains.trim() || undefined,
    });
  };

  const handleConfirmPurchase = () => {
    if (!pendingNumber) return;
    purchase.mutate(
      { data: { websiteId, phoneNumber: pendingNumber.phoneNumber } },
      {
        onSuccess: () => {
          toast({
            title: "Number purchased",
            description: `${pendingNumber.phoneNumber} is now assigned to this asset.`,
          });
          queryClient.invalidateQueries({ queryKey: getGetWebsiteQueryKey(websiteId) });
          setPendingNumber(null);
          onOpenChange(false);
        },
        onError: (err: unknown) => {
          toast({
            title: "Purchase failed",
            description: err instanceof Error ? err.message : "Could not purchase number.",
            variant: "destructive",
          });
          setPendingNumber(null);
        },
      },
    );
  };

  return (
    <>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent className="max-w-2xl">
          <DialogHeader>
            <DialogTitle>Buy a Twilio Number</DialogTitle>
            <DialogDescription>
              Search available phone numbers and purchase one for this asset.
              Purchasing a number bills your Twilio account.
            </DialogDescription>
          </DialogHeader>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-[100px_1fr_1fr_auto] sm:items-end">
            <div className="space-y-1.5">
              <Label htmlFor="bn-country">Country</Label>
              <Input
                id="bn-country"
                value={country}
                onChange={(e) => setCountry(e.target.value)}
                placeholder="US"
                maxLength={2}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="bn-area">Area code</Label>
              <Input
                id="bn-area"
                value={areaCode}
                onChange={(e) => setAreaCode(e.target.value)}
                placeholder="e.g. 415"
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="bn-contains">Contains</Label>
              <Input
                id="bn-contains"
                value={contains}
                onChange={(e) => setContains(e.target.value)}
                placeholder="digits/letters"
              />
            </div>
            <Button onClick={handleSearch} disabled={isFetching}>
              {isFetching ? (
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              ) : (
                <Search className="mr-2 h-4 w-4" />
              )}
              Search
            </Button>
          </div>

          <div className="max-h-72 overflow-auto rounded-md border">
            {activeSearch === null ? (
              <div className="py-10 text-center text-sm text-muted-foreground">
                Enter search criteria and select Search to see available numbers.
              </div>
            ) : isFetching ? (
              <div className="space-y-2 p-3">
                <Skeleton className="h-10 w-full" />
                <Skeleton className="h-10 w-full" />
                <Skeleton className="h-10 w-full" />
              </div>
            ) : isError ? (
              <div className="py-10 text-center text-sm text-muted-foreground">
                Could not load available numbers. Try again.
              </div>
            ) : data && data.numbers.length > 0 ? (
              <ul className="divide-y">
                {data.numbers.map((n) => (
                  <li
                    key={n.phoneNumber}
                    className="flex items-center justify-between gap-3 px-4 py-3"
                  >
                    <div className="flex items-center gap-3">
                      <Phone className="h-4 w-4 text-muted-foreground" />
                      <div>
                        <div className="font-medium">{n.phoneNumber}</div>
                        <div className="text-xs text-muted-foreground">
                          {[n.locality, n.region, n.isoCountry].filter(Boolean).join(", ")}
                        </div>
                      </div>
                    </div>
                    <Button size="sm" variant="outline" onClick={() => setPendingNumber(n)}>
                      Buy
                    </Button>
                  </li>
                ))}
              </ul>
            ) : (
              <div className="py-10 text-center text-sm text-muted-foreground">
                No numbers found for this search.
              </div>
            )}
          </div>
        </DialogContent>
      </Dialog>

      <AlertDialog
        open={pendingNumber !== null}
        onOpenChange={(o) => {
          if (!o) setPendingNumber(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Confirm number purchase</AlertDialogTitle>
            <AlertDialogDescription>
              This will purchase{" "}
              <span className="font-semibold text-foreground">
                {pendingNumber?.phoneNumber}
              </span>{" "}
              and assign it to this asset. Your Twilio account will be charged a
              recurring monthly fee for this number. This action cannot be undone
              automatically.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={purchase.isPending}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={(e) => {
                e.preventDefault();
                handleConfirmPurchase();
              }}
              disabled={purchase.isPending}
            >
              {purchase.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              Confirm purchase
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
