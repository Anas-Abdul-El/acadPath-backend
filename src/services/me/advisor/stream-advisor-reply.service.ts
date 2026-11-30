import { aiAgentStream, type AgentEvent } from "../../../libs/model.js";
import { ADVISOR_PROMPT } from "../../../libs/prompt.js";
import type { AdvisorChatBody } from "../../../schemas/app.schema.js";
import { termLabel } from "../../shared/index.js";
import { buildAdvisorTools, loadAdvisorData } from "./tools.js";

export const streamAdvisorReply = async (
  userId: string,
  { messages }: AdvisorChatBody,
  signal: AbortSignal,
): Promise<AsyncGenerator<AgentEvent>> => {
  // Loaded before streaming starts, so a missing major is still a plain 422.
  const data = await loadAdvisorData(userId);
  const { summary, major } = data;

  // A short header so the model knows who it's talking to; details come from the tools.
  const student = {
    university: summary.student.university?.name ?? null,
    major: major.name,
    degreeType: major.degreeType,
    yearOfStudy: summary.student.yearOfStudy,
    currentTerm: summary.currentTerm ? termLabel(summary.currentTerm) : null,
    today: new Date().toISOString().slice(0, 10),
  };

  return aiAgentStream(
    ADVISOR_PROMPT + JSON.stringify(student),
    messages.map(({ role, content }) => ({
      role: role === "student" ? "user" : "assistant",
      content,
    })),
    buildAdvisorTools(data),
    signal,
    { webSearch: true },
  );
};
