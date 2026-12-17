import express from "express";
import { randomUUID } from "node:crypto";

function escapeHtml(value) {
  return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}

export function createInbox() {
  const app = express();
  const messages = [];
  app.disable("x-powered-by");
  app.use((_req, res, next) => {
    res.set({ "Cache-Control": "no-store", "Content-Security-Policy": "default-src 'none'",
      "X-Content-Type-Options": "nosniff" });
    next();
  });
  app.post("/emails", express.json({ limit: "128kb" }), (req, res) => {
    const { from, to, subject, html } = req.body ?? {};
    const recipients = typeof to === "string" ? [to] : to;
    if (typeof from !== "string" || typeof subject !== "string" || typeof html !== "string"
      || !Array.isArray(recipients) || !recipients.length || !recipients.every(address => typeof address === "string")) {
      return res.status(400).json({ message: "Invalid test message" });
    }
    const id = randomUUID();
    if (messages.length >= 200) messages.shift();
    messages.push({ id, from, to: recipients, subject, html });
    return res.json({ id });
  });
  app.get("/", (_req, res) => {
    const list = [...messages].reverse().map(message => "<li><a href='/messages/" + message.id + "'>"
      + escapeHtml(message.subject) + "</a> ｜ " + escapeHtml(message.to.join(", ")) + "</li>").join("");
    res.type("html").send('<!doctype html><html lang="zh-Hant"><meta charset="utf-8"><title>測試用收件器</title>'
      + "<h1>測試用收件器</h1><p>重新整理可查看新通知。停止展示服務後清空。</p><ol>" + list + "</ol>");
  });
  app.get("/messages/:id", (req, res) => {
    const message = messages.find(entry => entry.id === req.params.id);
    if (!message) return res.sendStatus(404);
    return res.type("html").send(message.html);
  });
  return { app, messages };
}
