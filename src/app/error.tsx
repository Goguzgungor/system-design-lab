"use client";

import Link from "next/link";
import { useEffect } from "react";
import { Button, buttonVariants } from "@/components/ui/button";
import { StatusMessage } from "./status-message";

/** Anything a page throws (an unreadable file, a failed read): what happened, a retry and a way home. */
export default function ErrorPage({ error, retry }: { error: unknown; retry: () => void }) {
  useEffect(() => {
    console.error(error);
  }, [error]);

  const message = error instanceof Error ? error.message : null;
  return (
    <StatusMessage
      title="Something went wrong"
      actions={
        <>
          <Button onClick={() => retry()}>Try again</Button>
          <Link href="/" className={buttonVariants({ variant: "outline" })}>
            Go to the dashboard
          </Link>
        </>
      }
    >
      <p>This page couldn&apos;t be shown. Trying again often helps; your saved work is not affected.</p>
      {message && <p className="mt-2 font-mono text-xs break-words">{message}</p>}
    </StatusMessage>
  );
}
