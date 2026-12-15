// WO-H02-K06-IDENTITY-01 · H02-E: HTTP layer for staff identity (isolated MVP).
// NOT mounted in the production app (server.ts); the import-graph guard in CI enforces that until cutover is approved.
//
// - Session: __Host- cookie only (HttpOnly, Secure, SameSite=Strict, Path=/). Never read from body, query or headers.
// - CSRF for every state-changing request: exact Origin allowlist (+ Sec-Fetch-Site when sent) AND the per-session
//   CSRF token in the X-YY-Staff-CSRF header, compared by the database against the session's hash.
// - The acting staff member is derived from the session only; body/query fields such as actor, staffId, role or
//   permission are never read as identity.
// - Errors are generic; authentication failures never say whether an account exists.
// H02-F additions:
// - Sensitive operations: propose → H02 confirmation page (GET /step-up/intents/:id) → passkey ceremony → one grant id,
//   which the sensitive route names in its body (grantId). Business back offices can only propose (F-17).
// - E-F02: Cache-Control: no-store is the very first middleware (also on parser / origin errors).
// - E-F04: CSRF token recovery after a reload: the login also sets a readable __Host- CSRF cookie (Secure, SameSite=Strict,
//   Path=/). Same-origin script reads it and echoes it in X-YY-Staff-CSRF; the database still checks it against the
//   session's own hash, so the cookie alone proves nothing (a cross-site page can neither read it nor set the header).
// - E-F05: per-client rate limit and body-size cap (in-memory; a multi-instance deployment must swap in a shared store
//   before the router is mounted).
// WO-H02-HERO-INTEGRATION-01 I-A additions:
// - I-A1 trusted confirmation page (GET /confirm, confirm.js, confirm.css; see confirm-page.ts) and security headers on
//   every response (frame-ancestors 'none', X-Frame-Options DENY, nosniff, COOP/CORP same-origin, no-referrer).
// - Origin isolation: the router serves exactly the H02 origins; constructing it with an origin that is also listed as
//   a business back-office origin throws, so a back office can never become "same-origin" with H02 (cookies, CSRF
//   header, confirmation page).
// - I-A5 own extra passkey (POST /passkeys/add/begin|finish), I-A6 role revocation (POST /staff/:id/roles/revoke).
// - G: a failure after the database committed the token issue is "redo_intent" (409); the grant is never reused.
import express, { type NextFunction, type Request, type Response, type Router } from "express";
import type { StaffAccessService } from "./access.service";
import { StepUpError, type StaffStepUpService } from "./step-up.service";
import { PasskeyError, STAFF_PRELOGIN_COOKIE, STAFF_PRELOGIN_COOKIE_OPTIONS, type StaffPasskeyService } from "./passkey.service";
import { STAFF_SESSION_COOKIE, STAFF_SESSION_COOKIE_OPTIONS, type StaffSessionService } from "./session.service";
import type { StaffServiceTokenService } from "./service-token";
import { CONFIRM_CSS, CONFIRM_HTML, CONFIRM_JS, CONFIRM_PAGE_CSP } from "./confirm-page";
import { OwnPasskeyError, type StaffOwnPasskeyService } from "./own-passkey.service";

export const STAFF_CSRF_HEADER = "x-yy-staff-csrf";
/** E-F04: readable by same-origin script only (no HttpOnly); never accepted without the header + database hash check */
export const STAFF_CSRF_COOKIE = "__Host-yy_staff_csrf";
export const STAFF_CSRF_COOKIE_OPTIONS = Object.freeze({ httpOnly: false, secure: true, sameSite: "strict" as const, path: "/" });

export type RateLimits = { windowMs: number; max: number; authMax: number };
export const DEFAULT_RATE_LIMITS: RateLimits = Object.freeze({ windowMs: 60_000, max: 120, authMax: 20 });

/** Fixed-window limiter keyed by client address; authentication ceremonies get the smaller budget */
export function rateLimiter(limits: RateLimits) {
  const hits = new Map<string, { n: number; until: number }>();
  const AUTH = /^\/(login|register|step-up|passkeys)\//;
  return (req: Request, res: Response, next: NextFunction) => {
    const now = Date.now();
    if (hits.size > 10_000) for (const [k, v] of hits) if (v.until <= now) hits.delete(k);
    const auth = AUTH.test(req.path);
    const key = `${auth ? "a" : "g"}:${req.ip ?? "?"}`;
    let e = hits.get(key);
    if (!e || e.until <= now) {
      e = { n: 0, until: now + limits.windowMs };
      hits.set(key, e);
    }
    e.n += 1;
    if (e.n > (auth ? limits.authMax : limits.max)) {
      res.set("Retry-After", String(Math.ceil((e.until - now) / 1000)));
      res.status(429).json({ error: "rate_limited" });
      return;
    }
    next();
  };
}

