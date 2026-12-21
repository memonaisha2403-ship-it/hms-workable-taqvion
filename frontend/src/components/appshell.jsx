import { useEffect, useState } from "react";
import { NavLink, Outlet, useNavigate } from "react-router-dom";
import { LayoutDashboard, Stethoscope, CalendarClock, Users, FlaskConical, Pill, Receipt, MessageSquare, UserCog, Settings, Briefcase,
  Bell, Search, LogOut, Menu, Wifi, WifiOff, RefreshCw, Building2 } from "lucide-react";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger, DropdownMenuLabel, DropdownMenuSeparator } from "@/components/ui/dropdown-menu";
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet";
import { useAuth } from "@/context/authcontext";
import { useQ } from "@/lib/api";
import { useNetStatus } from "@/lib/offline";
import { Logo } from "./common";
import { InstallButton, UpdateBanner, InstallReminder } from "./installapp";

const NAV = [
  { to: "/founder", label: "Hospitals", icon: Building2, show: (r) => r === "founder" },
  { to: "/dashboard", label: "Dashboard", icon: LayoutDashboard, mod: "dashboard" },
  { to: "/doctor", label: "Doctor Desk", icon: Stethoscope, show: (r) => r === "doctor" },
  { to: "/appointments", label: "Appointments & Queue", icon: CalendarClock, mod: "appointments" },
  { to: "/patients", label: "Patients", icon: Users, mod: "patients" },
  { to: "/lab", label: "Laboratory", icon: FlaskConical, mod: "lab" },
  { to: "/pharmacy", label: "Pharmacy", icon: Pill, mod: "pharmacy" },
  { to: "/billing", label: "Billing", icon: Receipt, mod: "billing" },
  { to: "/communications", label: "Communications", icon: MessageSquare, mod: "communications" },
  { to: "/staff", label: "Staff & Departments", icon: UserCog, mod: "staff" },
  { to: "/settings", label: "Settings & Reports", icon: Settings, mod: "settings" },
  { to: "/my-work", label: "My Work", icon: Briefcase, show: (r) => r !== "founder" },
];

function useNav() {
  const { user, can } = useAuth();
  return NAV.filter((n) => (n.show ? n.show(user.role) : can(n.mod)));
}

const NavItems = ({ onClick }) => (
  <nav className="flex flex-col gap-1">
    {useNav().map((n) => (
      <NavLink key={n.to} to={n.to} onClick={onClick} data-testid={`nav-${n.to.slice(1)}`}
        className={({ isActive }) => `flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium transition-colors ${isActive ? "bg-[#E8F8FC] text-[#0B1B3A] shadow-[inset_3px_0_0_#12D9FF]" : "text-[#475569] hover:bg-[#F5F9FC] hover:text-[#0B1B3A]"}`}>
        <n.icon size={18} /> {n.label}
      </NavLink>
    ))}
  </nav>
);

function NetPill() {
  const { online, pending, syncing } = useNetStatus();
  const cls = online ? "bg-emerald-50 text-emerald-700" : "bg-amber-50 text-amber-700";
  return (
    <span data-testid="net-status" className={`hidden sm:inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold ${cls}`}>
      {syncing ? <RefreshCw size={12} className="animate-spin" /> : online ? <Wifi size={12} /> : <WifiOff size={12} />}
      {syncing ? "Syncing" : online ? (pending ? `${pending} to sync` : "Online") : `Offline${pending ? ` · ${pending} queued` : ""}`}
    </span>
  );
}

