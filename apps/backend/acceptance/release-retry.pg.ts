import { fork } from "node:child_process";
import { once } from "node:events";
import { fileURLToPath } from "node:url";
import cors from "cors";
import express from "express";
import { expect } from "vitest";
import { prisma } from "../src/shared/db/prisma";
import { inquiryRouter } from "../src/modules/inquiry/inquiry.controller";
import { workRouter } from "../src/modules/work/work.controller";
import { createHttpWork } from "../src/shared/shutdown";

export async function checkRetry() {
  const workId = "test-custom";
  await prisma.work.create({ data: {
    id: workId, slug: "test-custom-slug", status: "archived", titleZh: "測試用客製戒指",
    categoryId: "ring", descriptionZh: "合成測試", materials: [], techniques: [],
    isAvailable: false, isCustomizable: true,
  } });
  const app = express();
  const work = createHttpWork();
  app.locals.httpWork = work;
  app.use(cors({ origin: /^http:\/\/127\.0\.0\.1:\d+$/ }), express.json());
  app.use("/api/works", workRouter);
  app.use("/api/inquiries", inquiryRouter);
  const server = app.listen(0, "127.0.0.1");
  try {
    await once(server, "listening");
    const address = server.address();
    if (!address || typeof address === "string") throw Error("測試服務未就緒");
    const origin = "http://127.0.0.1:" + address.port;
    const env: NodeJS.ProcessEnv = { YY_PG_BROWSER_ORIGIN: origin };
    for (const key of ["SystemRoot", "Path", "ComSpec", "PATHEXT", "WINDIR", "ProgramFiles",
      "ProgramFiles(x86)", "TEMP", "TMP", "LOCALAPPDATA", "USERPROFILE"]) env[key] = process.env[key];
    const browser = fork("tests/site/run.mjs", ["release-fix-pg"], {
      cwd: fileURLToPath(new URL("../../frontend/", import.meta.url)),
      execArgv: [], env, silent: true,
    });
    browser.stdout?.resume();
    browser.stderr?.resume();
    const steps = ["RT-01/first", "RT-01/retry", "RT-02/first", "RT-02/retry"];
    let step = 0;
    let failure: unknown;
    async function inspect(message: unknown) {
      if (step >= steps.length || message !== steps[step]) throw Error("瀏覽器步驟順序不符");
      const linked = step >= 2;
      const n = linked ? 2 : 1;
      const id = linked ? "RT-02" : "RT-01";
      const row = await prisma.inquiry.findFirstOrThrow({
        where: { message: id + " 合成詢價" }, select: { id: true, workId: true, inquiryType: true },
      });
      expect(row.workId).toBe(linked ? workId : null);
      expect(row.inquiryType).toBe(linked ? "custom" : "artwork");
      expect(await prisma.inquiry.count()).toBe(n);
      expect(await prisma.outboxEvent.count({ where: { aggregateType: "inquiry" } })).toBe(2 * n);
      const mail = await prisma.outboxEvent.findMany({
        where: { aggregateType: "inquiry", aggregateId: row.id }, select: { eventType: true, status: true },
      });
      expect(mail.map(m => m.eventType).sort()).toEqual(["INQUIRY_CONFIRMATION", "INQUIRY_STUDIO"]);
      expect(mail.every(m => m.status === "inquiry_queued")).toBe(true);
      const first = step % 2 === 0;
      if (first) await prisma.work.update({ where: { id: workId }, data: { status: linked ? "archived" : "published" } });
      console.log(id, first ? "首次 +1 單 +2 事件" : "重試 +0 單 +0 事件", "實庫累計", n, 2 * n);
      step++;
    }
    browser.on("message", message => {
      void inspect(message).then(() => browser.send("ok"), error => {
        failure = error;
        browser.send("failed");
      });
    });
    const [code] = await once(browser, "close");
    if (failure) throw failure;
    if (code !== 0 || step !== steps.length) throw Error("隔離瀏覽器失敗，待核步驟 " + (steps[step] ?? "結束"));
  } finally {
    server.close();
    server.closeAllConnections();
    await work.drain();
  }
}
