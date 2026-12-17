import { Request, Response, NextFunction } from "express";
import jwt from "jsonwebtoken";

export type MemberRequest = Request & { member: { memberId: string; email: string } };
import { JWT_SECRET } from "../auth/jwt";

export function memberAuthMiddleware(
  req: Request,
  res: Response,
  next: NextFunction
): void {
  const auth = req.headers.authorization;
  if (!auth?.startsWith("Bearer ")) {
    res.status(401).json({ code: "UNAUTHORIZED", message: "請先登入" });
    return;
  }
  const token = auth.slice(7);
  try {
    const payload = jwt.verify(token, JWT_SECRET);
    if (typeof payload !== "object" || typeof payload.memberId !== "string" || !payload.memberId
      || typeof payload.email !== "string" || !payload.email) {
      res.status(401).json({ code: "UNAUTHORIZED", message: "請重新登入" });
      return;
    }
    (req as MemberRequest).member = { memberId: payload.memberId, email: payload.email };
    next();
  } catch {
    res.status(401).json({ code: "TOKEN_EXPIRED", message: "登入已過期" });
  }
}
