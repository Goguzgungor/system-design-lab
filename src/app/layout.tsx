import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import { AppSidebar } from "@/components/shell/app-sidebar";
import { Toaster } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { SIDEBAR_RAIL_SCRIPT } from "@/lib/sidebar-rail";
import { THEME_SCRIPT } from "@/lib/theme";
import "./globals.css";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: { default: "System Design Lab", template: "%s · System Design Lab" },
  description: "Practise system design interviews: design on a canvas, compare with a reference, get interviewer feedback.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    // The head scripts set the `dark` class, color-scheme and the sidebar rail before React hydrates.
    <html
      lang="en"
      suppressHydrationWarning
      className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}
    >
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_SCRIPT }} />
        <script dangerouslySetInnerHTML={{ __html: SIDEBAR_RAIL_SCRIPT }} />
      </head>
      <body className="min-h-full">
        <TooltipProvider>
          <div className="flex min-h-svh">
            <AppSidebar />
            <main className="min-w-0 flex-1">{children}</main>
          </div>
          <Toaster />
        </TooltipProvider>
      </body>
    </html>
  );
}
