import type { Metadata } from "next";
import { ComponentCard } from "@/components/library/component-card";
import { ComponentLibrary, type LibraryItem } from "@/components/library/component-library";
import { COMPONENT_CATEGORIES } from "@/lib/content/constants";
import { getAllComponents } from "@/lib/content/load";
import { componentCategoryLabel } from "@/lib/labels";

export const metadata: Metadata = { title: "Components" };

/** Content is static, so the whole page belongs to the prerendered shell. */
export default async function ComponentsPage() {
  "use cache";
  const items: LibraryItem[] = (await getAllComponents()).map((doc) => ({
    id: doc.id,
    category: doc.category,
    searchText: [doc.name, doc.shortLabel, ...doc.aliases, ...doc.examples].join("\n").toLowerCase(),
    card: <ComponentCard doc={doc} />,
  }));
  const categories = COMPONENT_CATEGORIES.map((id) => ({ id, label: componentCategoryLabel(id) }));
  return (
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-6 px-6 py-8 lg:px-10">
      <header className="flex flex-col gap-1">
        <h1 className="text-xl font-semibold tracking-tight">Components</h1>
        <p className="text-sm text-muted-foreground">
          Building blocks for system design: when to reach for each one, what it costs, and what to say about it.
        </p>
      </header>
      <ComponentLibrary items={items} categories={categories} />
    </div>
  );
}
