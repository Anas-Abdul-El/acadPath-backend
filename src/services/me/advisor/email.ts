import { randomUUID } from "node:crypto";
import logger from "../../../config/logger.js";
import { getMailTransporter, mailConfig } from "../../../config/mail.js";
import AppErr from "../../../libs/appErr.js";
import { defineTool, type AgentTool } from "../../../libs/model.js";
import * as meRepo from "../../../repositories/me.repo.js";
import { advisorEmailSchema, type AdvisorEmail } from "../../../schemas/app.schema.js";

export interface EmailDraft extends AdvisorEmail {
  id: string;
}

/**
 * The advisor's only way to email: it writes a draft that is shown to the student.
 * Nothing is sent until the student presses Send, which calls sendAdvisorEmail.
 */
export const buildDraftEmailTool = (onDraft: (draft: EmailDraft) => void): AgentTool =>
  defineTool({
    name: "draft_email",
    description:
      "Writes an email for the student and shows it to them as a draft. It is NOT sent: the student reviews it, can edit it, and sends it themselves. Use it when the student asks you to write or send an email (to a professor, advisor, registrar, department...). Only use addresses the student gave you or that you found on an official university page. Write it in the student's voice, signed with their name.",
    parameters: advisorEmailSchema,
    run: async (email) => {
      const draft = { id: randomUUID(), ...email };
      onDraft(draft);
      return {
        status: "shown_to_student",
        note: "The draft is on the student's screen with a Send button. Tell them to review it and send it; don't paste it again or say it was sent.",
      };
    },
  });

/** Sends an email the student confirmed, from AcadPath's address on their behalf. */
export const sendAdvisorEmail = async (userId: string, email: AdvisorEmail) => {
  const transporter = getMailTransporter();
  if (!transporter || !mailConfig) throw new AppErr("Sending emails isn't set up yet", 503);

  const user = await meRepo.getUserWithProfile(userId);
  if (!user) throw new AppErr("User not found", 404);

  // The display name is the student's; strip characters that could break the header.
  const name = user.name.replace(/["<>\r\n]/g, "").trim() || "A student";
  const footer = `\n\n—\nSent by ${name} (${user.email}) through AcadPath. Reply to this email to answer them directly.`;

  try {
    await transporter.sendMail({
      from: { name: `${name} via AcadPath`, address: mailConfig.from },
      to: email.to,
      // The student gets a copy, and answers go straight to them.
      cc: email.to.includes(user.email.toLowerCase()) ? [] : [user.email],
      replyTo: { name, address: user.email },
      subject: email.subject,
      text: email.body + footer,
    });
  } catch (error) {
    logger.error("Advisor email failed", error);
    throw new AppErr("The email couldn't be sent. Try again later.", 502);
  }

  logger.info("Advisor email sent", { userId, recipients: email.to.length });
  return { sentTo: email.to };
};
