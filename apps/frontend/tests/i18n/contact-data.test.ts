// About/Contact 掛載守門（#64）：聯絡資料移出語言包後，顯示值與連結必須與 r1 基線逐字相同
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { CONTACT_EMAIL, CONTACT_LINE, CONTACT_WHATSAPP, CONTACT_LINKS } from "../../lib/site/contact";

const zh = JSON.parse(readFileSync(new URL("../../messages/zh.json", import.meta.url), "utf8"));

test("聯絡資料：顯示值與 r1 基線逐字相同（yongyucraft@gmail.com／@yongyucraft／+886 912 345 678）", () => {
  assert.equal(CONTACT_EMAIL, "yongyucraft@gmail.com");
  assert.equal(CONTACT_LINE, "@yongyucraft");
  assert.equal(CONTACT_WHATSAPP, "+886 912 345 678");
});

test("聯絡資料：mailto／wa.me 與原頁面產生方式結果相同；LINE 原本無連結", () => {
  assert.equal(CONTACT_LINKS.email, "mailto:yongyucraft@gmail.com");
  assert.equal(CONTACT_LINKS.whatsapp, "https://wa.me/886912345678");
  assert.equal(CONTACT_LINKS.line, null);
});

test("聯絡資料：已不在語言包（不隨翻譯變動、不經翻譯審核）", () => {
  for (const k of ["emailValue", "lineValue", "whatsappValue"]) assert.equal(Object.hasOwn(zh.contact, k), false, k);
  const text = JSON.stringify(zh);
  for (const v of ["yongyucraft@gmail.com", "@yongyucraft", "912 345 678"]) assert.equal(text.includes(v), false, v);
});

test("About／Contact 頁不再直接匯入 messages/*.json，聯絡值不寫死在頁面", () => {
  for (const page of ["about", "contact"]) {
    const src = readFileSync(new URL(`../../app/${page}/page.tsx`, import.meta.url), "utf8");
    assert.doesNotMatch(src, /messages\/(zh|en)\.json/, page);
    assert.doesNotMatch(src, /yongyucraft@gmail\.com|912 345 678/, page);
  }
});

// S3-X01：兩頁不再有硬編碼可見文字（JSX 文字節點不得含字母／中日韓文字；字串常值不得含中日韓文字）
test("S3-X01：About／Contact 無硬編碼可見文字（AST）；英文裝飾眉標來自 BRAND_DECOR 並標 lang", async () => {
  const ts = (await import("typescript")).default;
  for (const page of ["about", "contact"]) {
    const file = new URL(`../../app/${page}/page.tsx`, import.meta.url);
    const src = readFileSync(file, "utf8");
    const sf = ts.createSourceFile(`${page}.tsx`, src, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
    const bad: string[] = [];
    const visit = (n: import("typescript").Node) => {
      if (ts.isJsxText(n) && /[\p{L}]/u.test(n.text)) bad.push(`JSX 文字：${n.text.trim()}`);
      if ((ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) && /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u.test(n.text)) bad.push(`字串：${n.text}`);
      ts.forEachChild(n, visit);
    };
    visit(sf);
    assert.deepEqual(bad, [], page);
    assert.match(src, /lang=\{BRAND_DECOR\.lang\}/, `${page} 英文眉標須標 lang`);
    assert.match(src, /<BackButton label=\{t\("common\.back"\)\} \/>/, `${page} BackButton 走 typed key`);
  }
});
