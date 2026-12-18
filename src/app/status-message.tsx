import type { ReactNode } from "react";

/** The body of a not-found or error page: what happened, and the ways on (links or buttons). */
export function StatusMessage({
  title,
  children,
  actions,
}: {
  title: string;
  children: ReactNode;
  actions: ReactNode;
}) {
  return (
    <div className="mx-auto flex w-full max-w-xl flex-col gap-3 px-6 py-24 lg:px-10">
      <h1 className="text-xl font-semibold tracking-tight">{title}</h1>
      <div className="text-sm text-muted-foreground">{children}</div>
      <div className="mt-2 flex flex-wrap items-center gap-2">{actions}</div>
    </div>
  );
}
