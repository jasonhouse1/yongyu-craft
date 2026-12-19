// 測試子程序只允許回環監聽和連線。啟動真實 server.ts，於第一次輪詢前完成無 DB 請求。
import { Server } from "node:http";
import { Socket } from "node:net";
import { randomUUID } from "node:crypto";

const listen = Server.prototype.listen;
const connect = Socket.prototype.connect;
const host = "127.0.0.1";
const session = randomUUID();
process.env.ADMIN_SECRET_KEY = session;
process.env.JWT_SECRET = randomUUID();
Socket.prototype.connect = function (...args) {
  const options = Array.isArray(args[0]) ? args[0][0] : args[0];
  if (options?.host !== host) throw Error("PROBE_NETWORK_DENIED");
  return connect.apply(this, args);
};
Server.prototype.listen = function () {
  console.log("PROBE_LISTEN");
  this.once("listening", async () => {
    const base = "http://" + host + ":" + this.address().port;
    const request = (method, authorized = true) => fetch(base + "/api/admin/works?limit=0", {
      method, redirect: "error", headers: authorized ? { "x-admin-key": session } : {},
    });
    try {
      const results = [];
      for (const method of ["GET", "HEAD", "POST", "POST"]) {
        const res = await request(method);
        results.push(res.status);
        if (res.status === 429 && (!res.headers.has("retry-after")
          || res.headers.get("cache-control") !== "no-store")) throw Error("PROBE_HEADERS");
      }
      results.push((await request("GET", false)).status, (await request("GET", false)).status);
      console.log("PROBE_HTTP", results.join(","));
    } catch {
      process.exitCode = 2;
    } finally {
      this.close();
      this.closeAllConnections();
    }
  });
  // 只測監聽與 HTTP。刻意不進入正式 onListening 啟動兩個輪詢器，讓連線自然排空。
  return listen.call(this, 0, host);
};
