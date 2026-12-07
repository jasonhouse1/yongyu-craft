// K13 唯一受控載入點測試（#64 R01）
import { test } from "node:test";
import assert from "node:assert/strict";
import { getLoadReport, getPublicLocaleOptions, getPublicTranslator, getPageSeoLocales, getPrivateTranslator } from "../../lib/i18n/server/loader";

test("loader：只載入已驗證基線；en（未公開／draft）被排除且不外流", async () => {
  const rep = await getLoadReport();
  assert.deepEqual(rep.loaded, ["zh-TW"]);
  assert.ok(rep.excluded.some((e) => e.key === "public|en"));
  assert.ok(!JSON.stringify(rep).includes("Works")); // 報告不含內容
});

test("loader：公開入口 DTO 只有 zh-TW（掛上入口也不會出現未審語系）", async () => {
  assert.deepEqual(await getPublicLocaleOptions(), [{ code: "zh-TW", endonym: "繁體中文", dir: "ltr" }]);
});

test("loader：public translator 可用；未公開語系、私有載入 fail closed；SEO 只有 zh-TW", async () => {
  const t = await getPublicTranslator("zh-TW");
  assert.equal(t.t("inquiry.submit"), "送出詢價");
  await assert.rejects(getPublicTranslator("en"), /非公開/);
  await assert.rejects(getPublicTranslator("ja-JP"), /非公開/);
  assert.throws(() => getPrivateTranslator(), /BLOCKED/);
  assert.deepEqual(await getPageSeoLocales("about"), ["zh-TW"]);
  assert.deepEqual(await getPageSeoLocales("contact"), ["zh-TW"]);
  await assert.rejects(getPageSeoLocales("nope" as never), /未登錄/);
});
