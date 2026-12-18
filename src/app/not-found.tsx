import type { Metadata } from "next";
import Link from "next/link";
import { buttonVariants } from "@/components/ui/button";
import { StatusMessage } from "./status-message";

export const metadata: Metadata = { title: "Page not found" };

/** Any URL the app doesn't have. */
export default function NotFound() {
  return (
    <StatusMessage
      title="Page not found"
      actions={
        <>
          <Link href="/" className={buttonVariants()}>
            Go to the dashboard
          </Link>
          <Link href="/questions" className={buttonVariants({ variant: "outline" })}>
            Browse questions
          </Link>
        </>
      }
    >
      There is no page at this address.
    </StatusMessage>
  );
}
