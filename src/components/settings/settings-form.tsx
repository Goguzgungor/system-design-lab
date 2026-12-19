"use client";

import { useId, useLayoutEffect, useState, type ReactNode } from "react";
import { toast } from "sonner";
import { EvaluatorStatusLine, useEvaluatorStatus } from "@/components/evaluator-status";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { saveSettingsRequest } from "@/lib/api/evaluation-client";
import { FEEDBACK_LANGUAGES, type FeedbackLanguage } from "@/lib/evaluation/types";
import { evaluatorModelHint, evaluatorModelOptions } from "@/lib/evaluation/view";
import { CHECK_IN_INTERVALS } from "@/lib/interview/checkin-policy";
import type { CheckInFrequency } from "@/lib/interview/types";
import { interviewerModelHint } from "@/lib/interview/view";
import { feedbackLanguageLabel } from "@/lib/labels";
import type { Settings } from "@/lib/settings";

const LANGUAGE_ITEMS = FEEDBACK_LANGUAGES.map((value) => ({ value, label: feedbackLanguageLabel(value) }));

const minutes = (ms: number) => ms / 60_000;
const { occasional, frequent } = CHECK_IN_INTERVALS;

/** Each check-in frequency, with one line on what it does. */
const CHECK_IN_ITEMS: { value: CheckInFrequency; label: string; hint: string }[] = [
  { value: "off", label: "Off", hint: "The interviewer speaks only when you write to it." },
  {
    value: "occasional",
    label: "Occasional",
    hint: `Now and then, when your work has changed: first after ${minutes(occasional.firstAfterMs)} minutes, then at most every ${minutes(occasional.gapMs)}.`,
  },
  {
    value: "frequent",
    label: "Frequent",
    hint: `More often: first after ${minutes(frequent.firstAfterMs)} minutes, then at most every ${minutes(frequent.gapMs)}.`,
  },
];
const checkInItem = (value: CheckInFrequency) => CHECK_IN_ITEMS.find((item) => item.value === value) ?? CHECK_IN_ITEMS[1];

/**
 * The evaluator and interviewer settings; each change is saved at once (and rolled back with a toast if
 * that fails).
 */
