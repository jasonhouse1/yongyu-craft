import { setTimeout as pause } from "node:timers/promises";
import { chromium } from "../../frontend/node_modules/@playwright/test/index.mjs";
import { api, inbox, localEnv, memberEmail, safeError, site, studioEmail } from "./config.mjs";
import { works } from "./fixtures.mjs";

async function requireOk(response, code) {
  if (!response?.ok()) throw Error(code);
}

export async function verify(secret, messages, dir) {
  const browser = await chromium.launch({ channel: "msedge", headless: true, env: localEnv(dir), args: [
    "--disable-background-networking", "--disable-sync", "--no-first-run",
    "--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1",
  ] });
  let stage = "HOME";
  try {
    const page = await browser.newPage({ locale: "zh-TW", viewport: { width: 1280, height: 900 }, serviceWorkers: "block" });
    page.setDefaultTimeout(15000);
    await page.route("**/*", route => [site, api, inbox].includes(new URL(route.request().url()).origin)
      ? route.continue() : route.abort());
    const goto = async (path, origin = site) => requireOk(await page.goto(origin + path, { timeout: 60000 }), stage);
    const detail = work => "/works/" + work.category + "/" + work.id;
    await goto("/");
    await page.getByText("測試用展示環境・合成資料").waitFor();
    await page.locator('a[href="' + detail(works[0]) + '"]').first().waitFor({ state: "attached" });
    console.log("通過｜首頁與精選");

    stage = "CATALOGUE";
    await goto("/works");
    for (const work of works) {
      await page.locator('a[href="' + detail(work) + '"]').first().waitFor({ state: "attached" });
    }
    console.log("通過｜型錄七件");

    stage = "GALLERY";
    await goto(detail(works[0]));
    await page.getByRole("button", { name: /查看第 2 張/ }).click();
    await page.getByRole("button", { name: /放大檢視第 2 張/ }).click();
    await page.getByRole("dialog").waitFor();
    await page.getByRole("button", { name: "關閉", exact: true }).click();
    await goto(detail(works[4]));
    await page.getByText("尚無作品照片", { exact: true }).waitFor();
    await goto(detail(works[5]));
    await page.getByRole("button", { name: "播放影片" }).click();
    await page.getByText("影片暫時無法播放，已顯示照片。").waitFor();
    await page.getByRole("button", { name: /放大檢視第 1 張/ }).waitFor();
    console.log("通過｜作品詳情切圖、放大、正常缺圖與影片回退");

    stage = "INQUIRY";
    await goto("/inquiry?workId=" + works[0].id);
    const name = "測試用｜瀏覽器驗收";
    const email = "visitor-demo-1218@example.test";
    const message = "測試用｜從作品送出詢價";
    await page.locator("#f-name").fill(name);
    await page.locator("#f-email").fill(email);
    await page.locator("#f-message").fill(message);
    const sent = page.waitForResponse(response => response.url() === api + "/api/inquiries" && response.request().method() === "POST");
    await page.locator("button[type=submit]").click();
    const response = await sent;
    if (response.status() !== 201) throw Error("INQUIRY_POST_FAILED");
    const { inquiryId } = await response.json();
    await page.getByRole("heading", { name: "詢價已送出" }).waitFor();
    console.log("通過｜瀏覽器詢價送出");

    stage = "MAIL";
    const deadline = Date.now() + 15000;
    while (messages.length < 2 && Date.now() < deadline) await pause(150);
    if (messages.length !== 2 || !messages.every(mail => mail.html.includes(inquiryId))
      || !messages.some(mail => mail.to.includes(studioEmail) && mail.subject.includes("新詢價"))
      || !messages.some(mail => mail.to.includes(email) && mail.subject.includes("感謝您的信任"))) throw Error("MAIL_PAIR_MISSING");
    await goto("/", inbox);
    await page.getByRole("link", { name: /新詢價/ }).waitFor();
    await page.getByRole("link", { name: /感謝您的信任/ }).waitFor();
    console.log("通過｜本機收件器收到工作室通知與客戶確認");

    stage = "ADMIN";
    await goto("/admin/login");
    await page.locator('input[type="password"]').fill(secret.adminKey);
    await page.locator('button[type="submit"]').click();
    await page.waitForURL(site + "/admin");
    await goto("/admin/inquiries");
    await page.getByRole("button", { name: "查看 " + name + " 的詳情" }).first().click();
    await page.getByText(message, { exact: true }).waitFor();
    const admin = await page.request.get(api + "/api/admin/inquiries/" + inquiryId,
      { headers: { "x-admin-key": secret.adminKey } });
    await requireOk(admin, "ADMIN_DETAIL");
    const row = await admin.json();
    if (row.workId !== works[0].id || row.notifications.studio !== "accepted" || row.notifications.customer !== "accepted") {
      throw Error("ADMIN_DETAIL_MISMATCH");
    }
    const review = await page.request.get(api + "/api/admin/inquiries?review=1&limit=5",
      { headers: { "x-admin-key": secret.adminKey } });
    await requireOk(review, "ADMIN_REVIEW");
    const reviewRows = (await review.json()).items;
    for (const outcome of ["failed", "unknown"]) {
      if (!reviewRows.some(row => row.notifications.studio === outcome)) throw Error("ADMIN_REVIEW_MISMATCH");
    }
    const nextPage = await page.request.get(api + "/api/admin/inquiries?page=2&limit=5",
      { headers: { "x-admin-key": secret.adminKey } });
    await requireOk(nextPage, "ADMIN_PAGINATION");
    const second = await nextPage.json();
    if (second.page !== 2 || second.items.length !== 5 || second.items.some(item => item.id === inquiryId)) {
      throw Error("ADMIN_PAGINATION_MISMATCH");
    }
    console.log("通過｜瀏覽器後台登入、查單、通知結果與 API 分頁");

    stage = "MEMBER";
    const member = await page.request.post(api + "/api/member/login", { data: { email: memberEmail, password: secret.password } });
    await requireOk(member, "MEMBER_LOGIN");
    console.log("通過｜會員登入 API");
  } catch (error) {
    throw Error(stage + "_CHECK_FAILED_" + safeError(error));
  } finally {
    await browser.close();
  }
}
