// WO-H02-K06-IDENTITY-01 · H02-E: HTTP layer for staff identity (isolated MVP).
// NOT mounted in the production app (server.ts); the import-graph guard in CI enforces that until cutover is approved.
//
// - Session: __Host- cookie only (HttpOnly, Secure, SameSite=Strict, Path=/). Never read from body, query or headers.
// - CSRF for every state-changing request: exact Origin allowlist (+ Sec-Fetch-Site when sent) AND the per-session
//   CSRF token in the X-YY-Staff-CSRF header, compared by the database against the session's hash.
// - The acting staff member is derived from the session only; body/query fields such as actor, staffId, role or
//   permission are never read as identity.
// - Errors are generic; authentication failures never say whether an account exists.
import express, { type NextFunction, type Request, type Response, type Router } from "express";
import type { StaffAccessService } from "./access.service";
import { PasskeyError, STAFF_PRELOGIN_COOKIE, STAFF_PRELOGIN_COOKIE_OPTIONS, type StaffPasskeyService } from "./passkey.service";
import { STAFF_SESSION_COOKIE, STAFF_SESSION_COOKIE_OPTIONS, type StaffSessionService } from "./session.service";

export const STAFF_CSRF_HEADER = "x-yy-staff-csrf";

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

/** Route guard other modules can use for non-sensitive permissions; sets res.locals.staffId from the session */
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
  origins: readonly string[];
}): Router {
  const { passkeys, sessions, access } = deps;
  const r = express.Router();
  r.use(express.json({ limit: "64kb" }));
  r.use(sameOriginGuard(deps.origins));
  r.use((_req, res, next) => {
    res.set("Cache-Control", "no-store");
    next();
  });
  const session = (req: Request) => readCookie(req, STAFF_SESSION_COOKIE);
  const csrf = (req: Request) => req.get(STAFF_CSRF_HEADER);
  const wrap = (fn: (req: Request, res: Response) => Promise<void>) => (req: Request, res: Response, next: NextFunction) => {
    fn(req, res).catch(next);
  };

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
    if (ok) res.clearCookie(STAFF_SESSION_COOKIE, STAFF_SESSION_COOKIE_OPTIONS);
    res.status(ok ? 204 : 403).end();
  }));

  r.post("/logout-all", wrap(async (req, res) => {
    const n = await sessions.logoutAll(session(req), csrf(req));
    if (n > 0) res.clearCookie(STAFF_SESSION_COOKIE, STAFF_SESSION_COOKIE_OPTIONS);
    res.status(n > 0 ? 204 : 403).end();
  }));

  r.post("/credentials/:pk/revoke-own", wrap(async (req, res) => {
    res.status((await sessions.revokeOwnCredential(session(req), csrf(req), req.params.pk)) ? 204 : 403).end();
  }));

  const reply = (res: Response, o: { ok: boolean; reason: string | null }, body: object = {}) => {
    if (o.ok) res.json({ ok: true, ...body });
    else res.status(o.reason === "denied" ? 403 : 409).json({ error: o.reason ?? "denied" });
  };

  r.post("/staff/:id/enrollment", wrap(async (req, res) => {
    const o = await access.issueEnrollment(session(req), csrf(req), req.params.id);
    reply(res, o, { enrollmentToken: o.token, expiresAt: o.expiresAt?.toISOString() });
  }));

  r.post("/staff/:id/status", wrap(async (req, res) => {
    reply(res, await access.setStatus(session(req), csrf(req), req.params.id, req.body?.status));
  }));

  r.post("/staff/:id/sessions/revoke", wrap(async (req, res) => {
    const o = await access.revokeSessions(session(req), csrf(req), req.params.id);
    reply(res, o, { sessionsRevoked: o.revoked });
  }));

  r.post("/credentials/:pk/revoke", wrap(async (req, res) => {
    reply(res, await access.revokeCredential(session(req), csrf(req), req.params.pk));
  }));

  // Generic error: never leak details
  r.use((_err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    res.status(500).json({ error: "unavailable" });
  });
  return r;
}
