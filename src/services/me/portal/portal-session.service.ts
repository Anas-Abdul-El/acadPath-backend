import AppErr from "../../../libs/appErr.js";
import {
  getPortalStatus,
  issuePortalTicket,
  startPortalSession,
  stopPortalSession,
  type PortalTarget,
} from "../../../libs/portal/session.js";
import { PORTAL_WS_PATH } from "../../../libs/portal/socket.js";
import type { PortalSessionDto, PortalStatusDto } from "../../../types/me.dto.js";
import * as meRepo from "../../../repositories/me.repo.js";
import { ensureUniversityPortal, getSelection } from "../university/index.js";

/**
 * The portal to open for a university, from University.portalUrl. Navigation is limited
 * to University.portalAllowedHosts plus the portal URL's own host.
 */
const toPortalTarget = (university: {
  portalUrl: string | null;
  portalAllowedHosts: string[];
}): PortalTarget => {
  const startUrl = university.portalUrl;
  if (!startUrl)
    throw new AppErr(
      "We couldn't find your university's student portal. Upload your transcript instead.",
      422,
    );

  const portalHost = new URL(startUrl).hostname.toLowerCase();
  const allowedHosts = university.portalAllowedHosts
    .map((host) => host.trim().toLowerCase().replace(/^\.+/, ""))
    .filter(Boolean);
  if (!allowedHosts.includes(portalHost)) allowedHosts.push(portalHost);
  return { startUrl, allowedHosts };
};

/**
 * Starts (or reuses) the student's remote portal browser and returns a single-use
 * ticket for its WebSocket. Calling it again while a session runs just issues a new
 * ticket, which is how the page reconnects.
 */
export const startPortal = async (userId: string): Promise<PortalSessionDto> => {
  // The transcript is matched against the selected major, so that has to exist first.
  let { university } = await getSelection(userId);

  // No portal on record yet: let the AI look for it now (waits for a lookup already running).
  if (!university.portalUrl) {
    await ensureUniversityPortal(university.id);
    university = (await meRepo.getUniversityPortal(university.id)) ?? university;
  }

  const status = await startPortalSession(userId, toPortalTarget(university));
  return {
    status,
    ticket: issuePortalTicket(userId),
    socketPath: PORTAL_WS_PATH,
  };
};

export const getPortal = (userId: string): PortalStatusDto => getPortalStatus(userId);

export const stopPortal = async (userId: string): Promise<void> => {
  await stopPortalSession(userId);
};
