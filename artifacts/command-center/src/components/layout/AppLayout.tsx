import { ReactNode, useState, useEffect } from "react";
import { Link, useLocation } from "wouter";
import { useClerk } from "@clerk/react";
import { useGetMe } from "@workspace/api-client-react";
import { getStoredTheme, setStoredTheme, type Theme } from "@/lib/theme";
import {
  LayoutDashboard,
  Globe,
  Link as LinkIcon,
  Settings,
  Mail,
  Users,
  RefreshCw,
  LogOut,
  Moon,
  Sun,
  Radar,
  Newspaper,
  TrendingUp,
  Cpu,
  Layers,
  Send,
  ScrollText,
  Bot,
  BellRing,
  ShieldAlert,
  Wrench,
  Sparkles,
  Link2,
  Megaphone,
  Archive,
  CalendarClock,
  Star,
  FileBarChart,
  PhoneCall,
  Rocket,
  Swords,
  Orbit,
  FileCode2,
  AudioLines,
  Briefcase
} from "lucide-react";
import { Volume2 } from "lucide-react";
import NexusDock from "@/components/nexus/NexusDock";
import NotificationBell from "./NotificationBell";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarProvider,
  SidebarTrigger,
  useSidebar,
} from "@/components/ui/sidebar";
import { Button } from "@/components/ui/button";

interface AppLayoutProps {
  children: ReactNode;
}