export function readCookie(req: Request, name: string): string | undefined {
  const raw = req.headers.cookie;
  if (typeof raw !== "string") return undefined;
  let found: string | undefined;
  for (const part of raw.split(";")) {
    const i = part.indexOf("=");
    if (i < 0 || part.slice(0, i).trim() !== name) continue;
    if (found !== undefined) return undefined; // duplicate cookie names (cookie tossing) → treat as absent
    found = part.slice(i + 1).trim();
  }
  return found;
}

const SAFE = new Set(["GET", "HEAD"]);

/** Origin check for state-changing requests (login CSRF included) */
export function sameOriginGuard(origins: readonly string[]) {
  const allow = new Set(origins);
  return (req: Request, res: Response, next: NextFunction) => {
    if (SAFE.has(req.method)) return next();
    const origin = req.get("origin");
    const site = req.get("sec-fetch-site");
    if (!origin || !allow.has(origin) || (site !== undefined && site !== "same-origin")) {
      res.status(403).json({ error: "forbidden" });
      return;
    }
    next();
  };
}

/**
 * Route guard other modules can use for non-sensitive permissions; sets res.locals.staffId from the session.
 * E-F03: this is a pre-check only. It is NOT an atomic authorization for a later business write in another module —
 * the permission can be revoked between this check and that write. Modules whose writes need authorization and data
 * change to be consistent must define their own contract (e.g. re-check inside their own transaction, or a step-up
 * grant consumed by the database in the same transaction as the write). Sensitive permissions are always refused here.
 */
export function requireStaffPermission(access: StaffAccessService, permission: string) {
  return async (req: Request, res: Response, next: NextFunction) => {
    try {
      const staffId = await access.authorize(readCookie(req, STAFF_SESSION_COOKIE), req.get(STAFF_CSRF_HEADER) ?? null, permission, !SAFE.has(req.method));
      if (!staffId) {
        res.status(403).json({ error: "forbidden" });
        return;
      }
      res.locals.staffId = staffId;
      next();
    } catch (e) {
      next(e);
    }
  };
}