export function SettingsForm({ initial }: { initial: Settings }) {
  const modelId = useId();
  const languageId = useId();
  const interviewerModelId = useId();
  const checkInsId = useId();
  const [settings, setSettings] = useState(initial);
  const [saving, setSaving] = useState(false);
  const [openSelect, setOpenSelect] = useState<keyof Settings | null>(null);
  const { check, retry } = useEvaluatorStatus();

  // Leaving the page (Next keeps it hidden for Back) closes an open list; it would lock the page's scroll.
  useLayoutEffect(() => () => setOpenSelect(null), []);

  async function save(patch: Partial<Settings>) {
    const before = settings;
    setSettings({ ...settings, ...patch });
    setSaving(true);
    try {
      setSettings(await saveSettingsRequest(patch));
      toast.success("Settings saved");
    } catch (err) {
      setSettings(before);
      toast.error("Couldn't save the settings", { description: err instanceof Error ? err.message : String(err) });
    } finally {
      setSaving(false);
    }
  }

  const openProps = (key: keyof Settings) => ({
    open: openSelect === key,
    onOpenChange: (open: boolean) => setOpenSelect(open ? key : null),
  });

  return (
    <div className="divide-y rounded-xl border">
      <Row
        label={<Label htmlFor={modelId}>Evaluator model</Label>}
        description={
          <>
            The Claude model for new evaluations (passed to <code className="font-mono text-xs whitespace-nowrap">claude --model</code>).
            Follow-up answers are graded by the model that ran their evaluation.
            <span className="mt-1.5 block text-foreground">
              {settings.evaluatorModel}: {evaluatorModelHint(settings.evaluatorModel)}
            </span>
          </>
        }
      >
        <Select<string>
          value={settings.evaluatorModel}
          onValueChange={(value) => {
            if (value && value !== settings.evaluatorModel) void save({ evaluatorModel: value });
          }}
          disabled={saving}
          {...openProps("evaluatorModel")}
        >
          <SelectTrigger id={modelId} className="w-48">
            <SelectValue />
          </SelectTrigger>
          <SelectContent alignItemWithTrigger={false} align="start" className="p-1">
            {evaluatorModelOptions(settings.evaluatorModel).map((model) => (
              <SelectItem key={model} value={model} label={model}>
                <span className="flex flex-col gap-0.5 py-0.5">
                  <span>{model}</span>
                  <span className="text-xs text-muted-foreground">{evaluatorModelHint(model)}</span>
                </span>
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Row>

      <Row
        label={<Label htmlFor={languageId}>Feedback language</Label>}
        description="The language of the interviewer's written feedback. Questions and the app stay in English."
      >
        <Select<FeedbackLanguage>
          value={settings.feedbackLanguage}
          items={LANGUAGE_ITEMS}
          onValueChange={(value) => {
            if (value && value !== settings.feedbackLanguage) void save({ feedbackLanguage: value });
          }}
          disabled={saving}
          {...openProps("feedbackLanguage")}
        >
          <SelectTrigger id={languageId} className="w-48">
            <SelectValue />
          </SelectTrigger>
          <SelectContent alignItemWithTrigger={false} align="start" className="p-1">
            {LANGUAGE_ITEMS.map(({ value, label }) => (
              <SelectItem key={value} value={value}>
                {label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Row>

      <Row
        label={<Label htmlFor={interviewerModelId}>Interviewer model</Label>}
        description={
          <>
            The Claude model the interviewer talks with you in: replies, check-ins and Find gaps during practice,
            and the discussion after an evaluation (passed to{" "}
            <code className="font-mono text-xs whitespace-nowrap">claude --model</code>). Evaluations use the
            evaluator model.
            <span className="mt-1.5 block text-foreground">
              {settings.interviewerModel}: {interviewerModelHint(settings.interviewerModel)}
            </span>
          </>
        }
      >
        <Select<string>
          value={settings.interviewerModel}
          onValueChange={(value) => {
            if (value && value !== settings.interviewerModel) void save({ interviewerModel: value });
          }}
          disabled={saving}
          {...openProps("interviewerModel")}
        >
          <SelectTrigger id={interviewerModelId} className="w-48">
            <SelectValue />
          </SelectTrigger>
          <SelectContent alignItemWithTrigger={false} align="start" className="p-1">
            {evaluatorModelOptions(settings.interviewerModel).map((model) => (
              <SelectItem key={model} value={model} label={model}>
                <span className="flex flex-col gap-0.5 py-0.5">
                  <span>{model}</span>
                  <span className="text-xs text-muted-foreground">{interviewerModelHint(model)}</span>
                </span>
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Row>

      <Row
        label={<Label htmlFor={checkInsId}>Interviewer check-ins</Label>}
        description={
          <>
            Whether the interviewer speaks up on its own while you work, the way a real one does: one question or
            one piece of advice, only when it has something worth saying.
            <span className="mt-1.5 block text-foreground">
              {checkInItem(settings.checkIns).label}: {checkInItem(settings.checkIns).hint}
            </span>
          </>
        }
      >
        <Select<CheckInFrequency>
          value={settings.checkIns}
          items={CHECK_IN_ITEMS}
          onValueChange={(value) => {
            if (value && value !== settings.checkIns) void save({ checkIns: value });
          }}
          disabled={saving}
          {...openProps("checkIns")}
        >
          <SelectTrigger id={checkInsId} className="w-48">
            <SelectValue />
          </SelectTrigger>
          <SelectContent alignItemWithTrigger={false} align="start" className="w-72 p-1">
            {CHECK_IN_ITEMS.map(({ value, label, hint }) => (
              <SelectItem key={value} value={value} label={label}>
                <span className="flex flex-col gap-0.5 py-0.5">
                  <span>{label}</span>
                  <span className="text-xs whitespace-normal text-muted-foreground">{hint}</span>
                </span>
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Row>

      <Row
        label={<p className="text-sm leading-none font-medium">Evaluator</p>}
        description="Evaluations and the interviewer run the Claude Code CLI on this machine, signed in with your account."
      >
        <EvaluatorStatusLine check={check} onRetry={retry} className="max-w-sm" />
      </Row>
    </div>
  );
}

function Row({ label, description, children }: { label: ReactNode; description: ReactNode; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-3 px-5 py-4 sm:flex-row sm:items-start sm:justify-between sm:gap-8">
      <div className="min-w-0 sm:max-w-sm">
        {label}
        <p className="mt-1.5 text-[13px] text-muted-foreground">{description}</p>
      </div>
      <div className="shrink-0">{children}</div>
    </div>
  );
}
