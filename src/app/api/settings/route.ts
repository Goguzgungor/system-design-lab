import { parseBody, withAttemptErrors } from "@/lib/api/http";
import { getSettings, saveSettings, settingsPatchSchema } from "@/lib/settings";

export function GET() {
  return withAttemptErrors(async () => Response.json(await getSettings()));
}

/** Merges a partial `{ evaluatorModel?, feedbackLanguage?, interviewerModel?, checkIns? }` into the stored settings and returns them. */
export function PUT(request: Request) {
  return withAttemptErrors(async () => Response.json(await saveSettings(await parseBody(request, settingsPatchSchema))));
}
