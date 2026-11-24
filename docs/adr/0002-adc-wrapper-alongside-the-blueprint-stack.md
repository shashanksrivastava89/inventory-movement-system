# ADR-0002 — An ADC wrapper hosts the prototype; the product ships on its own infrastructure

Date: 18 August 2026
Status: Accepted

## Context

The prototype has to be walkable live, in a meeting, by four roles in sequence
(DIMS-DSN-001 section 0). Doing that on a shared screen from someone's laptop works, but a
real URL behind Acme SSO is better: the India business team can open it themselves,
before and after the session, and annotate against something that behaves like a system
they are signed in to.

ADC is Acme's internal deployment platform. It takes uploaded source, provisions Azure
App Service, configures sign-in and returns a live URL, and it validates the source before
provisioning anything. Its pilot constraints are specific and strict:

- entrypoint must be `server.js` at the project root,
- no authentication library — sign-in is App Service Easy Auth, which authenticates the
  request before it reaches the app,
- no Azure client ID, tenant ID, GUID, placeholder identity value or localhost URL
  anywhere in the source,
- `app.listen(process.env.PORT || 8080, "0.0.0.0")`,
- a `/health` endpoint,
- a minimal dependency surface with no build step,
- data held in memory, because App Service's filesystem does not persist.

Those constraints and the blueprint's prescribed stack point in different directions. The
blueprint specifies a modular monolith on ASP.NET Core with Azure SQL, EF Core migrations,
a transactional outbox and Bicep infrastructure — DIMS is the system of record for demo
custody (AP-1) and its core requirement is transactional integrity. An in-memory app with
no database cannot be that system.

## Decision

Treat them as two different things, because they are.

**The product** is built per the blueprint and deploys through the blueprint's own Bicep
modules. ADC's pilot path is not its deployment route, and its "no database, no build
step" constraints do not apply to it.

**The prototype** is hosted through ADC, using a wrapper that satisfies every ADC rule
without compromising the SPA:

- root `server.js` — Express, the `currentUser` / `requireUser` helpers copied verbatim,
  `/health`, `/api/me`, static serving of `public/`, and a SPA fallback,
- root `package.json` — `express` only, `"main": "server.js"`, no build step,
- `public/` — the Vite build output, produced beforehand by `npm run build`.

The React source stays in `src/Dims.Web/` and is not part of the upload. The zip is
`server.js`, `package.json` and `public` — so what ADC validates is a plain Express server
serving plain static files, which is exactly what its "no bundler" rule is protecting
against.

The prototype's own constraint helps here rather than fighting it: it holds every change
in browser memory by design, so ADC's no-persistence rule costs nothing.

The GUID rule needs care. The imported design source in `_design/` contains a
design-system folder whose name embeds a GUID. That directory is reference material, is
not part of the upload, and its tokens were copied into `src/Dims.Web/src/styles/` under
GUID-free paths.

## Consequences

The business team gets a real URL behind Acme SSO for the walkthrough, and the
annotations come back against something they signed into.

`public/` is generated, so it is gitignored and must be rebuilt before packaging. Anyone
who packages a stale `public/` ships a stale prototype; `npm run build` immediately before
`Compress-Archive` is the guard.

The constraints are invisible to anyone reading `server.js` — nothing about the file
explains why it must not gain an auth library. `CLAUDE.md` states them so the next
session, human or AI, does not reintroduce MSAL or hardcode a client ID and quietly break
the deploy.

When Release 1a ships, the wrapper either retires or becomes the demo environment's host.
It is deliberately small enough that either is cheap.
