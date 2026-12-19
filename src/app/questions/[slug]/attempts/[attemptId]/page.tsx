import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";
import { QuestionNotFound } from "@/components/questions/question-not-found";
import { ComponentIcon } from "@/components/workspace/component-icon";
import { Workspace, WorkspaceSkeleton } from "@/components/workspace/workspace";
import { getAttempt, getScene, isValidAttemptId } from "@/lib/attempts/store";
import { getAllComponents, getQuestion } from "@/lib/content/load";
import { getConversationState } from "@/lib/interview/runner";
import type { ConversationState } from "@/lib/interview/types";
import { reviewHref } from "@/lib/routes";
import { getSettings } from "@/lib/settings";
import { firstSentence, type PaletteEntry } from "@/lib/workspace/palette";

/** What the workspace shows of the question: the problem and clarifications, not the solution. */
async function loadQuestion(slug: string) {
  "use cache";
  const q = await getQuestion(slug);
  return (
    q && {
      slug: q.slug,
      title: q.title,
      difficulty: q.difficulty,
      timeLimitMinutes: q.timeLimitMinutes,
      problem: q.sections.Problem,
      clarifyingQuestions: q.clarifyingQuestions,
    }
  );
}

/** Palette entries without the component docs' sections. */
async function loadPalette(): Promise<(PaletteEntry & { icon: string })[]> {
  "use cache";
  return (await getAllComponents()).map(({ id, name, category, shortLabel, icon, aliases, examples, intro }) => ({
    id,
    name,
    category,
    shortLabel,
    icon,
    aliases,
    examples,
    summary: firstSentence(intro),
  }));
}

/**
 * The interview so far, with the turn running for it (after a reload mid-reply). An unreadable thread
 * doesn't keep the attempt from opening: the workspace starts with none, and a turn says what is wrong.
 */
async function loadConversation(slug: string, attemptId: string): Promise<ConversationState> {
  try {
    return await getConversationState(slug, attemptId, "interview");
  } catch (err) {
    console.error(`attempt ${slug}/${attemptId}: could not read the interview: ${(err as Error).message}`);
    return { messages: [], pending: null, error: null };
  }
}

export async function generateMetadata({
  params,
}: PageProps<"/questions/[slug]/attempts/[attemptId]">): Promise<Metadata> {
  const question = await loadQuestion((await params).slug);
  return { title: question ? `Practice: ${question.title}` : "Question not found" };
}

export default function AttemptPage({ params }: PageProps<"/questions/[slug]/attempts/[attemptId]">) {
  return (
    <Suspense fallback={<WorkspaceSkeleton />}>
      <AttemptWorkspace params={params} />
    </Suspense>
  );
}

async function AttemptWorkspace({ params }: Pick<PageProps<"/questions/[slug]/attempts/[attemptId]">, "params">) {
  const { slug, attemptId } = await params;
  const question = await loadQuestion(slug);
  // An unknown question is not an unknown attempt.
  if (!question) return <QuestionNotFound />;
  if (!isValidAttemptId(attemptId)) notFound();

  // The attempt and its drawing are read per request.
  await connection();
  const attempt = await getAttempt(slug, attemptId);
  if (!attempt) notFound();
  if (attempt.status === "finished") redirect(reviewHref(slug, attemptId));
  const [scene, palette, conversation, settings] = await Promise.all([
    getScene(slug, attemptId),
    loadPalette(),
    loadConversation(slug, attemptId),
    getSettings(),
  ]);

  return (
    <Workspace
      // A different attempt is a fresh workspace (timer, canvas, save queues).
      key={attempt.id}
      question={question}
      attempt={{
        id: attempt.id,
        elapsedSeconds: attempt.elapsedSeconds,
        notes: attempt.notes,
        revealedClarifications: attempt.revealedClarifications,
        // Read with the attempt, before the drawing: the scene time is never newer than the scene below.
        savedAt: {
          attemptSavedAt: attempt.updatedAt,
          sceneSavedAt: attempt.sceneSavedAt ?? null,
          sceneSavedBy: attempt.sceneSavedBy ?? null,
        },
      }}
      scene={scene}
      components={palette.map(({ icon, ...entry }) => ({ ...entry, icon: <ComponentIcon name={icon} /> }))}
      conversation={conversation}
      checkIns={settings.checkIns}
    />
  );
}
