"use client";

import { ArrowUpIcon } from "lucide-react";
import {
  useEffect,
  useId,
  useImperativeHandle,
  useRef,
  useState,
  useSyncExternalStore,
  type KeyboardEvent,
  type ReactNode,
  type Ref,
} from "react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { readComposerDraft, writeComposerDraft } from "@/lib/interview/composer-draft";
import { CANDIDATE_MESSAGE_MAX } from "@/lib/interview/types";
import { cn } from "@/lib/utils";

/** The character count shows from this share of the limit on. */
const LENGTH_WARNING_AT = 0.9;

const formatCount = (n: number) => n.toLocaleString("en-US");

function sessionStore(): Storage | null {
  try {
    return window.sessionStorage;
  } catch {
    // Storage disabled for this site.
    return null;
  }
}

const neverChanges = () => () => {};

export interface ComposerHandle {
  focus(): void;
}

/**
 * Where the candidate writes to the interviewer. Enter sends, Shift+Enter starts a new line. A message
 * over the limit can't be sent, and says so (nothing typed is cut). `disabled` turns it off with
 * `disabledReason` shown; `busy` keeps it open for typing but holds the send (the interviewer is still
 * answering). The text is cleared on send and comes back if the message wasn't taken. With `draftKey`
 * (see `composerDraftKey`), what is typed is kept in the tab's sessionStorage until it is sent, so a
 * reload doesn't lose it.
 */
export function Composer({
  onSend,
  disabled = false,
  disabledReason,
  busy = false,
  busyReason = "The interviewer is answering",
  placeholder = "Ask a question or explain your thinking…",
  label = "Message the interviewer",
  actions,
  onDraftChange,
  draftKey,
  ref,
}: {
  onSend: (text: string) => Promise<boolean> | boolean;
  disabled?: boolean;
  disabledReason?: ReactNode;
  busy?: boolean;
  busyReason?: string;
  placeholder?: string;
  label?: string;
  /** More buttons, on the left of the send button. */
  actions?: ReactNode;
  /** Whether there is text in the box: the candidate is in the middle of writing. */
  onDraftChange?: (hasText: boolean) => void;
  /** Where the draft is kept in the tab's sessionStorage; none without it. */
  draftKey?: string;
  ref?: Ref<ComposerHandle>;
}) {
  // The stored draft is read after hydration (the server has none); typing takes over from it.
  const stored = useSyncExternalStore(
    neverChanges,
    () => (draftKey ? readComposerDraft(sessionStore(), draftKey) : ""),
    () => "",
  );
  const [typed, setTyped] = useState<string | null>(null);
  const text = typed ?? stored;
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const reasonId = useId();
  const lengthId = useId();
  useImperativeHandle(ref, () => ({ focus: () => textareaRef.current?.focus() }), []);

  const length = text.trim().length;
  const tooLong = length > CANDIDATE_MESSAGE_MAX;
  const canSend = !disabled && !busy && length > 0 && !tooLong;

  const keep = (next: string) => {
    if (draftKey) writeComposerDraft(sessionStore(), draftKey, next);
  };
  const change = (next: string) => {
    setTyped(next);
    keep(next);
  };

  // The workspace hears whether there is a draft, a stored one included (no check-in interrupts it).
  const hasText = Boolean(text.trim());
  const onDraftChangeRef = useRef(onDraftChange);
  useEffect(() => {
    onDraftChangeRef.current = onDraftChange;
  });
  useEffect(() => {
    onDraftChangeRef.current?.(hasText);
  }, [hasText]);

  async function submit() {
    if (!canSend) return;
    const sent = text;
    change("");
    const ok = await onSend(sent);
    if (ok) return;
    // Back in the box, unless something new was typed meanwhile.
    setTyped((current) => {
      const restored = current ? current : sent;
      keep(restored);
      return restored;
    });
  }

  function onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
    event.preventDefault();
    void submit();
  }

  const describedBy = [disabled && disabledReason ? reasonId : null, length >= CANDIDATE_MESSAGE_MAX * LENGTH_WARNING_AT ? lengthId : null]
    .filter(Boolean)
    .join(" ");

  return (
    <div className="flex flex-col gap-1.5">
      <div
        className={cn(
          "rounded-lg border border-input bg-background transition-colors focus-within:border-ring focus-within:ring-3 focus-within:ring-ring/50 dark:bg-input/30",
          tooLong && "border-destructive focus-within:border-destructive focus-within:ring-destructive/20",
          disabled && "opacity-60",
        )}
      >
        <Textarea
          ref={textareaRef}
          aria-label={label}
          aria-describedby={describedBy || undefined}
          aria-invalid={tooLong || undefined}
          value={text}
          onChange={(e) => change(e.target.value)}
          onKeyDown={onKeyDown}
          disabled={disabled}
          placeholder={placeholder}
          rows={1}
          className="max-h-40 min-h-9 resize-none border-0 bg-transparent px-2.5 pt-2 pb-1 text-[13px] leading-5 shadow-none focus-visible:ring-0 disabled:bg-transparent md:text-[13px] dark:bg-transparent dark:disabled:bg-transparent"
        />
        <div className="flex items-center gap-1 px-1.5 pb-1.5">
          <div className="flex min-w-0 flex-1 items-center gap-1">{actions}</div>
          <Button
            type="button"
            size="icon-sm"
            aria-label="Send"
            title={busy && !disabled ? busyReason : "Send (Enter)"}
            disabled={!canSend}
            onClick={() => void submit()}
          >
            <ArrowUpIcon />
          </Button>
        </div>
      </div>
      {length >= CANDIDATE_MESSAGE_MAX * LENGTH_WARNING_AT && (
        <p
          id={lengthId}
          aria-live="polite"
          className={cn("text-right text-[11px] text-muted-foreground tabular-nums", tooLong && "text-destructive")}
        >
          {tooLong
            ? `Too long to send: ${formatCount(length)} of ${formatCount(CANDIDATE_MESSAGE_MAX)} characters. Shorten it to send.`
            : `${formatCount(length)} / ${formatCount(CANDIDATE_MESSAGE_MAX)} characters`}
        </p>
      )}
      {disabled && disabledReason && (
        <p id={reasonId} className="text-[12px] text-muted-foreground">
          {disabledReason}
        </p>
      )}
    </div>
  );
}
