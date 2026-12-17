"use server";

import { cookies } from "next/headers";
import { limit, statuses, validPage, validSummary, type Detail, type Page, type Result, type Status } from "./model";

const api = (process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:3000") + "/api/admin/inquiries";

async function request<T>(path: string, body?: object): Promise<Result<T>> {
  const key = (await cookies()).get("admin_key")?.value;
  if (!key) return { error: "denied" };
  try {
    const res = await fetch(api + path, {
      cache: "no-store", redirect: "error", signal: AbortSignal.timeout(12000),
      headers: { "x-admin-key": key, "Content-Type": "application/json" },
      ...(body && { method: "PUT", body: JSON.stringify(body) }),
    });
    if (res.status === 401 || res.status === 403) return { error: "denied" };
    if (res.status === 429) return { error: "limited" };
    if (res.status === 404) return { error: "missing" };
    if (res.status === 409) return { error: "changed" };
    if (!res.ok) return { error: "error" };
    return { data: await res.json() };
  } catch {
    return { error: "error" };
  }
}

function validId(id: string) {
  return typeof id === "string" && /^[A-Za-z0-9_-]{1,128}$/.test(id);
}

export async function listInquiries(page: number, status: Status | "", review: boolean): Promise<Result<Page>> {
  if (!Number.isSafeInteger(page) || page < 1 || (status !== "" && !statuses.includes(status))) return { error: "error" };
  const params = new URLSearchParams({ page: String(page), limit: String(limit) });
  if (review) params.set("review", "1");
  if (status) params.set("status", status);
  const result = await request<Page>("?" + params);
  if ("error" in result) return result;
  return validPage(result.data, page, status) ? result : { error: "error" };
}

export async function readInquiry(id: string): Promise<Result<Detail>> {
  if (!validId(id)) return { error: "error" };
  const result = await request<Detail>("/" + id);
  if ("error" in result) return result;
  const row = result.data;
  return validSummary(row) && row.id === id && typeof row.message === "string" && typeof row.email === "string"
    && (row.products === undefined || (Array.isArray(row.products)
      && row.products.every(item => typeof item?.id === "string" && typeof item.name === "string")))
    && Number.isFinite(Date.parse(row.updatedAt)) && (row.work === null || row.work?.id === row.workId)
    ? result : { error: "error" };
}

export async function markInquiry(id: string, status: Status, updatedAt: string, adminNote?: string) {
  if (!validId(id) || !statuses.includes(status) || typeof updatedAt !== "string"
    || (adminNote !== undefined && typeof adminNote !== "string")) return { error: "error" } as const;
  const result = await request<{ id: string; status: Status }>("/" + id + "/status", { status, updatedAt, adminNote });
  if ("error" in result) return result;
  return result.data?.id === id && result.data.status === status ? result : { error: "error" } as const;
}
