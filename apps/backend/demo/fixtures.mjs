import { randomUUID } from "node:crypto";
import bcrypt from "bcryptjs";
import { memberEmail } from "./config.mjs";

export const missingVideo = "/demo-1218/test-unavailable.mp4";
export const mediaPath = (id, angle) => "/demo-1218/" + id + "-" + angle + ".svg";

export const works = [
  { name: "弧面戒指", category: "ring", fixed: 4200, angles: ["正面", "側面", "近觀"] },
  { name: "折線墜飾", category: "necklace", range: [5000, 8800], custom: true, angles: ["正面", "側面"] },
  { name: "雙圈手環", category: "bracelet", paused: true, angles: ["正面", "側面"] },
  { name: "切面耳飾", category: "earring", fixed: 3600, angles: ["正面", "近觀"] },
  { name: "扁圓戒指", category: "ring", paused: true, angles: [] },
  { name: "交疊戒指", category: "ring", range: [6000, 9200], custom: true, video: missingVideo, angles: ["正面", "側面", "近觀"] },
  { name: "圓片墜飾", category: "necklace", custom: true, angles: ["正面", "近觀"] },
].map((work, index) => ({ ...work, id: "demo-1218-work-" + (index + 1), order: index }));

export async function seed(db, password) {
  for (const work of works) {
    const images = work.angles.map((angle, index) => ({
      id: work.id + "-" + index, url: mediaPath(work.id, index), altZh: "測試用 " + work.name + " " + angle, sortOrder: index,
    }));
    await db.query(
      `INSERT INTO works (id,slug,"titleZh","descriptionZh","categoryId",materials,techniques,
         "priceType",price,"priceMin","priceMax","isAvailable","isCustomizable","isFeatured",
         status,"coverImage",images,"videoUrl","sortOrder","updatedAt")
       VALUES ($1,$1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,'published',$14,$15,$16,$17,now())`,
      [work.id, "測試用｜" + work.name, "測試用合成資料。展示圖為測試示意，無實際販售或報價用途。",
        work.category, ["測試用材質"], ["測試用工法"], work.fixed ? "fixed" : work.range ? "range" : "inquiry",
        work.fixed ?? null, work.range?.[0] ?? null, work.range?.[1] ?? null,
        !work.paused && !work.custom, Boolean(work.custom), work.order < 3,
        images[0]?.url ?? "", JSON.stringify(images), work.video ?? null, work.order],
    );
  }
  for (let index = 0; index < 15; index++) {
    const id = "demo-1218-inquiry-" + (index + 1);
    const kind = index % 3;
    const hoursAgo = index + 1;
    const contacted = index % 2 === 1;
    await db.query(
      `INSERT INTO inquiries (id,name,email,message,"inquiryType","workId",status,"adminNote","createdAt","updatedAt")
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,
         (now() AT TIME ZONE 'UTC') - $9::int * interval '1 hour',
         (now() AT TIME ZONE 'UTC') - $9::int * interval '1 hour')`,
      [id, "測試用｜訪客 " + (index + 1), "demo-" + (index + 1) + "@example.test",
        "測試用｜" + ["想了解作品的尺寸。", "想了解詢價流程。", "想討論客製方向。"][kind],
        kind === 2 ? "custom" : "artwork", kind === 0 ? works[0].id : null, contacted ? "contacted" : "new",
        contacted ? "測試用｜已標記聯繫" : null, hoursAgo],
    );
    const notification = ["processed", "failed", "unknown"][Math.floor(index / 3) % 3];
    for (const [eventType, status] of [["INQUIRY_STUDIO", notification], ["INQUIRY_CONFIRMATION", index % 2 ? "processed" : notification]]) {
      await db.query(
        `INSERT INTO outbox_events ("eventId",topic,"aggregateType","aggregateId","eventType",payload,"correlationId",
           status,"retryCount","createdAt","processedAt","errorMessage")
         VALUES ($1,'inquiry.mail.v2','inquiry',$2,$3,'{"version":2}',$2,$4,$5,
           (now() AT TIME ZONE 'UTC') - $6::int * interval '1 hour',
           CASE WHEN $4 = 'processed' THEN (now() AT TIME ZONE 'UTC') - $6::int * interval '1 hour' END,$7)`,
        [randomUUID(), id, eventType, status, status === "failed" ? 3 : 0, hoursAgo,
          status === "failed" ? "REJECTED" : status === "unknown" ? "UNCONFIRMED" : null],
      );
    }
  }
  await db.query(
    `INSERT INTO members (id,email,name,"passwordHash","isVerified","updatedAt")
     VALUES ('demo-1218-member',$1,'測試用｜展示會員',$2,true,now())`,
    [memberEmail, await bcrypt.hash(password, 12)],
  );
}
