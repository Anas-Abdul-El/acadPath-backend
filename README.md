# AcadPath backend

The API behind AcadPath, an academic planning platform for university students. Students import
their transcript, build a semester plan, test what-if scenarios and ask an AI advisor about their
own record. Admins manage universities, majors and courses.

This is my Computer Science senior project. The web app is in
[acadPath-frontend](https://github.com/Anas-Abdul-El/acadPath-frontend).

**Stack:** Node.js, Express 5, TypeScript, PostgreSQL (Neon), Prisma, Zod, Playwright, OpenRouter, Jest

## Features

- **Accounts:** email verification, access and refresh tokens, password change and account deletion
- **Transcript import:** upload a document, or sign in to the university portal through a remote browser
- **Planning:** generated study plans and what-if scenarios that respect prerequisites and credit limits
- **AI advisor:** streamed answers, with tools that only read the signed-in student's data
- **Catalog:** course extraction from university sources, plus admin routes for managing the results

## Design notes

**Refresh tokens.** Every refresh replaces the token, and the database stores only a hash of it.
Replaying an old token ends the session. The hash is swapped only if it hasn't changed, so two
requests racing with the same token can't both succeed.

**Remote portal browser.** Students can open their university portal in a headless Chromium that
runs on the server and streams to their screen. That could let someone browse the server's own
network (SSRF), so page navigation is limited to the university's domains and requests to private
addresses are blocked after DNS resolution. Each student gets an isolated browser context.

## Project structure

```
src/
  routes/        endpoints and middleware
  controllers/   HTTP in and out
  services/      business logic
  repositories/  database access (Prisma)
  schemas/       Zod request validation
  libs/, utils/  shared helpers, portal browser, parsers
tests/           Jest tests
```

## Local setup

```sh
pnpm install
pnpm browser:install   # Chromium for the student-portal import (once, and after upgrading playwright)
pnpm dev
```

`pnpm install` installs the `playwright` package but not the browser it drives. Without
`pnpm browser:install`, `POST /api/me/portal` fails with "Could not start the remote browser"
and the server log shows `Executable doesn't exist at …/ms-playwright/…`. On Linux, if Chromium
then fails on missing system libraries, run `pnpm exec playwright install-deps chromium`.

The Docker image (used on Render) already includes the matching browser.

## Tests

```sh
pnpm exec prisma generate   # once per clone, and after schema changes
pnpm test
pnpm test:types             # type-checks the tests
```

The tests replace the database, mail server and AI provider with mocks, so they need no `.env`.

## Deploying on Render

The service runs on Render's Node runtime. Playwright's Chromium is downloaded during the
build into the project folder, the only part of the build Render keeps:

- Build command: `pnpm install --frozen-lockfile && pnpm exec playwright install --only-shell chromium && pnpm run build`
- Start command: `pnpm run start`
- Environment: `PLAYWRIGHT_BROWSERS_PATH=0` and `TRUST_PROXY=true`, plus the variables in `.env.example`

### Email on Render

Render's free plan blocks the SMTP ports, so verification emails go through
[Brevo](https://www.brevo.com)'s HTTPS API there:

1. In Brevo, add and verify the sender address, then create an API key.
2. In Render, set `BREVO_API_KEY`, and set `MAIL_FROM` to that sender, e.g. `AcadPath <you@example.com>`.

If Brevo answers `unauthorized` about an unknown IP address, allow Render's outbound IPs in
Brevo's security settings. Without `BREVO_API_KEY` the API uses the `SMTP_*` variables.
