import { Resend } from "resend";

const FROM = process.env.RESEND_FROM_EMAIL?.trim();
const NOTIFY_EMAIL = process.env.INQUIRY_NOTIFY_EMAIL?.trim();

export class MailRejected extends Error {}

async function deliver(to: string | undefined, subject: string, html: string) {
  const apiKey = process.env.RESEND_API_KEY;
  if (!apiKey || !FROM || !to) throw new MailRejected("NOT_CONFIGURED");

  const { data, error } = await new Resend(apiKey).emails.send({ from: FROM, to, subject, html });
  // 網路錯誤、逾時、5xx、缺識別或互斥的回應都不能證明服務商未接單。
  if (!data?.id && error?.statusCode && [400, 401, 403, 404, 422, 429].includes(error.statusCode)) {
    throw new MailRejected("REJECTED");
  }
  if (error || !data?.id) throw new Error("UNCONFIRMED");
}

function escapeHtml(text: string) {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

export interface InquiryEmailData {
  inquiryId: string;
  name: string;
  email: string;
  phone?: string;
  inquiryType: string;
  message: string;
  workId?: string;
  budgetRange?: string;
}

export const emailService = {
  async sendInquiryNotification(data: InquiryEmailData): Promise<void> {
    await deliver(NOTIFY_EMAIL, `永裕工藝 · 新詢價 | ${data.name.replace(/[\r\n]/g, " ")}`, `<!DOCTYPE html>
<html lang="zh-TW">
<head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;padding:0;background:#080706;font-family:'Helvetica Neue',Arial,sans-serif;">
  <table width="100%" cellpadding="0" cellspacing="0" style="background:#080706;padding:40px 20px;">
    <tr><td align="center">
      <table width="600" cellpadding="0" cellspacing="0" style="max-width:600px;width:100%;">

        <!-- Header -->
        <tr><td style="padding:40px 40px 32px;border-bottom:1px solid #1A1810;">
          <p style="margin:0;font-size:11px;letter-spacing:0.25em;color:#6B6560;text-transform:uppercase;">YONGYU CRAFT</p>
          <h1 style="margin:12px 0 0;font-size:22px;font-weight:300;color:#C49A5A;letter-spacing:0.1em;">新詢價通知</h1>
        </td></tr>

        <!-- Client info -->
        <tr><td style="padding:32px 40px;background:#0D0D0B;">
          <table width="100%" cellpadding="0" cellspacing="0">
            ${[
              ["詢價編號", data.inquiryId],
              ["姓名", data.name],
              ["Email", data.email],
              ["電話", data.phone ?? "未提供"],
              ["詢價類型", data.inquiryType],
              ...(data.workId ? [["作品 ID", data.workId]] : []),
              ...(data.budgetRange ? [["預算區間", data.budgetRange]] : []),
            ]
              .map(
                ([label, value]) => `
            <tr>
              <td style="padding:10px 0;font-size:11px;letter-spacing:0.15em;color:#6B6560;width:100px;vertical-align:top;text-transform:uppercase;">${label}</td>
              <td style="padding:10px 0;font-size:14px;color:#E8ECF0;letter-spacing:0.03em;">${escapeHtml(value)}</td>
            </tr>`
              )
              .join("")}
          </table>
        </td></tr>

        <!-- Message -->
        <tr><td style="padding:24px 40px;background:#111010;border-top:1px solid #1A1810;">
          <p style="margin:0 0 12px;font-size:11px;letter-spacing:0.15em;color:#6B6560;text-transform:uppercase;">需求說明</p>
          <p style="margin:0;font-size:14px;color:rgba(232,236,240,0.8);line-height:1.8;letter-spacing:0.03em;">${escapeHtml(data.message).replace(/\n/g, "<br>")}</p>
        </td></tr>

        <!-- Footer -->
        <tr><td style="padding:24px 40px;border-top:1px solid #1A1810;">
          <p style="margin:0;font-size:11px;color:#3A3530;letter-spacing:0.1em;">永裕工藝 · Yongyu Craft · Est. Taiwan</p>
        </td></tr>

      </table>
    </td></tr>
  </table>
</body>
</html>`);
  },

  async sendInquiryConfirmation(data: {
    name: string;
    email: string;
    inquiryId: string;
  }): Promise<void> {
    await deliver(data.email, "永裕工藝 · 感謝您的信任", `<!DOCTYPE html>
<html lang="zh-TW">
<head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;padding:0;background:#080706;font-family:'Helvetica Neue',Arial,sans-serif;">
  <table width="100%" cellpadding="0" cellspacing="0" style="background:#080706;padding:40px 20px;">
    <tr><td align="center">
      <table width="600" cellpadding="0" cellspacing="0" style="max-width:600px;width:100%;">

        <tr><td style="padding:40px 40px 32px;border-bottom:1px solid #1A1810;">
          <p style="margin:0;font-size:11px;letter-spacing:0.25em;color:#6B6560;text-transform:uppercase;">YONGYU CRAFT</p>
          <h1 style="margin:12px 0 0;font-size:22px;font-weight:300;color:#C49A5A;letter-spacing:0.1em;">感謝您的信任</h1>
        </td></tr>

        <tr><td style="padding:40px;background:#0D0D0B;">
          <p style="margin:0 0 20px;font-size:16px;color:#E8ECF0;letter-spacing:0.05em;">親愛的 ${escapeHtml(data.name)}，</p>
          <p style="margin:0 0 20px;font-size:14px;color:rgba(232,236,240,0.7);line-height:1.9;letter-spacing:0.03em;">
            我們已收到您的詢價。請保留詢價編號，方便後續聯繫。
          </p>
          <p style="margin:0;font-size:11px;color:#6B6560;letter-spacing:0.1em;">詢價編號：${data.inquiryId}</p>
        </td></tr>

        <tr><td style="padding:24px 40px;border-top:1px solid #1A1810;">
          <p style="margin:0;font-size:11px;color:#3A3530;letter-spacing:0.1em;">永裕工藝 · Yongyu Craft · Est. Taiwan</p>
        </td></tr>

      </table>
    </td></tr>
  </table>
</body>
</html>`);
  },
};
const activeInquiryTransport = new Set<Promise<void>>();

export function drainInquiryTransport() {
  return Promise.allSettled(activeInquiryTransport);
}

export async function awaitInquiryDelivery(send: () => Promise<void>, timeoutMs: number) {
  const task = send();
  activeInquiryTransport.add(task);
  const settled = () => { activeInquiryTransport.delete(task); };
  void task.then(settled, settled);
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const timeout = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => reject(Error("UNCONFIRMED")), timeoutMs);
    });
    await Promise.race([task, timeout]);
  } finally {
    clearTimeout(timer);
  }
}
