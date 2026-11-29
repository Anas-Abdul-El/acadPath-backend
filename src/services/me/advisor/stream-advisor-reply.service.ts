import { aiAgentStream, type AgentEvent } from "../../../libs/model.js";
import { ADVISOR_PROMPT } from "../../../libs/prompt.js";
import type { AdvisorChatBody } from "../../../schemas/app.schema.js";
import { termLabel } from "../../shared/index.js";
import { buildDraftEmailTool, type EmailDraft } from "./email.js";
import { buildAdvisorTools, loadAdvisorData } from "./tools.js";

export type AdvisorEvent = AgentEvent | { type: "email_draft"; draft: EmailDraft };

export const streamAdvisorReply = async (
  userId: string,
  { messages }: AdvisorChatBody,
  signal: AbortSignal,
): Promise<AsyncGenerator<AdvisorEvent>> => {
  // Loaded before streaming starts, so a missing major is still a plain 422.
  const data = await loadAdvisorData(userId);
  const { summary, major } = data;

  // A short header so the model knows who it's talking to; details come from the tools.
  const student = {
    name: summary.student.name,
    university: summary.student.university?.name ?? null,
    major: major.name,
    degreeType: major.degreeType,
    yearOfStudy: summary.student.yearOfStudy,
    currentTerm: summary.currentTerm ? termLabel(summary.currentTerm) : null,
    today: new Date().toISOString().slice(0, 10),
  };

  const drafts: EmailDraft[] = [];
  const agent = aiAgentStream(
    ADVISOR_PROMPT + JSON.stringify(student),
    messages.map(({ role, content }) => ({
      role: role === "student" ? "user" : "assistant",
      content,
    })),
    [...buildAdvisorTools(data), buildDraftEmailTool((draft) => drafts.push(draft))],
    signal,
    { webSearch: true },
  );

  // Drafts are written while a tool runs; pass each one on as soon as the next event comes.
  return (async function* () {
    for await (const event of agent) {
      while (drafts.length) yield { type: "email_draft" as const, draft: drafts.shift()! };
      yield event;
    }
    while (drafts.length) yield { type: "email_draft" as const, draft: drafts.shift()! };
  })();
};
