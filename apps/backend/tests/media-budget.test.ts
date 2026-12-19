import { fork } from "node:child_process";
import { once } from "node:events";
import { expect, it } from "vitest";

it("CAP-04／05／07 雙程序各占六個媒體槽，詢價、通知與對帳可借還連線", async () => {
  const env: NodeJS.ProcessEnv = { TSX_DISABLE_CACHE: "1" };
  for (const key of ["Path", "SystemRoot", "WINDIR", "ComSpec", "PATHEXT", "TMP", "TEMP"]) env[key] = process.env[key];
  const options = { execArgv: ["--import", "tsx"], env, windowsHide: true };
  const children = Array.from({ length: 2 }, () => {
    const child = fork(new URL("./media-budget-worker.mjs", import.meta.url), [], options);
    const closed = once(child, "exit");
    const receive = () => Promise.race([
      once(child, "message").then(([value]) => value),
      closed.then(() => { throw Error("驗收程序提前結束"); }),
    ]);
    return { child, closed, receive };
  });
  try {
    expect(await Promise.all(children.map(c => c.receive()))).toEqual(["ready", "ready"]);
    const results = await Promise.all(children.map(c => {
      const response = c.receive();
      c.child.send("start");
      return response;
    }));
    for (const result of results) {
      expect(result).toEqual({ admitted: 100, rejected: 1, media: 6, business: 4, released: 9, max: 10, total: 10, waiting: 0 });
    }
    expect(results[0].max + results[1].max + 2 + 2).toBeLessThanOrEqual(24);
    for (const { child } of children) child.send("release");
    for (const { closed } of children) expect((await closed)[0]).toBe(0);
  } finally {
    for (const { child } of children) if (child.exitCode === null && child.signalCode === null) child.kill();
    await Promise.all(children.map(c => c.closed));
  }
}, 30_000);
