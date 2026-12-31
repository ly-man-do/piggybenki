import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Banknote, Bell, Calculator, CalendarCheck, CircleQuestionMark, Ellipsis, House, LogOut, Receipt, Settings as SettingsIcon, User, Zap } from "lucide-react";
import { lazy, Suspense, useEffect, useState, type ReactNode } from "react";
import { Link, Navigate, NavLink, Route, Routes, useLocation, useParams } from "react-router";
import { auth, CallError, useCall } from "./client.ts";
import { Loaded, Loading, Logo, NARROW, Notices, useMedia } from "./components.tsx";
import { Card } from "@/components/ui/card";
import { Sidebar, SidebarContent, SidebarFooter, SidebarGroup, SidebarHeader, SidebarInset, SidebarMenu, SidebarMenuBadge, SidebarMenuButton, SidebarMenuItem, SidebarProvider, SidebarTrigger, useSidebar } from "@/components/ui/sidebar";
import { TooltipProvider } from "@/components/ui/tooltip";
import { BillNotifications, useReminders } from "./notifications.ts";
import { UserContext } from "./session.tsx";
import { showTheme } from "./theme.ts";
import { Welcome } from "./views/Welcome.tsx";
import { Bills } from "./views/Bills.tsx";
import { CheckView } from "./views/CheckView.tsx";
import { ChecksGrid } from "./views/ChecksGrid.tsx";
import { Dashboard } from "./views/Dashboard.tsx";
import { ExpenseView } from "./views/ExpenseView.tsx";
import { Expenses } from "./views/Expenses.tsx";
import { Profile } from "./views/Profile.tsx";
import { Reminders } from "./views/Reminders.tsx";
import { Settings } from "./views/Settings.tsx";
import { SignIn } from "./views/SignIn.tsx";

export function App() {
  const state = useQuery({ queryKey: ["auth"], queryFn: auth.state });
  return (
    <TooltipProvider delay={400}>
      <Loaded query={state}>
        {(s) => (s.signedIn ? <SignedIn /> : <SignIn state={s} />)}
      </Loaded>
    </TooltipProvider>
  );
}

// These bring the chart library with them, so they load when first opened.
const Utilities = lazy(() => import("./views/Utilities.tsx"));
const Import = lazy(() => import("./views/Import.tsx"));
const Estimator = lazy(() => import("./views/Estimator.tsx"));

const NAV = [
  { to: "/", label: "Home", icon: House, main: true, account: false },
  { to: "/income", label: "Income", icon: Banknote, main: true, account: false },
  { to: "/bills", label: "Bills", icon: CalendarCheck, main: true, account: false },
  { to: "/budget", label: "Budget", icon: Receipt, main: true, account: false },
  { to: "/reminders", label: "Reminders", icon: Bell, main: false, account: false },
  { to: "/utilities", label: "Utilities", icon: Zap, main: false, account: false },
  { to: "/estimator", label: "Estimator", icon: Calculator, main: false, account: false },
  { to: "/welcome", label: "How it works", icon: CircleQuestionMark, main: false, account: true },
  { to: "/profile", label: "Profile", icon: User, main: false, account: true },
  { to: "/settings", label: "Settings", icon: SettingsIcon, main: false, account: true },
];

