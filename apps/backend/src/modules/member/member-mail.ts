import { Resend } from "resend";
import { z } from "zod";

// 建帳前確認寄件與收件連結可用，不以預設寄件人或本機網址代替缺少的設定。
export function memberMailer() {
  const key = process.env.RESEND_API_KEY?.trim();
  const from = process.env.RESEND_FROM_EMAIL?.trim();
  const frontend = process.env.FRONTEND_URL?.trim();
  if (!key || !from || !frontend || /[\r\n]/.test(from)
    || !z.string().email().safeParse(from.match(/^[^<>]+<([^<>]+)>$/)?.[1] ?? from).success) return;
  let site: URL;
  try { site = new URL(frontend); } catch { return; }
  if (site.username || site.password || site.pathname !== "/" || site.search || site.hash) return;
  if (site.protocol !== "https:" && !(site.protocol === "http:" && process.env.NODE_ENV !== "production"
    && ["localhost", "127.0.0.1"].includes(site.hostname))) return;

  return async (kind: "verify" | "reset-password", to: string, token: string) => {
    const verify = kind === "verify";
    const title = verify ? "驗證您的信箱" : "重設密碼";
    // 片段不會隨開啟連結的 HTTP 請求送到網頁伺服器。頁面再以 POST 本文提交。
    const url = site.origin + "/member/" + kind + "#token=" + token;
    const { data, error } = await new Resend(key).emails.send({
      from, to, subject: "永裕工藝 · " + title,
      html: `<p>請點選連結<a href="${url}">${title}</a>。連結有效期為 ${verify ? 24 : 1} 小時。</p>`,
    });
    // 不傳遞服務商的原始錯誤，背景追蹤僅記錄固定分類，不自動重送。
    if (error || !data?.id) throw Error("MEMBER_MAIL_UNCONFIRMED");
  };
}
