import { inquiryLimits } from "./inquiry-limits";
import { Request, Response, NextFunction } from "express";

export function adminAuthMiddleware(
  req: Request,
  res: Response,
  next: NextFunction
): void {
  if (!process.env.ADMIN_SECRET_KEY) {
    res.status(503).json({ code: "CONFIG_ERROR", message: "Admin not configured" });
    return;
  }
  const settle = inquiryLimits(req)?.failure(req, res, "admin");
  if (settle === null) return;
  const key = req.headers["x-admin-key"];
  const invalid = !key || key !== process.env.ADMIN_SECRET_KEY;
  settle?.(invalid);
  if (invalid) {
    res.status(401).json({ code: "UNAUTHORIZED", message: "Invalid admin key" });
    return;
  }
  next();
}
