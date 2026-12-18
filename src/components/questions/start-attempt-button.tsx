"use client";

import { LoaderCircleIcon, PlayIcon } from "lucide-react";
import { useRouter } from "next/navigation";
import { useTransition, type ComponentProps } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { createAttemptRequest } from "@/lib/api/attempts-client";
import { attemptHref } from "@/lib/routes";

/** Creates a new attempt for the question and opens it in the workspace. */
export function StartAttemptButton({
  slug,
  children = "Start new attempt",
  disabled,
  ...props
}: { slug: string; children?: string } & Omit<ComponentProps<typeof Button>, "onClick" | "children">) {
  const router = useRouter();
  // Stays pending through the request and the navigation that follows it.
  const [pending, startTransition] = useTransition();

  function start() {
    startTransition(async () => {
      try {
        const attempt = await createAttemptRequest(slug);
        router.push(attemptHref(slug, attempt.id));
      } catch (err) {
        toast.error("Couldn't start an attempt", { description: (err as Error).message });
      }
    });
  }

  return (
    <Button {...props} onClick={start} disabled={pending || disabled} aria-busy={pending}>
      {pending ? <LoaderCircleIcon className="animate-spin motion-reduce:animate-none" /> : <PlayIcon />}
      {children}
    </Button>
  );
}
