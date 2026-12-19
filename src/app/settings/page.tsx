import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";
import { SettingsForm } from "@/components/settings/settings-form";
import { Skeleton } from "@/components/ui/skeleton";
import { getSettings } from "@/lib/settings";

export const metadata: Metadata = { title: "Settings" };

export default function SettingsPage() {
  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-6 px-6 py-8 lg:px-10">
      <header>
        <h1 className="text-xl font-semibold tracking-tight">Settings</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          How the AI interviewer talks with you and evaluates your attempts. Changes are saved at once.
        </p>
      </header>
      <Suspense fallback={<Skeleton className="h-60 rounded-xl" />}>
        <CurrentSettings />
      </Suspense>
    </div>
  );
}

/** Per request: settings live in data/settings.json. */
async function CurrentSettings() {
  await connection();
  return <SettingsForm initial={await getSettings()} />;
}