function Notifications() {
  const { user } = useAuth();
  const nav = useNavigate();
  const { data = [] } = useQ(user.role === "founder" ? null : "/notifications", null, { live: true });
  return (
    <DropdownMenu>
      <DropdownMenuTrigger className="relative p-2 rounded-lg hover:bg-[#F5F9FC]" data-testid="notifications-button">
        <Bell size={18} />
        {data.length > 0 && <span className="absolute -top-0.5 -right-0.5 min-w-4 h-4 px-1 text-[10px] rounded-full bg-[#12D9FF] text-[#0B1B3A] font-bold flex items-center justify-center" data-testid="notifications-count">{data.length}</span>}
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-72">
        <DropdownMenuLabel>Notifications</DropdownMenuLabel>
        <DropdownMenuSeparator />
        {data.length === 0 && <p className="px-2 py-3 text-sm text-[#94A3B8]">You're all caught up</p>}
        {data.map((n, i) => <DropdownMenuItem key={i} onClick={() => nav(n.link)} data-testid={`notification-${n.type}`}>{n.text}</DropdownMenuItem>)}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function useIdleLogout(logout, minutes = 30) {
  useEffect(() => {
    let t;
    const reset = () => { clearTimeout(t); t = setTimeout(logout, minutes * 60000); };
    const ev = ["mousemove", "keydown", "touchstart", "click"];
    ev.forEach((e) => window.addEventListener(e, reset));
    reset();
    return () => { clearTimeout(t); ev.forEach((e) => window.removeEventListener(e, reset)); };
  }, [logout, minutes]);
}

function Header({ onMenu }) {
  const { user, hospital, logout } = useAuth();
  const nav = useNavigate();
  const [q, setQ] = useState("");
  const canSearch = useAuth().can("patients");
  return (
    <header className="h-16 bg-white/95 backdrop-blur-md border-b border-[#E2E8F0] px-4 sm:px-6 flex items-center justify-between gap-3 sticky top-0 z-20 no-print">
      <div className="flex items-center gap-3 min-w-0">
        <button className="md:hidden p-2 -ml-2" onClick={onMenu} data-testid="mobile-menu-button"><Menu size={20} /></button>
        <div className="min-w-0">
          <p className="font-semibold truncate text-[#0B1B3A]" data-testid="header-hospital-name">{hospital?.name || "TAQVION Platform"}</p>
          <p className="text-xs text-[#94A3B8] truncate">{hospital ? `Code ${hospital.code}` : "Founder console"}</p>
        </div>
      </div>
      {canSearch && (
        <form className="hidden lg:flex items-center flex-1 max-w-md relative" onSubmit={(e) => { e.preventDefault(); nav(`/patients?q=${encodeURIComponent(q)}`); }}>
          <Search size={16} className="absolute left-3 text-[#94A3B8]" />
          <input className="tq-input pl-9 bg-[#F5F9FC]" placeholder="Search patients by name, mobile or UHID" value={q} onChange={(e) => setQ(e.target.value)} data-testid="global-search-input" />
        </form>
      )}
      <div className="flex items-center gap-2">
        <InstallButton compact variant="ghost" />
        <NetPill />
        <Notifications />
        <DropdownMenu>
          <DropdownMenuTrigger className="flex items-center gap-2 pl-2" data-testid="profile-menu-button">
            <span className="w-9 h-9 rounded-full bg-[#0B1B3A] text-white flex items-center justify-center text-sm font-semibold">{user.name?.[0]}</span>
            <span className="hidden sm:block text-left">
              <span className="block text-sm font-semibold leading-tight">{user.name}</span>
              <span className="block text-xs text-[#94A3B8] capitalize">{user.role === "staff" ? "Staff" : user.role}</span>
            </span>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            {user.role !== "founder" && <DropdownMenuItem onClick={() => nav("/my-work")} data-testid="profile-my-work">My work & security</DropdownMenuItem>}
            <DropdownMenuItem onClick={logout} data-testid="logout-button"><LogOut size={14} className="mr-2" /> Sign out</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </header>
  );
}

function BottomNav({ onMore }) {
  const items = useNav().slice(0, 4);
  return (
    <nav className="md:hidden fixed bottom-0 inset-x-0 h-16 bg-white border-t border-[#E2E8F0] flex items-center justify-around z-40 no-print" style={{ paddingBottom: "env(safe-area-inset-bottom)" }}>
      {items.map((n) => (
        <NavLink key={n.to} to={n.to} data-testid={`bottom-nav-${n.to.slice(1)}`} className={({ isActive }) => `flex flex-col items-center gap-0.5 text-[11px] font-medium px-2 ${isActive ? "text-[#0B1B3A]" : "text-[#94A3B8]"}`}>
          <n.icon size={20} /> {n.label.split(" ")[0]}
        </NavLink>
      ))}
      <button onClick={onMore} className="flex flex-col items-center gap-0.5 text-[11px] font-medium text-[#94A3B8]" data-testid="bottom-nav-more"><Menu size={20} /> More</button>
    </nav>
  );
}

export default function AppShell() {
  const { logout, user } = useAuth();
  const [open, setOpen] = useState(false);
  useIdleLogout(logout);
  return (
    <div className="h-screen flex overflow-hidden bg-[#F5F9FC]">
      <aside className="w-64 bg-white border-r border-[#E2E8F0] flex-col shrink-0 hidden md:flex no-print">
        <div className="h-16 flex items-center gap-3 px-5 border-b border-[#E2E8F0]">
          <Logo size={36} />
          <div><p className="font-extrabold tracking-tight leading-none">TAQVION</p><p className="text-[11px] font-semibold text-[#007A99] tracking-[0.2em]">HMS</p></div>
        </div>
        <div className="flex-1 overflow-y-auto p-3"><NavItems /></div>
        <p className="p-4 text-[11px] text-[#94A3B8]">Secure session · auto sign-out after 30 min idle</p>
      </aside>
      <Sheet open={open} onOpenChange={setOpen}>
        <SheetContent side="left" className="w-72 p-4">
          <SheetTitle className="flex items-center gap-2 mb-4"><Logo size={30} /> TAQVION HMS</SheetTitle>
          <NavItems onClick={() => setOpen(false)} />
        </SheetContent>
      </Sheet>
      <div className="flex-1 flex flex-col min-w-0">
        <Header onMenu={() => setOpen(true)} />
        <main className="flex-1 overflow-y-auto p-4 sm:p-6 lg:p-8 pb-24 md:pb-8"><Outlet /></main>
      </div>
      <BottomNav onMore={() => setOpen(true)} />
      <UpdateBanner />
      <InstallReminder userId={user.id} />
    </div>
  );
}
