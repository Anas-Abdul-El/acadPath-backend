import { z } from "zod";
import logger from "../../../config/logger.js";
import { aiMessage, parseAiJson } from "../../../libs/model.js";
import { isPublicHost } from "../../../libs/portal/network-guard.js";
import { PORTAL_DISCOVERY_PROMPT } from "../../../libs/prompt.js";
import * as meRepo from "../../../repositories/me.repo.js";

/**
 * Finds a university's student-portal login page with the AI (web search) and stores it
 * on the university (portalUrl, portalAllowedHosts), where the portal browser reads it.
 *
 * The AI's answer is untrusted, so a login page is only saved when:
 *   - it is https,
 *   - it lives on the university's own domain (the website's domain or a subdomain),
 *   - its host resolves to public addresses only and answers an HTTP request.
 * When no login page passes, the university's official website is saved as the portal
 * instead, so the student can find the login from there. A portal URL set by an admin
 * is never replaced.
 */

// A university without a portal isn't searched again before this.
const RECHECK_AFTER_MS = 7 * 24 * 60 * 60_000;
const CHECK_TIMEOUT_MS = 10_000;

const httpsUrl = z.url({ protocol: /^https$/ });

const discoverySchema = z.object({
  website: httpsUrl.nullish().catch(null),
  portalUrl: httpsUrl.nullish().catch(null),
});

type UniversityPortal = NonNullable<
  Awaited<ReturnType<typeof meRepo.getUniversityPortal>>
>;

/** "https://www.aub.edu.lb/" → "aub.edu.lb". */
const siteDomain = (website: string): string | null => {
  try {
    const host = new URL(website).hostname.toLowerCase().replace(/\.$/, "");
    const domain = host.replace(/^www\d*\./, "");
    return domain.includes(".") ? domain : null;
  } catch {
    return null;
  }
};

const isWithin = (host: string, domain: string) =>
  host === domain || host.endsWith(`.${domain}`);

/** Does the URL's host resolve publicly and answer? Redirects aren't followed. */
const answers = async (url: string): Promise<boolean> => {
  if (!(await isPublicHost(new URL(url).hostname))) return false;
  try {
    const response = await fetch(url, {
      method: "GET",
      redirect: "manual",
      signal: AbortSignal.timeout(CHECK_TIMEOUT_MS),
    });
    await response.body?.cancel();
    return response.status < 500;
  } catch {
    return false;
  }
};

const discover = async (
  university: UniversityPortal,
): Promise<{ website: string | null; portalUrl: string | null; domain: string | null }> => {
  const reply = await aiMessage(
    PORTAL_DISCOVERY_PROMPT,
    JSON.stringify({
      universityName: university.name,
      universityCity: university.city,
      universityCountry: university.country,
      knownWebsite: university.website,
    }),
  );
  const parsed = discoverySchema.safeParse(parseAiJson(reply));
  if (!parsed.success) return { website: null, portalUrl: null, domain: null };

  // A website already on record is trusted over the AI's.
  const website = university.website ?? parsed.data.website ?? null;
  const domain = website ? siteDomain(website) : null;
  if (!website || !domain) return { website: null, portalUrl: null, domain: null };

  const foundWebsite = university.website ? null : website;
  const loginUrl = await checkLoginPage(university.id, parsed.data.portalUrl ?? null, domain);
  if (loginUrl) return { website: foundWebsite, portalUrl: loginUrl, domain };

  // No usable login page: open the university's official website instead. The website
  // on record may not resolve (e.g. "www." with no DNS record), so try the bare domain too.
  const candidates = [...new Set([website, `https://${domain}/`])];
  let fallback: string | null = null;
  for (const candidate of candidates)
    if (await answers(candidate)) {
      fallback = candidate;
      break;
    }
  logger.info("No student login page found; using the university website", {
    universityId: university.id,
    usable: Boolean(fallback),
  });
  return { website: foundWebsite, portalUrl: fallback, domain };
};

/** The AI's login page, if it is on the university's domain and answers; else null. */
const checkLoginPage = async (
  universityId: string,
  portalUrl: string | null,
  domain: string,
): Promise<string | null> => {
  if (!portalUrl) return null;

  const portalHost = new URL(portalUrl).hostname.toLowerCase().replace(/\.$/, "");
  if (!isWithin(portalHost, domain)) {
    logger.warn("Discovered portal is off the university's domain", {
      universityId,
      portalHost,
      domain,
    });
    return null;
  }
  if (!(await answers(portalUrl))) {
    logger.warn("Discovered portal did not answer", { universityId, portalHost });
    return null;
  }
  return portalUrl;
};

const inFlight = new Map<string, Promise<void>>();

/**
 * Looks up and saves the university's portal unless it already has one or was checked
 * recently. Concurrent calls for the same university share one lookup. Never throws:
 * a failed lookup just leaves the portal unset.
 */
export const ensureUniversityPortal = (universityId: string): Promise<void> => {
  const running = inFlight.get(universityId);
  if (running) return running;

  const lookup = (async () => {
    const university = await meRepo.getUniversityPortal(universityId);
    if (!university || university.portalUrl) return;
    if (
      university.portalCheckedAt &&
      Date.now() - university.portalCheckedAt.getTime() < RECHECK_AFTER_MS
    )
      return;

    const found = await discover(university);
    await meRepo.saveDiscoveredPortal(universityId, {
      website: found.website,
      portalUrl: found.portalUrl,
      portalAllowedHosts: found.portalUrl && found.domain ? [found.domain] : [],
    });
    logger.info("University portal lookup finished", {
      universityId,
      found: Boolean(found.portalUrl),
    });
  })()
    .catch((err: unknown) => {
      logger.warn("University portal lookup failed", { universityId, err });
    })
    .finally(() => inFlight.delete(universityId));

  inFlight.set(universityId, lookup);
  return lookup;
};
