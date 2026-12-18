import Link from "next/link";
import { StatusMessage } from "@/app/status-message";
import { buttonVariants } from "@/components/ui/button";

/** A question slug that isn't in the bank; shared by the question's not-found and the attempt pages. */
export function QuestionNotFound() {
  return (
    <StatusMessage
      title="Question not found"
      actions={
        <Link href="/questions" className={buttonVariants()}>
          Browse questions
        </Link>
      }
    >
      There is no question at this address. It may have been renamed or removed from the question bank.
    </StatusMessage>
  );
}
