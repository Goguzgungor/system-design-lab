import Link from "next/link";
import { buttonVariants } from "@/components/ui/button";
import { StatusMessage } from "../../status-message";

/** A question slug that isn't in the bank. */
export default function QuestionNotFound() {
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
