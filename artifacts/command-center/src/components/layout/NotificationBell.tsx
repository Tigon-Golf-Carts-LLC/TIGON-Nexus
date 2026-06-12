import { Link } from "wouter";
import {
  useGetUnreadNotificationCount,
  getGetUnreadNotificationCountQueryKey,
  useListNotifications,
  getListNotificationsQueryKey,
  useMarkNotificationRead,
  useMarkAllNotificationsRead,
  type Notification,
} from "@workspace/api-client-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { ScrollArea } from "@/components/ui/scroll-area";
import { useQueryClient } from "@tanstack/react-query";
import { formatDistanceToNow } from "date-fns";
import { Bell, CheckCheck } from "lucide-react";

const SEVERITY_DOT: Record<string, string> = {
  critical: "bg-destructive",
  high: "bg-orange-500",
  medium: "bg-amber-500",
  low: "bg-sky-500",
  info: "bg-muted-foreground",
};

export default function NotificationBell() {
  const { data: unread } = useGetUnreadNotificationCount({
    query: {
      refetchInterval: 20000,
      queryKey: getGetUnreadNotificationCountQueryKey(),
    },
  });
  const { data: notifications } = useListNotifications(
    { limit: 15 },
    { query: { queryKey: getListNotificationsQueryKey({ limit: 15 }) } },
  );

  const markRead = useMarkNotificationRead();
  const markAll = useMarkAllNotificationsRead();
  const queryClient = useQueryClient();

  const count = unread?.count ?? 0;

  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: getGetUnreadNotificationCountQueryKey() });
    queryClient.invalidateQueries({ queryKey: getListNotificationsQueryKey() });
  };

  const handleClick = (n: Notification) => {
    if (!n.read) {
      markRead.mutate({ id: n.id }, { onSuccess: refresh });
    }
  };

  const handleMarkAll = () => {
    markAll.mutate(undefined as any, { onSuccess: refresh });
  };

  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button variant="ghost" size="icon" className="relative" aria-label="Notifications">
          <Bell className="h-5 w-5" />
          {count > 0 && (
            <span className="absolute -right-0.5 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-destructive px-1 text-[10px] font-bold text-destructive-foreground">
              {count > 99 ? "99+" : count}
            </span>
          )}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-96 p-0">
        <div className="flex items-center justify-between border-b px-4 py-3">
          <div className="font-semibold text-sm">Notifications</div>
          {count > 0 && (
            <Button variant="ghost" size="sm" className="h-7 text-xs" onClick={handleMarkAll} disabled={markAll.isPending}>
              <CheckCheck className="h-3.5 w-3.5 mr-1" /> Mark all read
            </Button>
          )}
        </div>
        <ScrollArea className="max-h-96">
          {!notifications || notifications.length === 0 ? (
            <div className="px-4 py-10 text-center text-sm text-muted-foreground">
              You're all caught up.
            </div>
          ) : (
            <ul className="divide-y">
              {notifications.map((n) => (
                <li key={n.id}>
                  <button
                    type="button"
                    onClick={() => handleClick(n)}
                    className={`flex w-full gap-3 px-4 py-3 text-left hover:bg-accent ${n.read ? "" : "bg-primary/5"}`}
                  >
                    <span className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${SEVERITY_DOT[n.alert.severity] ?? "bg-muted-foreground"}`} />
                    <span className="min-w-0 flex-1">
                      <span className="block text-sm font-medium truncate">{n.alert.title}</span>
                      <span className="block text-xs text-muted-foreground line-clamp-2">{n.alert.message}</span>
                      <span className="mt-1 block text-[10px] text-muted-foreground">
                        {formatDistanceToNow(new Date(n.createdAt), { addSuffix: true })}
                        {n.alert.websiteDomain ? ` · ${n.alert.websiteDomain}` : ""}
                      </span>
                    </span>
                    {!n.read && <span className="mt-1 h-2 w-2 shrink-0 rounded-full bg-primary" />}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </ScrollArea>
        <div className="border-t p-2">
          <Button asChild variant="ghost" size="sm" className="w-full">
            <Link href="/alerts">View all alerts</Link>
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  );
}
