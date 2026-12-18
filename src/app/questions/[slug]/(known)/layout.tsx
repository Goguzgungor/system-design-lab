import { notFound } from "next/navigation";
import { Suspense, type ReactNode } from "react";
import { getQuestion } from "@/lib/content/load";

/** Whether the bank has this question. Content is the same for every request. */
async function questionExists(slug: string) {
  "use cache";
  return (await getQuestion(slug)) !== null;
}

/**
 * Every page under a question needs the question to exist, so an unknown slug shows the question's
 * not-found (`../not-found.tsx`) whatever else is in the URL, instead of the attempt's "Attempt not
 * found". The slug is read inside Suspense, like the pages do, so the route's shell stays shared.
 */
export default function KnownQuestionLayout({
  children,
  params,
}: {
  children: ReactNode;
  params: LayoutProps<"/questions/[slug]">["params"];
}) {
  return (
    <Suspense fallback={null}>
      <RequireQuestion params={params}>{children}</RequireQuestion>
    </Suspense>
  );
}

async function RequireQuestion({
  children,
  params,
}: {
  children: ReactNode;
  params: LayoutProps<"/questions/[slug]">["params"];
}) {
  const { slug } = await params;
  if (!(await questionExists(slug))) notFound();
  return children;
}