function SignedIn() {
  const queries = useQueryClient();
  const profile = useCall("getProfile", {});
  const narrow = useMedia(NARROW);
  const { theme, themeColor, themeBase } = profile.data?.user ?? {};
  useEffect(() => { if (theme && themeColor && themeBase) showTheme({ theme, themeColor, themeBase }); }, [theme, themeColor, themeBase]);
  const lapsed = profile.error instanceof CallError && profile.error.code === "unauthenticated";
  useEffect(() => { if (lapsed) queries.clear(); }, [lapsed, queries]);
  const signOut = async () => {
    await auth.logout();
    queries.clear();
    location.assign("/");
  };
  const page = (
    <Suspense fallback={<Loading />}>
      <Routes>
        <Route path="/" element={profile.data?.user.welcomed === false ? <Navigate to="/welcome" replace /> : <Dashboard />} />
        <Route path="/welcome" element={<Welcome />} />
        <Route path="/income" element={narrow ? <CheckView id={null} /> : <ChecksGrid />} />
        <Route path="/income/:id" element={<WithId view={CheckView} />} />
        <Route path="/checks/*" element={<Moved from="/checks" to="/income" />} />
        <Route path="/expenses/*" element={<Moved from="/expenses" to="/budget" />} />
        <Route path="/bills" element={<Bills />} />
        <Route path="/budget" element={<Expenses />} />
        <Route path="/budget/:id" element={<WithId view={ExpenseView} />} />
        <Route path="/reminders" element={<Reminders />} />
        <Route path="/utilities" element={<Utilities />} />
        <Route path="/estimator" element={<Estimator />} />
        <Route path="/import" element={<Import />} />
        <Route path="/more" element={<More onSignOut={signOut} />} />
        <Route path="/profile" element={<Profile />} />
        <Route path="/settings" element={<Settings />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </Suspense>
  );

  return (
    <Loaded query={profile}>
      {({ user }) => (
        <UserContext value={user}>
          <Notices>
            <BillNotifications />
            {narrow ? <><main className="px-4 pt-4 pb-28">{page}</main><BottomBar /></> : <SideMenu onSignOut={signOut}>{page}</SideMenu>}
          </Notices>
        </UserContext>
      )}
    </Loaded>
  );
}

const isOpen = (path: string, to: string) => (to === "/" ? path === "/" : path === to || path.startsWith(`${to}/`));

function SideMenu({ onSignOut, children }: { onSignOut: () => void; children: ReactNode }) {
  const [open, setOpen] = useState(localStorage.getItem("savve-menu") !== "closed");
  const change = (next: boolean) => { setOpen(next); localStorage.setItem("savve-menu", next ? "open" : "closed"); };
  return (
    <SidebarProvider open={open} onOpenChange={change}>
      <Sidebar collapsible="icon">
        <SidebarHeader className="flex-row items-center justify-between p-3 group-data-[collapsible=icon]:flex-col group-data-[collapsible=icon]:p-2">
          <span className="flex items-center gap-2 px-1 text-base font-semibold tracking-tight"><Logo /><span className="group-data-[collapsible=icon]:hidden">piggybenki</span></span>
          <MenuToggle />
        </SidebarHeader>
        <SidebarContent><nav aria-label="Main"><MenuGroup items={NAV.filter((n) => !n.account)} /></nav></SidebarContent>
        <SidebarFooter className="p-0">
          <MenuGroup items={NAV.filter((n) => n.account)}>
            <SidebarMenuItem><SidebarMenuButton tooltip="Sign out" onClick={onSignOut}><LogOut aria-hidden /><span>Sign out</span></SidebarMenuButton></SidebarMenuItem>
          </MenuGroup>
        </SidebarFooter>
      </Sidebar>
      <SidebarInset className="min-w-0 px-7 pt-5 pb-12">{children}</SidebarInset>
    </SidebarProvider>
  );
}

function MenuToggle() {
  const label = useSidebar().open ? "Collapse menu" : "Expand menu";
  return <SidebarTrigger aria-label={label} title={label} />;
}

/** How many bills are waiting, read out with the link it sits beside. */
const Waiting = ({ count }: { count: number }) => <span className="sr-only">, {count} {count === 1 ? "bill" : "bills"} to pay</span>;

function MenuGroup({ items, children }: { items: typeof NAV; children?: ReactNode }) {
  const count = useReminders().data?.length ?? 0;
  const { pathname } = useLocation();
  return (
    <SidebarGroup>
      <SidebarMenu>
        {items.map(({ to, label, icon: Icon }) => {
          const active = isOpen(pathname, to);
          const waiting = to === "/reminders" && count > 0;
          return (
            <SidebarMenuItem key={to}>
              <SidebarMenuButton isActive={active} tooltip={waiting ? `${label}, ${count}` : label} render={<Link to={to} aria-current={active ? "page" : undefined} />}><Icon aria-hidden /><span>{label}{waiting && <Waiting count={count} />}</span></SidebarMenuButton>
              {waiting && <><SidebarMenuBadge aria-hidden>{count}</SidebarMenuBadge><span aria-hidden className="pointer-events-none absolute top-1 right-1 hidden size-2 rounded-full bg-primary group-data-[collapsible=icon]:block" /></>}
            </SidebarMenuItem>
          );
        })}
        {children}
      </SidebarMenu>
    </SidebarGroup>
  );
}

const BottomBar = () => {
  const count = useReminders().data?.length ?? 0;
  return <nav aria-label="Main" className="fixed inset-x-0 bottom-0 z-20 flex border-t bg-sidebar px-1.5 pt-1.5 pb-[calc(0.375rem+env(safe-area-inset-bottom))] text-sidebar-foreground">
    {[...NAV.filter((n) => n.main), { to: "/more", label: "More", icon: Ellipsis }].map(({ to, label, icon: Icon }) => (
      <NavLink key={to} to={to} end={to === "/"} className="flex flex-1 flex-col items-center gap-0.5 rounded-lg py-1.5 text-xs text-muted-foreground outline-none focus-visible:ring-3 focus-visible:ring-ring/50 aria-[current=page]:bg-sidebar-accent aria-[current=page]:font-medium aria-[current=page]:text-sidebar-accent-foreground"><span className="relative"><Icon aria-hidden className="size-[18px]" />{to === "/more" && count > 0 && <span aria-hidden className="absolute -top-1.5 left-3 min-w-4 rounded-full bg-primary px-1 text-center text-[10px] leading-4 text-primary-foreground tabular-nums">{count}</span>}</span><span>{label}{to === "/more" && count > 0 && <Waiting count={count} />}</span></NavLink>
    ))}
  </nav>;
};

/** The rest of the menu, on screens too narrow to show it all. */
function More({ onSignOut }: { onSignOut: () => void }) {
  const count = useReminders().data?.length ?? 0;
  const row = "flex h-12 w-full items-center gap-3 px-4 outline-none hover:bg-muted focus-visible:bg-muted [&>svg]:size-[18px] [&>svg]:text-muted-foreground";
  return (
    <div className="grid gap-4">
      <h1>More</h1>
      <Card className="py-0">
        <ul className="divide-y">
          {NAV.filter((n) => !n.main).map(({ to, label, icon: Icon }) => <li key={to}><Link className={row} to={to}><Icon aria-hidden />{label}{to === "/reminders" && count > 0 && <><span aria-hidden className="ml-auto text-muted-foreground tabular-nums">{count}</span><Waiting count={count} /></>}</Link></li>)}
          <li><button type="button" className={row} onClick={onSignOut}><LogOut aria-hidden />Sign out</button></li>
        </ul>
      </Card>
    </div>
  );
}

/** Income used to be called Checks, and Budget was Expenses, so old bookmarks still open. */
function Moved({ from, to }: { from: string; to: string }) {
  const { pathname, search } = useLocation();
  return <Navigate to={to + pathname.slice(from.length) + search} replace />;
}

function WithId({ view: View }: { view: (props: { id: number }) => ReactNode }) {
  const id = Number(useParams().id);
  return Number.isSafeInteger(id) && id > 0 ? <View key={id} id={id} /> : <Navigate to="/income" replace />;
}