export default function AppLayout({ children }: AppLayoutProps) {
  const [location] = useLocation();
  const { signOut } = useClerk();
  const { data: user } = useGetMe();

  const handleLogout = () => {
    signOut({ redirectUrl: "/" });
  };

  const [theme, setTheme] = useState<Theme>(() => getStoredTheme());

  const toggleTheme = () => {
    const next: Theme = theme === "dark" ? "light" : "dark";
    setStoredTheme(next);
    setTheme(next);
  };

  return (
    <SidebarProvider>
      <CloseMobileNavOnRoute />
      <div className="flex min-h-[100dvh] w-full bg-background">
        <Sidebar className="border-r border-border">
          <SidebarHeader className="flex items-center justify-between px-4 py-4">
            <div className="flex items-center space-x-2">
              <div className="h-6 w-6 rounded bg-primary flex items-center justify-center">
                <span className="text-primary-foreground font-bold text-xs">TN</span>
              </div>
              <span className="text-sm font-bold uppercase tracking-wider text-foreground">TIGON Nexus</span>
            </div>
          </SidebarHeader>
          
          <SidebarContent>
            <SidebarGroup>
              <SidebarGroupLabel>Main</SidebarGroupLabel>
              <SidebarGroupContent>
                <SidebarMenu>
                  <SidebarMenuItem>
                    <SidebarMenuButton asChild isActive={location === "/dashboard"}>
                      <Link href="/dashboard">
                        <LayoutDashboard />
                        <span>Dashboard</span>
                      </Link>
                    </SidebarMenuButton>
                  </SidebarMenuItem>
                  <SidebarMenuItem>
                    <SidebarMenuButton asChild isActive={location === "/nexus/console"}>
                      <Link href="/nexus/console">
                        <AudioLines />
                        <span>NEXUS Assistant</span>
                      </Link>
                    </SidebarMenuButton>
                  </SidebarMenuItem>
                  <SidebarMenuItem>
                    <SidebarMenuButton asChild isActive={location === "/assets"}>
                      <Link href="/assets">
                        <Layers />
                        <span>Digital Assets</span>
                      </Link>
                    </SidebarMenuButton>
                  </SidebarMenuItem>
                  <SidebarMenuItem>
                    <SidebarMenuButton asChild isActive={location === "/competitors"}>
                      <Link href="/competitors">
                        <Swords />
                        <span>Competitors</span>
                      </Link>
                    </SidebarMenuButton>
                  </SidebarMenuItem>
                  <SidebarMenuItem>
                    <SidebarMenuButton asChild isActive={location === "/digest"}>
                      <Link href="/digest">
                        <Newspaper />
                        <span>AI Digest</span>
                      </Link>
                    </SidebarMenuButton>
                  </SidebarMenuItem>
                  <SidebarMenuItem>
                    <SidebarMenuButton asChild isActive={location === "/results"}>
                      <Link href="/results">
                        <TrendingUp />
                        <span>AI Results</span>
                      </Link>
                    </SidebarMenuButton>
                  </SidebarMenuItem>
                  <SidebarMenuItem>
                    <SidebarMenuButton asChild isActive={location === "/search-surfaces"}>
                      <Link href="/search-surfaces">
                        <Layers />
                        <span>Search Surfaces</span>
                      </Link>
                    </SidebarMenuButton>
                  </SidebarMenuItem>
                  <SidebarMenuItem>
                    <SidebarMenuButton asChild isActive={location === "/discoveries"}>
                      <Link href="/discoveries">
                        <Radar />
                        <span>Discoveries</span>
                      </Link>
                    </SidebarMenuButton>
                  </SidebarMenuItem>
                  <SidebarMenuItem>
                    <SidebarMenuButton asChild isActive={location === "/changelog"}>
                      <Link href="/changelog">
                        <CalendarClock />
                        <span>Change Log</span>
                      </Link>
                    </SidebarMenuButton>
                  </SidebarMenuItem>
                  <SidebarMenuItem>
                    <SidebarMenuButton asChild isActive={location === "/technical"}>
                      <Link href="/technical">
                        <Wrench />
                        <span>Technical Issues</span>
                      </Link>
                    </SidebarMenuButton>
                  </SidebarMenuItem>
                  <SidebarMenuItem>
                    <SidebarMenuButton asChild isActive={location === "/ai-search"}>
                      <Link href="/ai-search">
                        <Sparkles />
                        <span>AI Search</span>
                      </Link>
                    </SidebarMenuButton>
                  </SidebarMenuItem>
                  <SidebarMenuItem>
                    <SidebarMenuButton asChild isActive={location === "/paid"}>
                      <Link href="/paid">
                        <Megaphone />
                        <span>Paid Channels</span>
                      </Link>
                    </SidebarMenuButton>
                  </SidebarMenuItem>
                  <SidebarMenuItem>
                    <SidebarMenuButton asChild isActive={location === "/reviews"}>
                      <Link href="/reviews">
                        <Star />
                        <span>Reviews</span>
                      </Link>
                    </SidebarMenuButton>
                  </SidebarMenuItem>
                  <SidebarMenuItem>
                    <SidebarMenuButton asChild isActive={location === "/archive"}>
                      <Link href="/archive">
                        <Archive />
                        <span>Historical Archive</span>
                      </Link>
                    </SidebarMenuButton>
                  </SidebarMenuItem>
                  <SidebarMenuItem>
                    <SidebarMenuButton asChild isActive={location === "/connections"}>
                      <Link href="/connections">
                        <LinkIcon />
                        <span>Connections</span>
                      </Link>
                    </SidebarMenuButton>
                  </SidebarMenuItem>
                  <SidebarMenuItem>
                    <SidebarMenuButton asChild isActive={location === "/replit-projects"}>
                      <Link href="/replit-projects">
                        <Rocket />
                        <span>Replit Projects</span>
                      </Link>
                    </SidebarMenuButton>
                  </SidebarMenuItem>
                  <SidebarMenuItem>
                    <SidebarMenuButton asChild isActive={location === "/publisher"}>
                      <Link href="/publisher">
                        <Send />
                        <span>Publisher</span>
                      </Link>
                    </SidebarMenuButton>
                  </SidebarMenuItem>
                  <SidebarMenuItem>
                    <SidebarMenuButton asChild isActive={location === "/attribution"}>
                      <Link href="/attribution">
                        <Link2 />
                        <span>Attribution</span>
                      </Link>
                    </SidebarMenuButton>
                  </SidebarMenuItem>
                  <SidebarMenuItem>
                    <SidebarMenuButton asChild isActive={location === "/alerts"}>
                      <Link href="/alerts">
                        <ShieldAlert />
                        <span>Alerts</span>
                      </Link>
                    </SidebarMenuButton>
                  </SidebarMenuItem>
                  <SidebarMenuItem>
                    <SidebarMenuButton asChild isActive={location === "/geo"}>
                      <Link href="/geo">
                        <Orbit />
                        <span>GEO Tool</span>
                      </Link>
                    </SidebarMenuButton>
                  </SidebarMenuItem>
                  <SidebarMenuItem>
                    <SidebarMenuButton asChild isActive={location === "/sales"}>
                      <Link href="/sales">
                        <Briefcase />
                        <span>AI Sales Team</span>
                      </Link>
                    </SidebarMenuButton>
                  </SidebarMenuItem>
                  <SidebarMenuItem>
                    <SidebarMenuButton asChild isActive={location === "/skills"}>
                      <Link href="/skills">
                        <FileCode2 />
                        <span>Skills</span>
                      </Link>
                    </SidebarMenuButton>
                  </SidebarMenuItem>
                  <SidebarMenuItem>
                    <SidebarMenuButton asChild isActive={location === "/reports"}>
                      <Link href="/reports">
                        <FileBarChart />
                        <span>Reports</span>
                      </Link>
                    </SidebarMenuButton>
                  </SidebarMenuItem>
                </SidebarMenu>
              </SidebarGroupContent>
            </SidebarGroup>

            <SidebarGroup>
              <SidebarGroupLabel>Settings</SidebarGroupLabel>
              <SidebarGroupContent>
                <SidebarMenu>
                  <SidebarMenuItem>
                    <SidebarMenuButton asChild isActive={location === "/settings/connect-claude"}>
                      <Link href="/settings/connect-claude">
                        <Bot />
                        <span>Connect to Claude</span>
                      </Link>
                    </SidebarMenuButton>
                  </SidebarMenuItem>
                  <SidebarMenuItem>
                    <SidebarMenuButton asChild isActive={location === "/settings/twilio"}>
                      <Link href="/settings/twilio">
                        <PhoneCall />
                        <span>Call Tracking</span>
                      </Link>
                    </SidebarMenuButton>
                  </SidebarMenuItem>
                  <SidebarMenuItem>
                    <SidebarMenuButton asChild isActive={location === "/settings/platform-credentials"}>
                      <Link href="/settings/platform-credentials">
                        <Settings />
                        <span>Platform Credentials</span>
                      </Link>
                    </SidebarMenuButton>
                  </SidebarMenuItem>
                  <SidebarMenuItem>
                    <SidebarMenuButton asChild isActive={location === "/settings/users"}>
                      <Link href="/settings/users">
                        <Users />
                        <span>Users</span>
                      </Link>
                    </SidebarMenuButton>
                  </SidebarMenuItem>
                  <SidebarMenuItem>
                    <SidebarMenuButton asChild isActive={location === "/settings/sync"}>
                      <Link href="/settings/sync">
                        <RefreshCw />
                        <span>Sync Status</span>
                      </Link>
                    </SidebarMenuButton>
                  </SidebarMenuItem>
                  {user?.role === 'admin' && (
                    <SidebarMenuItem>
                      <SidebarMenuButton asChild isActive={location === "/settings/utm"}>
                        <Link href="/settings/utm">
                          <Link2 />
                          <span>UTM Settings</span>
                        </Link>
                      </SidebarMenuButton>
                    </SidebarMenuItem>
                  )}
                  <SidebarMenuItem>
                    <SidebarMenuButton asChild isActive={location === "/settings/nexus"}>
                      <Link href="/settings/nexus">
                        <Volume2 />
                        <span>NEXUS Voice</span>
                      </Link>
                    </SidebarMenuButton>
                  </SidebarMenuItem>
                  <SidebarMenuItem>
                    <SidebarMenuButton asChild isActive={location === "/settings/nexus-google"}>
                      <Link href="/settings/nexus-google">
                        <Mail />
                        <span>My Gmail and Calendar</span>
                      </Link>
                    </SidebarMenuButton>
                  </SidebarMenuItem>
                  <SidebarMenuItem>
                    <SidebarMenuButton asChild isActive={location === "/settings/alerts"}>
                      <Link href="/settings/alerts">
                        <BellRing />
                        <span>Alert Preferences</span>
                      </Link>
                    </SidebarMenuButton>
                  </SidebarMenuItem>
                  {user?.role === 'admin' && (
                    <SidebarMenuItem>
                      <SidebarMenuButton asChild isActive={location === "/settings/ai-usage"}>
                        <Link href="/settings/ai-usage">
                          <Cpu />
                          <span>AI Usage</span>
                        </Link>
                      </SidebarMenuButton>
                    </SidebarMenuItem>
                  )}
                  {user?.role === 'admin' && (
                    <SidebarMenuItem>
                      <SidebarMenuButton asChild isActive={location === "/settings/audit"}>
                        <Link href="/settings/audit">
                          <ScrollText />
                          <span>Audit Log</span>
                        </Link>
                      </SidebarMenuButton>
                    </SidebarMenuItem>
                  )}
                </SidebarMenu>
              </SidebarGroupContent>
            </SidebarGroup>
          </SidebarContent>

          <SidebarFooter>
            <SidebarMenu>
              <SidebarMenuItem>
                <SidebarMenuButton onClick={toggleTheme}>
                  <Sun className="h-4 w-4 dark:hidden" />
                  <Moon className="h-4 w-4 hidden dark:block" />
                  <span>{theme === "dark" ? "Light Mode" : "Dark Mode"}</span>
                </SidebarMenuButton>
              </SidebarMenuItem>
              <SidebarMenuItem>
                <SidebarMenuButton onClick={handleLogout} className="text-destructive">
                  <LogOut className="h-4 w-4" />
                  <span>Logout</span>
                </SidebarMenuButton>
              </SidebarMenuItem>
            </SidebarMenu>
          </SidebarFooter>
        </Sidebar>

        <main className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden" data-testid="app-main">
          <header className="sticky top-0 z-30 flex h-14 shrink-0 items-center gap-1 border-b border-border bg-background/95 pl-[max(1rem,env(safe-area-inset-left))] pr-[max(1rem,env(safe-area-inset-right))] backdrop-blur lg:px-6">
            <SidebarTrigger className="-ml-2 mr-2 h-10 w-10 md:h-7 md:w-7" aria-label="Open navigation" data-testid="button-sidebar-trigger" />
            <span className="truncate text-xs font-bold uppercase tracking-wider text-foreground md:hidden">TIGON Nexus</span>
            <div className="flex-1" />
            <NexusDock />
            <NotificationBell />
          </header>
          <div className="app-page min-w-0 flex-1 overflow-auto p-3 pb-[max(1.5rem,env(safe-area-inset-bottom))] sm:p-4 md:p-6 lg:p-8">
            {children}
          </div>
        </main>
      </div>
    </SidebarProvider>
  );
}

export function CloseMobileNavOnRoute() {
  const [location] = useLocation();
  const { isMobile, setOpenMobile } = useSidebar();
  useEffect(() => {
    if (isMobile) setOpenMobile(false);
  }, [location, isMobile, setOpenMobile]);
  return null;
}
