"use client";

import { useState, useEffect, useRef } from "react";
import { submitInquiry } from "@/lib/api";
import messages from "@/messages/zh.json";
import Link from "next/link";

interface Props {
  workId?: string;
  workTitle?: string;
  initialType?: "artwork" | "custom";
}

export default function InquiryForm({ workId, workTitle, initialType }: Props) {
  const t = messages;
  const [status, setStatus] = useState<"idle" | "submitting" | "success" | "error">("idle");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [inquiryType, setInquiryType] = useState<string>(initialType ?? (workId ? "artwork" : "custom"));
  const [message, setMessage] = useState("");
  const [focusedField, setFocusedField] = useState<string | null>(null);
  const successHeadingRef = useRef<HTMLHeadingElement>(null);

  // 送出成功後把焦點移到成功標題，鍵盤與螢幕報讀器使用者才知道已送出。
  useEffect(() => {
    if (status === "success") successHeadingRef.current?.focus();
  }, [status]);

  const handleSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (status === "submitting") return;
    setStatus("submitting");
    try {
      await submitInquiry({
        name: name.trim(),
        email: email.trim(),
        phone: phone.trim() || undefined,
        inquiryType, workId,
        message: message.trim(),
      });
      setStatus("success");
    } catch {
      setStatus("error");
    }
  };

  const fieldStyle = (id: string): React.CSSProperties => ({
    border: "none",
    borderBottom: `1px solid ${focusedField === id ? "#C49A5A" : "#5A5550"}`,
    backgroundColor: "transparent",
    color: "#E8ECF0",
    padding: id === "f-type" ? "12px 28px 12px 0" : "12px 0",
    fontSize: "1rem",
    width: "100%",
    fontFamily: "var(--font-noto-sans-tc)",
    fontWeight: 300,
    letterSpacing: "0.03em",
    outline: "none",
    transition: "border-color 0.3s ease",
  });

  const labelStyle: React.CSSProperties = {
    display: "block",
    fontSize: "0.875rem",
    letterSpacing: "0.08em",
    color: "#A8A39D",
    marginBottom: "0",
    fontWeight: 300,
  };

  if (status === "success") {
    return (
      <div role="status" aria-live="polite" style={{
        padding: "1rem 0 4rem",
        maxWidth: "560px",
        display: "flex",
        flexDirection: "column",
        gap: "1.5rem",
      }}>
        <div style={{
          width: "40px",
          height: "1px",
          backgroundColor: "#C49A5A",
        }} />
        <h2 ref={successHeadingRef} tabIndex={-1} style={{
          fontFamily: "var(--font-noto-serif-tc)",
          fontSize: "1.75rem",
          fontWeight: 300,
          letterSpacing: "0.1em",
          color: "#E8ECF0",
          outline: "none",
        }}>
          {t.inquiry.successTitle}
        </h2>
        <p style={{
          fontSize: "0.9375rem",
          color: "#A8A39D",
          letterSpacing: "0.05em",
          lineHeight: 1.9,
        }}>
          {workTitle ? `已收到您對「${workTitle}」的詢問。` : "已收到您的詢問。"}
          請留意您填寫的電子郵件。
        </p>
        <Link
          href="/works"
          style={{
            marginTop: "1rem",
            fontSize: "0.75rem",
            letterSpacing: "0.15em",
            color: "var(--color-gold)",
          }}
        >
          ← {t.works.backToWorks}
        </Link>
      </div>
    );
  }

  return (
    <form
      onSubmit={handleSubmit}
      style={{
        padding: "0 0 2rem",
        maxWidth: "560px",
        display: "flex",
        flexDirection: "column",
        gap: "1.75rem",
      }}
    >
      {/* Name */}
      <div>
        <label htmlFor="f-name" style={labelStyle}>您的名字 *</label>
        <input
          id="f-name"
          type="text"
          required
          value={name}
          onChange={({ currentTarget }) => {
            currentTarget.setCustomValidity(currentTarget.value.trim() ? "" : "請填寫您的名字");
            setName(currentTarget.value);
          }}
          onFocus={() => setFocusedField("f-name")}
          onBlur={() => setFocusedField(null)}
          style={fieldStyle("f-name")}
          autoComplete="name"
        />
      </div>

      {/* Email */}
      <div>
        <label htmlFor="f-email" style={labelStyle}>聯絡方式（Email）*</label>
        <input
          id="f-email"
          type="email"
          required
          pattern=".+@.+\..+"
          title="請填寫完整的電子郵件地址"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          onFocus={() => setFocusedField("f-email")}
          onBlur={() => setFocusedField(null)}
          style={fieldStyle("f-email")}
          autoComplete="email"
        />
      </div>

      {/* Phone */}
      <div>
        <label htmlFor="f-phone" style={labelStyle}>電話（選填）</label>
        <input
          id="f-phone"
          type="tel"
          value={phone}
          onChange={(e) => setPhone(e.target.value)}
          onFocus={() => setFocusedField("f-phone")}
          onBlur={() => setFocusedField(null)}
          style={fieldStyle("f-phone")}
          autoComplete="tel"
        />
      </div>

      {/* Inquiry type */}
      <div>
        <label htmlFor="f-type" style={labelStyle}>{t.inquiry.inquiryType}</label>
        <select
          id="f-type"
          value={inquiryType}
          onChange={(e) => setInquiryType(e.target.value)}
          onFocus={() => setFocusedField("f-type")}
          onBlur={() => setFocusedField(null)}
          style={{
            ...fieldStyle("f-type"),
            appearance: "none",
            WebkitAppearance: "none",
          }}
        >
          {(Object.entries(t.inquiry.inquiryTypes) as [string, string][]).map(
            ([key, label]) => (
              <option key={key} value={key} style={{ backgroundColor: "#111010" }}>
                {label}
              </option>
            )
          )}
        </select>
      </div>

      {/* Message */}
      <div>
        <label htmlFor="f-message" style={labelStyle}>需求說明 *</label>
        <textarea
          id="f-message"
          rows={3}
          required
          value={message}
          onChange={({ currentTarget }) => {
            currentTarget.setCustomValidity(currentTarget.value.trim() ? "" : "請填寫想詢問的內容");
            setMessage(currentTarget.value);
          }}
          onFocus={() => setFocusedField("f-message")}
          onBlur={() => setFocusedField(null)}
          placeholder={workId ? "想了解價格、尺寸調整或製作時間？" : "請描述想詢問的作品或款式、預算與希望收到的日期。"}
          style={{
            ...fieldStyle("f-message"),
            resize: "vertical",
            paddingTop: "20px",
          }}
        />
      </div>

      {status === "error" && (
        <p id="inquiry-submit-error" role="alert" style={{ fontSize: "0.8125rem", color: "#f87171", letterSpacing: "0.03em" }}>
          {t.inquiry.errorMessage}。您填寫的內容還在，可以直接重試。
        </p>
      )}

      <button
        type="submit"
        disabled={status === "submitting"}
        aria-busy={status === "submitting"}
        aria-describedby={status === "error" ? "inquiry-submit-error" : undefined}
        className="btn-cta-outline"
        style={{
          alignSelf: "flex-start",
          opacity: status === "submitting" ? 0.5 : 1,
          cursor: status === "submitting" ? "not-allowed" : "pointer",
        }}
      >
        {status === "submitting" ? t.inquiry.submitting : t.inquiry.submit}
      </button>
    </form>
  );
}
