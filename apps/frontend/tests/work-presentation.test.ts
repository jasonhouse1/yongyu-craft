import assert from "node:assert/strict";
import { test } from "node:test";
import { workImagesFor, workVideoFor } from "../lib/standInImages";
import { workOffer } from "../lib/workOffer";

const media = { id: "test-ring", titleZh: "流光戒指", coverImage: "" };
const offer = {
  isAvailable: true, isCustomizable: false, currency: "TWD",
  priceType: "fixed", price: 12345,
} as const;

test("缺圖不依作品名稱補上概念圖，封面與圖廊都排除已知概念圖", () => {
  assert.deepEqual(workImagesFor(media), []);
  assert.deepEqual(workImagesFor({
    ...media, coverImage: "/images/works/liuguang-ring.png",
    images: [
      "https://cdn.example.com/images/works/shanlan-bracelet.png?v=1",
      "/images/works/xinggui-necklace.png#main",
      "/images/works/%73huidi-earring.png",
    ].map((url, i) => ({ url, id: String(i), sortOrder: i })),
  }), []);
});

test("後台封面在前，圖廊去重並保留替代文字，無封面時改用第一張可用圖", () => {
  const images = [
    { id: "1", url: "/media/side.webp", sortOrder: 0, altZh: "側面" },
    { id: "2", url: "/media/cover.webp", sortOrder: 1 },
    { id: "3", url: " /media/side.webp ", sortOrder: 2 },
  ];
  const approved = [images[0].url, images[1].url];
  const result = workImagesFor({ ...media, coverImage: images[1].url, images }, approved);
  assert.deepEqual(result, [
    { url: images[1].url, altZh: media.titleZh },
    { url: images[0].url, altZh: "側面" },
  ]);
  assert.equal(workImagesFor({ ...media, images }, approved)[0].url, images[0].url);
});

test("未登錄的上傳圖、靜態圖與影片維持缺圖", () => {
  for (const coverImage of ["/media/unreviewed.webp", "/images/works/lumiere-ring/main.png", "https://example.test/image.png"]) {
    assert.deepEqual(workImagesFor({ ...media, coverImage }), []);
    assert.equal(workVideoFor({ id: media.id, videoUrl: "/videos/lumiere-hero.mp4" }), undefined);
  }
});

test("定價、區間價與幣別依後台欄位顯示", () => {
  assert.equal(workOffer(offer).summary, "NT$ 12,345");
  assert.equal(workOffer({ ...offer, currency: "USD", price: 250.25 }).summary, "USD 250.25");
  assert.equal(workOffer({ ...offer, priceType: "range", priceMin: 3000, priceMax: 8000, isCustomizable: true }).summary,
    "NT$ 3,000 – 8,000 · 可客製");
});

test("洽詢價、異常價格、缺少幣別或區間不完整時不猜價格", () => {
  for (const patch of [
    { priceType: "inquiry" }, { price: undefined }, { price: 0 }, { price: NaN }, { currency: "" },
    { priceType: "range", priceMin: 100 }, { priceType: "range", priceMin: 100, priceMax: 80 },
  ] as const) {
    assert.equal(workOffer({ ...offer, ...patch }).summary, "洽詢價格");
  }
});

test("不可購買不等於已售出，僅在可客製時預選客製詢價", () => {
  const unavailable = { ...offer, isAvailable: false };
  assert.deepEqual(workOffer(unavailable), {
    summary: "暫不販售", action: "詢問作品細節", inquiryType: "artwork",
  });
  assert.deepEqual(workOffer({ ...unavailable, isCustomizable: true }), {
    summary: "暫不販售 · 可客製", action: "洽詢客製", inquiryType: "custom",
  });
});

test("無供應資料不推斷暫不販售、已售或有庫存，客製亦需明示", () => {
  for (const isAvailable of [undefined, null, 0, "false", "true"]) {
    const input = { ...offer, isAvailable } as unknown as Parameters<typeof workOffer>[0];
    assert.deepEqual(workOffer(input), {
      summary: "供應狀態待確認", action: "詢問作品細節", inquiryType: "artwork",
    });
    assert.equal(workOffer({ ...input, isCustomizable: true }).summary, "供應狀態待確認 · 可客製");
  }
});

test("未知三碼幣別、空值與不可報的金額不應顯示數字", () => {
  for (const currency of [undefined, "", "   ", "ZZZ", "XXX", "ABC", "NT$", "US"]) {
    assert.equal(workOffer({ ...offer, currency }).summary, "洽詢價格");
    assert.equal(workOffer({ ...offer, currency, priceType: "range", priceMin: 1, priceMax: 2 }).summary, "洽詢價格");
  }
  for (const price of [-1, 0.001, 1.999, Infinity, -Infinity, NaN, 1e10, undefined]) {
    assert.equal(workOffer({ ...offer, price }).summary, "洽詢價格");
    assert.equal(workOffer({ ...offer, priceType: "range", priceMin: 1, priceMax: price }).summary, "洽詢價格");
  }
  assert.equal(workOffer({ ...offer, price: 9999999999.99, currency: " twd " }).summary, "NT$ 9,999,999,999.99");
  assert.equal(workOffer({ ...offer, currency: "usd", priceType: "range", priceMin: 0.01, priceMax: 1500.25 }).summary,
    "USD 0.01 – 1,500.25");
});
