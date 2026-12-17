"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { InquiryError, submitInquiry } from "@/lib/api";
import messages from "@/messages/zh.json";
import { readAttempt, saveAttempt } from "./attempt";

interface Props {
  workId?: string;
  requestedWorkId?: string;
  workTitle?: string;
  workContext?: React.ReactNode;
  initialType?: "artwork" | "custom";
}

const errors = {
  name: "請填寫您的名字。",
  email: "請確認電子郵件地址，例如 name@example.com。",
  message: "請填寫想詢問的內容。",
  work: "這件作品已無法選取，詢價尚未送出。請在需求說明中寫下作品名稱，再改用一般詢價送出。",
  conflict: "前一筆詢價已收到。這次填寫的內容不同，尚未送出。",
  limit: "短時間內送出次數過多，請稍後再試。您填寫的內容還在。",
  size: "詢價內容過長。請縮短需求說明或其他欄位後再送出，已填內容會保留。",
  unknown: "暫時無法確認是否收到詢價。請保留原內容重試，系統會核對是否已收件。",
};

type Problem = keyof typeof errors;

export default function InquiryForm({ workId, requestedWorkId, workTitle, workContext, initialType = "artwork" }: Props) {
  const t = messages.inquiry;
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [inquiryType, setInquiryType] = useState<string>(initialType);
  const [message, setMessage] = useState("");
  const [problem, setProblem] = useState<Problem>();
  const [status, setStatus] = useState<"idle" | "pending" | "sending" | "success" | "previous">("idle");
  const [detached, setDetached] = useState(false);
  const attempt = useRef<string | undefined>(undefined);
  const locked = useRef(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const alert = useRef<HTMLParagraphElement>(null);
  const [recoveringId, setRecoveringId] = useState<string>();
  const linkedId = workId ?? recoveringId;
  const scopeId = requestedWorkId || workId;
  const scope = "yyc-inquiry:" + (scopeId ? "work:" + scopeId : "general");
  const sending = status === "sending";
  const received = status === "success" || status === "previous";

  useEffect(() => {
    // 逾時後重整可能遇到作品下架。只有本站先前保存的同作品紀錄才可恢復關聯。
    const saved = readAttempt(scope);
    if (!workId && requestedWorkId && saved && !saved.detached) {
      setRecoveringId(saved.workId === undefined ? requestedWorkId : saved.workId ?? undefined);
    }
    setDetached(saved?.detached ?? false);
    if (saved?.value === "done") setStatus("previous");
    else if (saved) {
      attempt.current = saved.value;
      setStatus("pending");
    }
  }, [scope, workId, requestedWorkId]);

  useEffect(() => {
    if (received) {
      heading.current?.focus();
      heading.current?.scrollIntoView?.({ block: "center" });
    }
    else if (problem) (document.getElementById("f-" + problem) ?? alert.current)?.focus();
  }, [received, problem]);

  function beginAnother() {
    saveAttempt(scope);
    attempt.current = undefined;
    locked.current = false;
    setStatus("idle");
    setProblem(undefined);
    setDetached(false);
    setRecoveringId(undefined);
    setName("");
    setEmail("");
    setPhone("");
    setMessage("");
    setInquiryType(initialType);
    requestAnimationFrame(() => document.getElementById("f-name")?.focus());
  }

  async function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (locked.current || received) return;
    const missing = !name.trim() ? "name" : !email.trim() ? "email" : !message.trim() ? "message" : null;
    if (missing) {
      setProblem(missing);
      document.getElementById("f-" + missing)?.focus();
      return;
    }
    locked.current = true;
    const withoutWork = detached || problem === "work" || (Boolean(recoveringId) && problem === "conflict");
    if (problem === "conflict" || problem === "work") attempt.current = undefined;
    setDetached(withoutWork);
    setProblem(undefined);
    setStatus("sending");
    try {
      attempt.current ??= crypto.randomUUID();
      saveAttempt(scope, attempt.current, withoutWork, withoutWork ? null : linkedId ?? null);
      await submitInquiry({
        name: name.trim(), email: email.trim(), phone: phone.trim() || undefined,
        inquiryType: withoutWork ? "artwork" : inquiryType,
        workId: withoutWork ? undefined : linkedId,
        message: message.trim(),
      }, attempt.current);
      saveAttempt(scope, "done", withoutWork);
      setStatus("success");
    } catch (error) {
      locked.current = false;
      setStatus("idle");
      const reason = error instanceof InquiryError ? error.code : "unknown";
      if (reason === "work" && !withoutWork) saveAttempt(scope);
      setProblem(reason);
    }
  }

  if (received) {
    return (
      <div role="status" aria-live="polite" className="inquiry-receipt">
        <h2 ref={heading} tabIndex={-1}>{t.successTitle}</h2>
        <p>
          {status === "previous" ? "此分頁稍早已送出一筆詢價。" :
            workTitle && !detached ? `已收到您對「${workTitle}」的詢問。` : "已收到您的詢問。"}
          請留意您填寫的電子郵件，無需重複送出。
        </p>
        <Link href="/works">← {messages.works.backToWorks}</Link>
        <button type="button" onClick={beginAnother}>另填一筆詢價</button>
      </div>
    );
  }

  const invalid = (field: Problem) => ({
    "aria-invalid": problem === field || undefined,
    "aria-describedby": problem === field ? "inquiry-submit-error" : undefined,
  });
  const errorMessage = problem && (
    <p ref={alert} id="inquiry-submit-error" role="alert" tabIndex={-1}>{errors[problem]}</p>
  );

  return (
    <form className="inquiry-form" onSubmit={handleSubmit} noValidate>
      {detached ? <p className="inquiry-work">一般詢價</p> : workContext}
      <p>標有 * 的欄位為必填。整份詢價內容上限為 100 KiB，中文字及特殊符號可能占用多個位元組。</p>
      {status === "pending" && (
        <p role="status">上次送出結果尚未確認。為保護隱私，本頁未儲存填寫內容。重新填入相同內容送出即可核對，無需另開分頁。</p>
      )}
      {recoveringId && !detached && <p>原作品目前無法顯示。請選擇上次的詢價類型，系統會沿用原作品編號核對。</p>}
      <fieldset disabled={sending} aria-busy={sending}>
        <div>
          <label htmlFor="f-name">您的名字 *</label>
          <input id="f-name" required value={name} autoComplete="name" {...invalid("name")}
            onChange={({ currentTarget }) => {
              currentTarget.setCustomValidity(currentTarget.value.trim() ? "" : errors.name);
              setName(currentTarget.value);
              if (problem === "name") setProblem(undefined);
            }} />
          {problem === "name" && errorMessage}
        </div>
        <div>
          <label htmlFor="f-email">聯絡方式（Email）*</label>
          {/* 由 API 的 Zod 契約檢查格式，避免瀏覽器 email 型別或額外正規式拒絕可用地址。 */}
          <input id="f-email" type="text" inputMode="email" autoCapitalize="none" spellCheck={false}
            required autoComplete="email" value={email} {...invalid("email")}
            onChange={e => {
              setEmail(e.target.value);
              if (problem === "email") setProblem(undefined);
            }} />
          {problem === "email" && errorMessage}
        </div>
        <div>
          <label htmlFor="f-phone">電話（選填）</label>
          <input id="f-phone" type="tel" autoComplete="tel" value={phone} onChange={e => setPhone(e.target.value)} />
        </div>
        <div>
          <label htmlFor="f-type">{t.inquiryType}</label>
          <select id="f-type" value={detached ? "artwork" : inquiryType} disabled={detached}
            onChange={e => setInquiryType(e.target.value)}>
            {Object.entries(t.inquiryTypes).map(([key, label]) => (
              <option key={key} value={key}>{key === "artwork" && (!linkedId || detached) ? "一般詢價" : label}</option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor="f-message">需求說明 *</label>
          <textarea id="f-message" rows={3} required value={message} {...invalid("message")}
            placeholder={workId && !detached ? "想了解價格、尺寸調整或製作時間？" : "請描述您想詢問的作品、款式或服務。"}
            onChange={({ currentTarget }) => {
              currentTarget.setCustomValidity(currentTarget.value.trim() ? "" : errors.message);
              setMessage(currentTarget.value);
              if (problem === "message") setProblem(undefined);
            }} />
          {problem === "message" && errorMessage}
        </div>
      </fieldset>
      {problem && !["name", "email", "message"].includes(problem) && errorMessage}
      <div role="status" aria-live="polite" className="sr-only">{sending ? t.submitting : ""}</div>
      <button type="submit" className="btn-cta-outline" disabled={sending} aria-busy={sending}
        aria-describedby={problem ? "inquiry-submit-error" : undefined}>
        {sending ? t.submitting : problem === "work" ? "改用一般詢價送出" :
          problem === "conflict" ? recoveringId ? "改用一般詢價另送一筆" : "將新內容另送一筆" : t.submit}
      </button>
    </form>
  );
}
