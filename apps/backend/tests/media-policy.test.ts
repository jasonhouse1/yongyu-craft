import { expect, it, vi } from "vitest";
import { createMediaPolicy } from "../src/modules/work/public-media";

const url = "/media/00000000-0000-4000-8000-000000000001.webp";
const video = url.replace(".webp", ".mp4");
const sha256 = "a".repeat(64);
const grant = {
  workId: "one", url, sha256, kind: "image", scope: "public-work", approvedBy: "測試",
  approvedAt: "2020-01-01T00:00:00.000Z",
};
const row = {
  id: grant.workId, status: "published", coverImage: url, videoUrl: video,
  images: [{ url, id: "private", altZh: "/unapproved", internal: "private" }, null, { url: "external" }],
};
const empty = { coverImage: "", images: [] };
const ledger = { version: 1, approvals: [grant], withdrawals: [] };

it("未附掛、草稿、下架、待審、替換、過期關聯一律拒絕", async () => {
  const policy = createMediaPolicy(ledger);
  for (const work of [{ ...row, status: "draft" }, { ...row, status: "archived" },
    { ...row, id: "other" }, { ...row, coverImage: "replaced", images: [] }]) {
    expect(policy.project(work)).toEqual(empty);
    expect(await policy.resolve(url, async () => [work])).toBeUndefined();
  }
  expect(await policy.resolve(url, async () => [])).toBeUndefined();
  const lookup = vi.fn();
  for (const approvals of [[], [{}], [{ ...grant, approvedAt: "2999-01-01T00:00:00Z" }],
    [{ ...grant, revokedAt: grant.approvedAt }], [{ ...grant, scope: "other" }],
    [grant, { ...grant, workId: "two", sha256: "b".repeat(64) }], [grant, grant]]) {
    const denied = createMediaPolicy({ ...ledger, approvals });
    expect(denied.project(row)).toEqual(empty);
    expect(await denied.resolve(url, lookup)).toBeUndefined();
  }
  expect(lookup).not.toHaveBeenCalled();
});

it("核准只投影版本網址、公開順序及型別，圖廊和影片各自可獨立授權", async () => {
  const policy = createMediaPolicy({ ...ledger, approvals: [grant, { ...grant, url: video, kind: "video" }] });
  const approved = url + "?v=" + sha256;
  expect(policy.project(row)).toEqual({
    coverImage: approved, images: [{ id: "0", url: approved, sortOrder: 0 }], videoUrl: video + "?v=" + sha256,
  });
  expect(await policy.resolve(url, async () => [{ ...row, coverImage: "" }])).toEqual({ sha256 });
  expect(await policy.resolve(video, async () => [row])).toEqual({ sha256 });
  expect(createMediaPolicy(ledger).project(row)).not.toHaveProperty("videoUrl");
});

it("共用檔案逐件解除，最後關聯消失或全域撤回立即拒絕，也封鎖同內容別名", async () => {
  const two = { ...row, id: "two" };
  const approvals = [{ ...grant, revokedAt: grant.approvedAt }, { ...grant, workId: two.id }];
  const policy = createMediaPolicy({ ...ledger, approvals });
  expect(policy.project(row)).toEqual(empty);
  expect(await policy.resolve(url, async ids => {
    expect(ids).toEqual(["two"]);
    return [row, two];
  })).toEqual({ sha256 });
  expect(await policy.resolve(url, async () => [row])).toBeUndefined();
  for (const target of [url, url.replace("1.webp", "2.webp")]) {
    const denied = createMediaPolicy({ ...ledger, approvals, withdrawals: [
      { url: target, sha256, withdrawnAt: grant.approvedAt, reason: "測試" },
    ] });
    expect(denied.project(two)).toEqual(empty);
    expect(await denied.resolve(url, async () => [two])).toBeUndefined();
  }
});
