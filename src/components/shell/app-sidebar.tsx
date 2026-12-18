"use client";

import {
  BoxesIcon,
  ClipboardCheckIcon,
  LayoutDashboardIcon,
  ListTodoIcon,
  SettingsIcon,
  WorkflowIcon,
  type LucideIcon,
} from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Suspense, useLayoutEffect } from "react";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { sidebarRailFor } from "@/lib/sidebar-rail";
import { cn } from "@/lib/utils";
import { ThemeToggle } from "./theme-toggle";

interface NavItem {
  href: string;
  label: string;
  icon: LucideIcon;
}

const MAIN_NAV: NavItem[] = [
  { href: "/", label: "Dashboard", icon: LayoutDashboardIcon },
  { href: "/questions", label: "Questions", icon: ListTodoIcon },
  { href: "/components", label: "Components", icon: BoxesIcon },
  { href: "/evaluations", label: "Evaluations", icon: ClipboardCheckIcon },
];
const FOOTER_NAV: NavItem[] = [{ href: "/settings", label: "Settings", icon: SettingsIcon }];

function isActive(pathname: string | null, href: string): boolean {
  if (pathname === null) return false;
  if (href === "/") return pathname === "/";
  return pathname === href || pathname.startsWith(`${href}/`);
}

/**
 * App navigation: a 224px sidebar on wide screens, an icon rail with tooltips below `lg` and on the
 * practice workspace (see src/lib/sidebar-rail.ts). Collapsing is CSS, so the first paint already has
 * the right shape.
 */
export function AppSidebar() {
  return (
    <aside
      data-slot="app-sidebar"
      className="sticky top-0 flex h-svh w-56 shrink-0 flex-col border-r border-sidebar-border bg-sidebar text-sidebar-foreground rail:w-14"
    >
      <Link
        href="/"
        className="mx-2 mt-3 mb-4 flex h-9 items-center gap-2.5 rounded-md px-1.5 outline-none focus-visible:ring-2 focus-visible:ring-ring/50 rail:justify-center"
      >
        <span className="grid size-6 shrink-0 place-items-center rounded-md bg-foreground text-background">
          <WorkflowIcon className="size-3.5" />
        </span>
        <span className="truncate text-sm font-semibold tracking-tight rail:sr-only">System Design Lab</span>
      </Link>

      <Suspense fallback={null}>
        <SidebarRailSync />
      </Suspense>

      <nav aria-label="Main" className="flex flex-1 flex-col gap-0.5 px-2">
        <NavLinks items={MAIN_NAV} />
      </nav>

      <div className="flex flex-col gap-3 px-2 pb-3">
        <nav aria-label="Settings" className="flex flex-col gap-0.5">
          <NavLinks items={FOOTER_NAV} />
        </nav>
        <div className="flex items-center justify-between gap-2 border-t border-sidebar-border px-1.5 pt-3 rail:justify-center rail:px-0">
          <span className="text-xs text-muted-foreground rail:sr-only">Theme</span>
          <ThemeToggle />
        </div>
      </div>
    </aside>
  );
}

/** Keeps `<html data-sidebar>` in step with the URL on client navigation (the head script sets it on load). */
function SidebarRailSync() {
  const pathname = usePathname();
  useLayoutEffect(() => {
    const root = document.documentElement;
    if (sidebarRailFor(pathname)) root.dataset.sidebar = "rail";
    else delete root.dataset.sidebar;
  }, [pathname]);
  return null;
}

/**
 * The active link comes from the URL, which is unknown while prerendering routes with dynamic
 * params; until it is, the links render without highlight.
 */
function NavLinks({ items }: { items: NavItem[] }) {
  return (
    <Suspense fallback={<NavLinkList items={items} pathname={null} />}>
      <CurrentNavLinkList items={items} />
    </Suspense>
  );
}

function CurrentNavLinkList({ items }: { items: NavItem[] }) {
  return <NavLinkList items={items} pathname={usePathname()} />;
}

function NavLinkList({ items, pathname }: { items: NavItem[]; pathname: string | null }) {
  return items.map((item) => <NavLink key={item.href} item={item} active={isActive(pathname, item.href)} />);
}

function NavLink({ item: { href, label, icon: Icon }, active }: { item: NavItem; active: boolean }) {
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Link
            href={href}
            aria-current={active ? "page" : undefined}
            className={cn(
              "flex h-8 items-center gap-2.5 rounded-md px-2 text-sm text-muted-foreground outline-none transition-colors",
              "hover:bg-sidebar-accent hover:text-sidebar-accent-foreground",
              "focus-visible:ring-2 focus-visible:ring-ring/50 rail:justify-center",
              active && "bg-sidebar-accent font-medium text-sidebar-accent-foreground",
            )}
          />
        }
      >
        <Icon className="size-4 shrink-0" />
        <span className="truncate rail:sr-only">{label}</span>
      </TooltipTrigger>
      <TooltipContent side="right" className="hidden rail:inline-flex">
        {label}
      </TooltipContent>
    </Tooltip>
  );
}
