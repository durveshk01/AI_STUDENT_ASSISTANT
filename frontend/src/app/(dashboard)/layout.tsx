"use client";

import { useEffect, useState } from "react";
import { useRouter, usePathname } from "next/navigation";
import Link from "next/link";
import {
  Book,
  FileText,
  LayoutDashboard,
  BrainCircuit,
  BarChart,
  LogOut,
  CheckSquare,
  MessageSquare,
  Target,
  Mic,
  Menu,
  X,
} from "lucide-react";
import { ApiError, fetchApi, getApiHeaders, getApiUrl } from "@/lib/api";
import type { UserResponse } from "@/lib/types";

function getActivityType(pathname: string): string | null {
  if (pathname.startsWith("/chat")) return "chat";
  if (pathname.startsWith("/quiz")) return "quiz";
  if (pathname.startsWith("/flashcards")) return "flashcards";
  if (pathname.startsWith("/viva")) return "viva";
  if (pathname.startsWith("/planner")) return "planner";
  if (pathname.startsWith("/subjects")) return "subjects";
  if (pathname.startsWith("/documents")) return "documents";
  return null;
}

export default function DashboardLayout({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const [user, setUser] = useState<UserResponse | null>(null);
  const [authError, setAuthError] = useState<string | null>(null);
  const [retryCount, setRetryCount] = useState(0);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  useEffect(() => {
    let active = true;
    const token = typeof window !== "undefined" ? window.localStorage.getItem("token") : null;
    if (!token) {
      router.replace("/login");
      return;
    }

    const loadUser = async () => {
      try {
        const userData = await fetchApi<UserResponse>("/api/auth/me");
        if (active) setUser(userData);
      } catch (err) {
        if (!active) return;
        if (err instanceof ApiError && (err.status === 401 || err.status === 403 || err.status === 404)) {
          window.localStorage.removeItem("token");
          router.replace("/login");
          return;
        }
        setAuthError(err instanceof Error ? err.message : "Could not load your session.");
      }
    };

    void loadUser();
    return () => {
      active = false;
    };
  }, [router, retryCount]);

  useEffect(() => {
    if (!user) return;
    const activityType = getActivityType(pathname);
    if (!activityType) return;

    let activeSince = document.visibilityState === "visible" ? Date.now() : null;

    const flushStudyTime = () => {
      if (activeSince === null) return;
      const elapsedSeconds = Math.floor((Date.now() - activeSince) / 1000);
      activeSince = document.visibilityState === "visible" ? Date.now() : null;
      if (elapsedSeconds < 5) return;

      const token = window.localStorage.getItem("token");
      if (!token) return;

      void fetch(getApiUrl("/api/analytics/sessions"), {
        method: "POST",
        headers: getApiHeaders({ "Content-Type": "application/json" }),
        keepalive: true,
        body: JSON.stringify({
          activity_type: activityType,
          duration_seconds: Math.min(elapsedSeconds, 3600),
        }),
      }).catch(() => {});
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState === "hidden") {
        flushStudyTime();
        activeSince = null;
      } else {
        activeSince = Date.now();
      }
    };

    const intervalId = window.setInterval(flushStudyTime, 60000);
    document.addEventListener("visibilitychange", handleVisibilityChange);
    window.addEventListener("pagehide", flushStudyTime);

    return () => {
      window.clearInterval(intervalId);
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      window.removeEventListener("pagehide", flushStudyTime);
      flushStudyTime();
    };
  }, [pathname, user]);

  const handleLogout = () => {
    localStorage.removeItem("token");
    router.push("/login");
  };

  const navItems = [
    { name: "Dashboard", href: "/dashboard", icon: LayoutDashboard },
    { name: "Subjects", href: "/subjects", icon: Book },
    { name: "Documents", href: "/documents", icon: FileText },
    { name: "Chat", href: "/chat", icon: MessageSquare },
    { name: "Quizzes", href: "/quiz", icon: CheckSquare },
    { name: "Flashcards", href: "/flashcards", icon: BrainCircuit },
    { name: "Viva Mode", href: "/viva", icon: Mic },
    { name: "Study Planner", href: "/planner", icon: Target },
    { name: "Analytics", href: "/analytics", icon: BarChart },
  ];

  if (authError) {
    return (
      <div className="flex flex-col items-center justify-center min-h-screen gap-4 px-4 text-center bg-gray-50">
        <p className="max-w-md text-sm text-red-700 bg-red-50 border border-red-200 rounded-lg p-4">{authError}</p>
        <div className="flex gap-3">
          <button
            onClick={() => {
              setAuthError(null);
              setRetryCount((c) => c + 1);
            }}
            className="px-4 py-2 text-sm font-medium text-white bg-blue-600 rounded-md hover:bg-blue-700"
          >
            Retry
          </button>
          <button
            onClick={handleLogout}
            className="px-4 py-2 text-sm font-medium text-gray-700 bg-white border rounded-md hover:bg-gray-50"
          >
            Back to Login
          </button>
        </div>
      </div>
    );
  }

  if (!user) return <div className="flex items-center justify-center h-screen text-gray-500">Loading workspace...</div>;

  const displayName = user.name || user.email;
  const initials = displayName
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() || "")
    .join("");

  const sidebarContent = (
    <>
      <div className="p-4 border-b border-gray-100 flex items-center justify-between">
        <Link href="/dashboard" onClick={() => setMobileMenuOpen(false)} className="font-bold text-lg flex items-center gap-2.5 text-gray-900">
          <span className="p-1.5 rounded-lg bg-gradient-to-br from-blue-600 to-indigo-600 text-white shadow-sm">
            <BrainCircuit className="w-5 h-5" />
          </span>
          <span>Study Assistant</span>
        </Link>
        <button
          type="button"
          aria-label="Close navigation menu"
          onClick={() => setMobileMenuOpen(false)}
          className="md:hidden p-1.5 rounded-md text-gray-500 hover:bg-gray-100"
        >
          <X className="w-5 h-5" />
        </button>
      </div>

      <div className="flex-1 overflow-y-auto py-4">
        <nav className="space-y-1 px-3">
          {navItems.map((item) => {
            const isActive = pathname.startsWith(item.href);
            return (
              <Link
                key={item.name}
                href={item.href}
                onClick={() => setMobileMenuOpen(false)}
                className={`flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm transition-colors ${
                  isActive
                    ? "bg-blue-50 text-blue-700 font-semibold border border-blue-100"
                    : "text-gray-700 hover:bg-gray-100/80"
                }`}
              >
                <item.icon className={`w-4 h-4 ${isActive ? "text-blue-600" : "text-gray-500"}`} />
                {item.name}
              </Link>
            );
          })}
        </nav>
      </div>

      <div className="p-4 border-t border-gray-100 space-y-3 bg-gray-50/50">
        <div className="flex items-center gap-2.5">
          <div className="w-8 h-8 rounded-full bg-gradient-to-br from-blue-600 to-indigo-600 text-white text-xs font-bold flex items-center justify-center shrink-0">
            {initials || "S"}
          </div>
          <div className="min-w-0">
            <div className="text-sm font-medium text-gray-900 truncate">{displayName}</div>
            <div className="text-xs text-gray-500 truncate">{user.email}</div>
          </div>
        </div>
        <button
          onClick={handleLogout}
          className="flex items-center gap-2 text-sm text-gray-600 hover:text-red-600 transition-colors w-full px-1 py-1 rounded"
        >
          <LogOut className="w-4 h-4" />
          Logout
        </button>
      </div>
    </>
  );

  return (
    <div className="flex flex-col md:flex-row h-screen bg-slate-50">
      {/* Mobile Header */}
      <header className="md:hidden bg-white border-b border-gray-200 px-4 py-3 flex items-center justify-between shrink-0">
        <Link href="/dashboard" className="font-bold text-lg flex items-center gap-2 text-gray-900">
          <span className="p-1.5 rounded-lg bg-gradient-to-br from-blue-600 to-indigo-600 text-white">
            <BrainCircuit className="w-5 h-5" />
          </span>
          <span>Study Assistant</span>
        </Link>
        <button
          type="button"
          aria-label="Open navigation menu"
          onClick={() => setMobileMenuOpen(true)}
          className="p-2 rounded-lg text-gray-600 hover:bg-gray-100"
        >
          <Menu className="w-5 h-5" />
        </button>
      </header>

      {/* Desktop Sidebar */}
      <aside className="hidden md:flex md:w-64 bg-white border-r border-gray-200 flex-col shrink-0">
        {sidebarContent}
      </aside>

      {/* Mobile Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 md:hidden flex">
          <div className="w-72 max-w-[80vw] bg-white h-full border-r border-gray-200 flex flex-col shadow-xl">
            {sidebarContent}
          </div>
          <button
            type="button"
            aria-label="Close menu backdrop"
            className="flex-1 bg-black/30"
            onClick={() => setMobileMenuOpen(false)}
          />
        </div>
      )}

      {/* Main Content */}
      <main className="flex-1 overflow-y-auto">
        <div className="p-4 sm:p-6 lg:p-8 max-w-6xl mx-auto">
          {children}
        </div>
      </main>
    </div>
  );
}
