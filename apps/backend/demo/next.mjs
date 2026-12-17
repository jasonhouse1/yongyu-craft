import "./loopback.mjs";
import http from "node:http";
import next from "../../frontend/node_modules/next/dist/server/next.js";

const host = "127.0.0.1";
const app = next({ dev: true, dir: process.cwd(), hostname: host, port: 3001, webpack: true });
const handle = app.getRequestHandler();
process.once("disconnect", () => process.exit(0));
try {
  await app.prepare();
  const server = http.createServer((req, res) => {
    res.setHeader("Content-Security-Policy",
      "default-src 'self'; script-src 'self' 'unsafe-inline' 'unsafe-eval'; style-src 'self' 'unsafe-inline'; "
      + "img-src 'self' data: blob:; media-src 'self' blob:; connect-src 'self' http://127.0.0.1:3000 ws://127.0.0.1:3001; "
      + "form-action 'self'; object-src 'none'");
    void handle(req, res);
  });
  server.once("error", () => process.exit(1));
  server.listen(3001, host, () => process.send("ready"));
} catch {
  process.exit(1);
}