export function createStaffIdentityRouter(deps: {
  passkeys: StaffPasskeyService;
  sessions: StaffSessionService;
  access: StaffAccessService;
  stepUp: StaffStepUpService;
  /** H02-G: optional — only an H02 deployment that holds the signing private key mounts the token route */
  tokens?: StaffServiceTokenService;
  /** I-A5: optional — mounts the own-passkey routes */
  ownPasskeys?: StaffOwnPasskeyService;
  /** The H02 origin(s): the only origins allowed to make state-changing requests */
  origins: readonly string[];
  /** Business back-office origins (never allowed here; listed so a misconfiguration that overlaps them fails at start-up) */
  businessOrigins?: readonly string[];
  limits?: RateLimits;
}): Router {
  const { passkeys, sessions, access, stepUp } = deps;
  if (deps.origins.length === 0 || deps.origins.some((o) => (deps.businessOrigins ?? []).includes(o))) {
    throw new Error("H02 origins must be non-empty and disjoint from business back-office origins");
  }
  const r = express.Router();
  r.use((_req, res, next) => {
    res.set({
      "Cache-Control": "no-store", // E-F02: first, so parser/origin/limit errors are never cached either
      "Content-Security-Policy": "default-src 'none'; frame-ancestors 'none'",
      "X-Frame-Options": "DENY",
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "no-referrer",
      "Cross-Origin-Opener-Policy": "same-origin",
      "Cross-Origin-Resource-Policy": "same-origin",
    });
    next();
  });
  r.use(rateLimiter(deps.limits ?? DEFAULT_RATE_LIMITS));
  r.use(sameOriginGuard(deps.origins));
  r.use(express.json({ limit: "16kb" }));
  const session = (req: Request) => readCookie(req, STAFF_SESSION_COOKIE);
  const csrf = (req: Request) => req.get(STAFF_CSRF_HEADER);
  const grant = (req: Request) => req.body?.grantId;
  const wrap = (fn: (req: Request, res: Response) => Promise<void>) => (req: Request, res: Response, next: NextFunction) => {
    fn(req, res).catch(next);
  };
  const clearSession = (res: Response) => {
    res.clearCookie(STAFF_SESSION_COOKIE, STAFF_SESSION_COOKIE_OPTIONS);
    res.clearCookie(STAFF_CSRF_COOKIE, STAFF_CSRF_COOKIE_OPTIONS);
  };

  // ── I-A1: trusted confirmation page (static; everything shown comes from the database through the JSON API) ──
  r.get("/confirm", (_req, res) => {
    res.set("Content-Security-Policy", CONFIRM_PAGE_CSP).type("html").send(CONFIRM_HTML);
  });
  r.get("/confirm.js", (_req, res) => {
    res.type("application/javascript").send(CONFIRM_JS);
  });
  r.get("/confirm.css", (_req, res) => {
    res.type("text/css").send(CONFIRM_CSS);
  });

  // Registration with a one-time invite (the invite token travels in the body; it is not a session)
  r.post("/register/begin", wrap(async (req, res) => {
    try {
      res.json(await passkeys.beginRegistration(req.body?.enrollmentToken));
    } catch (e) {
      if (!(e instanceof PasskeyError)) throw e;
      res.status(400).json({ error: e.code });
    }
  }));
  r.post("/register/finish", wrap(async (req, res) => {
    try {
      await passkeys.finishRegistration(req.body?.enrollmentToken, req.body?.response, req.body?.label);
      res.status(204).end();
    } catch (e) {
      if (!(e instanceof PasskeyError)) throw e;
      res.status(400).json({ error: e.code });
    }
  }));

  r.post("/login/begin", wrap(async (_req, res) => {
    const { options, preloginToken } = await passkeys.beginLogin();
    res.cookie(STAFF_PRELOGIN_COOKIE, preloginToken, STAFF_PRELOGIN_COOKIE_OPTIONS);
    res.json(options);
  }));

  r.post("/login/finish", wrap(async (req, res) => {
    const prelogin = readCookie(req, STAFF_PRELOGIN_COOKIE);
    res.clearCookie(STAFF_PRELOGIN_COOKIE, { ...STAFF_PRELOGIN_COOKIE_OPTIONS, maxAge: undefined });
    try {
      const out = await passkeys.finishLogin(req.body, prelogin);
      res.cookie(STAFF_SESSION_COOKIE, out.session.token, { ...STAFF_SESSION_COOKIE_OPTIONS, expires: out.session.expiresAt });
      res.cookie(STAFF_CSRF_COOKIE, out.session.csrfToken, { ...STAFF_CSRF_COOKIE_OPTIONS, expires: out.session.expiresAt });
      res.json({ csrfToken: out.session.csrfToken, expiresAt: out.session.expiresAt.toISOString() });
    } catch (e) {
      if (e instanceof PasskeyError) {
        res.status(401).json({ error: e.code });
        return;
      }
      throw e;
    }
  }));

  r.get("/me", wrap(async (req, res) => {
    const me = await access.whoami(session(req));
    if (!me) {
      res.status(401).json({ error: "unauthorized" });
      return;
    }
    res.json(me);
  }));

  r.post("/logout", wrap(async (req, res) => {
    const ok = await sessions.logout(session(req), csrf(req));
    if (ok) clearSession(res);
    res.status(ok ? 204 : 403).end();
  }));

  r.post("/logout-all", wrap(async (req, res) => {
    const n = await sessions.logoutAll(session(req), csrf(req));
    if (n > 0) clearSession(res);
    res.status(n > 0 ? 204 : 403).end();
  }));

  // ── Step-up: propose (any back office) → trusted view → passkey ceremony → grant id ──
  r.post("/step-up/intents", wrap(async (req, res) => {
    const o = await stepUp.propose(session(req), csrf(req), req.body?.action, req.body?.target, req.body?.params);
    if (o.ok) res.status(201).json({ intentId: o.intentId, expiresAt: o.expiresAt?.toISOString() });
    else res.status(o.reason === "denied" ? 403 : 409).json({ error: o.reason ?? "denied" });
  }));
  r.get("/step-up/intents/:id", wrap(async (req, res) => {
    const v = await stepUp.view(session(req), req.params.id);
    if (!v) {
      res.status(404).json({ error: "not_found" });
      return;
    }
    res.json({ ...v, expiresAt: v.expiresAt.toISOString() });
  }));
  r.post("/step-up/intents/:id/begin", wrap(async (req, res) => {
    try {
      res.json(await stepUp.begin(session(req), csrf(req), req.params.id));
    } catch (e) {
      if (!(e instanceof StepUpError)) throw e;
      res.status(403).json({ error: e.code });
    }
  }));
  r.post("/step-up/intents/:id/finish", wrap(async (req, res) => {
    try {
      const g = await stepUp.finish(session(req), csrf(req), req.params.id, req.body?.response);
      res.json({ grantId: g.grantId, expiresAt: g.expiresAt.toISOString() });
    } catch (e) {
      if (!(e instanceof StepUpError)) throw e;
      res.status(403).json({ error: e.code });
    }
  }));

  r.post("/credentials/:pk/revoke-own", wrap(async (req, res) => {
    res.status((await sessions.revokeOwnCredential(session(req), csrf(req), req.params.pk, grant(req))) ? 204 : 403).end();
  }));

  const reply = (res: Response, o: { ok: boolean; reason: string | null }, body: object = {}) => {
    if (o.ok) res.json({ ok: true, ...body });
    else res.status(o.reason === "denied" ? 403 : 409).json({ error: o.reason ?? "denied" });
  };

  r.post("/staff/:id/enrollment", wrap(async (req, res) => {
    const o = await access.issueEnrollment(session(req), csrf(req), req.params.id, grant(req));
    reply(res, o, { enrollmentToken: o.token, expiresAt: o.expiresAt?.toISOString() });
  }));

  r.post("/staff/:id/status", wrap(async (req, res) => {
    reply(res, await access.setStatus(session(req), csrf(req), req.params.id, req.body?.status, grant(req)));
  }));

  r.post("/staff/:id/sessions/revoke", wrap(async (req, res) => {
    const o = await access.revokeSessions(session(req), csrf(req), req.params.id, grant(req));
    reply(res, o, { sessionsRevoked: o.revoked });
  }));

  r.post("/staff/:id/roles", wrap(async (req, res) => {
    reply(res, await access.grantRole(session(req), csrf(req), req.params.id, req.body?.roleKey, grant(req)));
  }));

  r.post("/staff/:id/roles/revoke", wrap(async (req, res) => {
    reply(res, await access.revokeRole(session(req), csrf(req), req.params.id, req.body?.roleKey, grant(req)));
  }));

  // ── I-A5: add a passkey to the signed-in staff member's own account (one step-up grant per ceremony) ──
  const own = deps.ownPasskeys;
  if (own) {
    r.post("/passkeys/add/begin", wrap(async (req, res) => {
      try {
        res.json(await own.begin(session(req), csrf(req), grant(req)));
      } catch (e) {
        if (!(e instanceof OwnPasskeyError)) throw e;
        res.status(403).json({ error: e.code });
      }
    }));
    r.post("/passkeys/add/finish", wrap(async (req, res) => {
      try {
        await own.finish(session(req), csrf(req), grant(req), req.body?.response, req.body?.label);
        res.status(204).end();
      } catch (e) {
        if (!(e instanceof OwnPasskeyError)) throw e;
        res.status(403).json({ error: e.code });
      }
    }));
  }

  r.post("/credentials/:pk/revoke", wrap(async (req, res) => {
    reply(res, await access.revokeCredential(session(req), csrf(req), req.params.pk, grant(req)));
  }));

  // ── Dual approval ──
  r.post("/approvals", wrap(async (req, res) => {
    const b = req.body ?? {};
    const o = await access.requestApproval(session(req), csrf(req), b.kind, b.targetStaff, b.roleKey, b.reason, b.grantId);
    reply(res, o, { requestId: o.requestId, expiresAt: o.expiresAt?.toISOString() });
  }));
  r.get("/approvals", wrap(async (req, res) => {
    const list = await access.listApprovals(session(req));
    res.json(list.map((a) => ({ ...a, requestedAt: a.requestedAt.toISOString(), expiresAt: a.expiresAt.toISOString() })));
  }));
  r.post("/approvals/:id/approve", wrap(async (req, res) => {
    const o = await access.approve(session(req), csrf(req), req.params.id, grant(req));
    reply(res, o, o.enrollmentToken ? { enrollmentToken: o.enrollmentToken, expiresAt: o.expiresAt?.toISOString() } : {});
  }));

  // ── H02-G: one confirmed step-up grant → one signed service token for exactly that operation ──
  const tokens = deps.tokens;
  if (tokens) {
    r.post("/service-tokens", wrap(async (req, res) => {
      const b = req.body ?? {};
      const o = await tokens.issue(session(req), csrf(req), b.grantId, b.op, b.target, b.params);
      if (o.ok) res.json({ token: o.token, jti: o.jti, expiresAt: o.expiresAt.toISOString() });
      else if (o.reason === "signing_key_unavailable") res.status(503).json({ error: "unavailable" });
      else if (o.reason === "redo_intent") res.status(409).json({ error: "redo_intent" }); // grant spent; propose and confirm again
      else res.status(403).json({ error: "denied" });
    }));
  }

  // Generic error: never leak details (body-parser errors included)
  r.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    const status = typeof (err as { status?: unknown })?.status === "number" ? (err as { status: number }).status : 500;
    res.status(status === 413 ? 413 : status === 400 ? 400 : 500).json({ error: status === 413 ? "too_large" : status === 400 ? "bad_request" : "unavailable" });
  });
  return r;
}
