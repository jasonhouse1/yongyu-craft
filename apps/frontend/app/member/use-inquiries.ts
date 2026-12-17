"use client";

import { useEffect, useState } from "react";

const api = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:3000";

type Inquiry = {
  id: string;
  inquiryType: string;
  status: string;
  message: string;
  createdAt: string;
};

export function useInquiries(token: string | null) {
  const [result, setResult] = useState<{ token: string; items: Inquiry[] | null }>();

  useEffect(() => {
    if (!token) return;
    const controller = new AbortController();
    fetch(api + "/api/member/inquiries", {
      headers: { Authorization: `Bearer ${token}` },
      cache: "no-store",
      redirect: "error",
      signal: controller.signal,
    }).then(async response => {
      if (!response.ok) throw Error("INQUIRY_READ_FAILED");
      const { items } = await response.json();
      if (!Array.isArray(items)) throw Error("INQUIRY_READ_FAILED");
      if (!controller.signal.aborted) setResult({ token, items });
    }).catch(() => {
      if (!controller.signal.aborted) setResult({ token, items: null });
    });
    return () => {
      controller.abort();
      setResult(undefined);
    };
  }, [token]);

  return token && result?.token === token ? result.items : undefined;
}
