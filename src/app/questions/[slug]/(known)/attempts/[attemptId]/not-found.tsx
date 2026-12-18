"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { buttonVariants } from "@/components/ui/button";
import { questionHref } from "@/lib/routes";
import { StatusMessage } from "../../../../../status-message";

/**
 * An attempt id that isn't saved (deleted, or never existed), for the workspace and the review.
 * not-found gets no props, so the way back to the question comes from the URL.
 */
export default function AttemptNotFound() {
  const { slug } = useParams<{ slug: string }>();
  return (
    <StatusMessage
      title="Attempt not found"
      actions={
        <>
          <Link href={questionHref(slug)} className={buttonVariants()}>
            Back to the question
          </Link>
          <Link href="/questions" className={buttonVariants({ variant: "outline" })}>
            Browse questions
          </Link>
        </>
      }
    >
      This attempt was deleted or doesn&apos;t exist. The question page lists the attempts you have.
    </StatusMessage>
  );
}
