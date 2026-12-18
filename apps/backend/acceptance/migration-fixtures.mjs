import assert from "node:assert/strict";

// 只由 M3 已核對身分的一次性升級庫呼叫。驗證拒絕原因，避免把語法錯誤當成保護成功。
async function expectRefusal(client, sql, reason) {
  try {
    await assert.rejects(client.query(sql), reason);
  } finally {
    await client.query("ROLLBACK");
  }
}

// 比對舊欄位的完整內容，包含時間、金額、JSON 及三個舊狀態；不輸出資料列。
async function originalRows(client, archived = false) {
  const schema = archived ? "ap_r23_legacy" : "public";
  const { rows } = await client.query(`
    SELECT
      (SELECT jsonb_agg(to_jsonb(p) ORDER BY id) FROM ${schema}.products p) AS products,
      (SELECT jsonb_agg(to_jsonb(m) ORDER BY "snapshotSeq") FROM ${schema}.snapshot_metadata m) AS metadata,
      (SELECT jsonb_agg(to_jsonb(v) ORDER BY "productId", market, "snapshotSeq")
        FROM ${schema}.product_public_views v) AS views,
      (SELECT jsonb_agg(to_jsonb(i) ORDER BY id) FROM (
        SELECT id, name, email, phone, message, products, status, "repliedAt", "createdAt", "updatedAt"
        FROM inquiries
      ) i) AS inquiries,
      (SELECT jsonb_agg(to_jsonb(o) ORDER BY id) FROM orders o) AS orders,
      (SELECT jsonb_agg(to_jsonb(s) ORDER BY scope) FROM snapshot_sequences s) AS sequences,
      (SELECT jsonb_agg(to_jsonb(e) ORDER BY "eventId") FROM outbox_events e) AS events`);
  return rows[0];
}

export async function prepareUpgrade(client) {
  await client.query(`
    INSERT INTO products (id, slug, name, category, "priceType", material, technique, dimensions, images,
                          "isPublished", "sortOrder", "updatedAt")
    VALUES ('m3', 'test-m3', 'TEST', 'TEST', 'hidden', 'TEST', 'TEST', 'TEST', '["test"]', false, 3, now());
    INSERT INTO snapshot_metadata ("snapshotSeq", "aggregateType", "aggregateId", market,
      "priceVersion", "inventoryVersion", "storyVersion", "taxVersion", "causalHash", "validFrom")
    VALUES (42, 'TEST', 'm3', 'TEST', 1, 1, 1, 1, 'test-m3', now());
    INSERT INTO product_public_views ("productId", market, "snapshotSeq", "priceAmount", "priceCurrency",
      "priceBreakdown", "availableQty", "reservedQty", "storyTitle", "storyChapterCnt", "updatedAt")
    VALUES ('m3', 'TEST', 42, 12.34, 'TWD', '{}', 0, 0, '{"test":true}', 1, now());
    INSERT INTO inquiries (id, name, email, message, products, status, "updatedAt")
    SELECT 'm3-' || s, 'TEST', 'm3@example.invalid', 'TEST',
           CASE WHEN s = 'pending' THEN '[]' ELSE '[{"test":true}]' END::jsonb, s::"InquiryStatus", now()
    FROM unnest(ARRAY['pending', 'replied', 'closed']) AS states(s);
    INSERT INTO orders (id, "inquiryId", "totalAmount", "updatedAt")
    VALUES ('m3', 'm3-pending', 12.34, now());
    INSERT INTO snapshot_sequences (scope, "currentSeq", "updatedAt") VALUES ('m3', 42, now());
    INSERT INTO outbox_events ("eventId", "aggregateType", "aggregateId", "eventType", payload, "correlationId",
                               status, "retryCount", "processedAt", "errorMessage")
    VALUES ('m3-1', 'TEST', 'm3-pending', 'TEST', '{}', 'm3', 'processed', 1, now(), NULL),
           ('m3-2', 'TEST', 'm3-pending', 'TEST', '{}', 'm3', 'unknown', 2, NULL, 'UNCONFIRMED');`);
  const before = await originalRows(client);
  assert.deepEqual(Object.values(before).map(rows => rows.length), [1, 1, 1, 3, 1, 1, 2]);
  return before;
}

export async function checkRollback(client, before, sql) {
  // MG-07 故意在封存、enum 與詢價改型別之後撞名，確認沒有部分提交。
  await client.query("CREATE VIEW public.works AS SELECT 1 AS id");
  await expectRefusal(client, sql, { code: "42P07" });
  assert.deepEqual(await originalRows(client), before);
  const result = await client.query("SELECT to_regnamespace('ap_r23_legacy') IS NULL AS clean");
  assert.equal(result.rows[0].clean, true);
  await client.query("DROP VIEW public.works");
}

export async function checkUpgrade(client, before, sql) {
  await expectRefusal(client, sql, { code: "P0001", message: "AP-R23: expected public init tables only; review baseline" });
  assert.deepEqual(await originalRows(client, true), before);
  const { rows: [archive] } = await client.query(`
    SELECT NOT EXISTS (SELECT FROM public.products) AND NOT EXISTS (SELECT FROM public.works) AS unpublished,
      EXISTS (SELECT FROM pg_constraint WHERE conrelid = 'ap_r23_legacy.product_public_views'::regclass
        AND confrelid = 'ap_r23_legacy.snapshot_metadata'::regclass AND contype = 'f'
        AND confdeltype = 'r' AND confupdtype = 'c' AND convalidated) AS fk`);
  assert.deepEqual(archive, { unpublished: true, fk: true });
  const existing = await client.query(`
    SELECT 1 FROM inquiries WHERE "inquiryType" = 'artwork' AND NOT "needsShipping" AND "adminNote" IS NULL`);
  assert.equal(existing.rowCount, 3);
  const inserted = await client.query(`
    INSERT INTO inquiries (id, name, email, message, "updatedAt")
    VALUES ('m3-new', 'TEST', 'm3@example.invalid', 'TEST', now())
    RETURNING status, products, "inquiryType", "needsShipping"`);
  assert.deepEqual(inserted.rows, [{ status: "new", products: null, inquiryType: "artwork", needsShipping: false }]);
}
