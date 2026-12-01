-- Synthetic only. No server, mail worker, real customer or seed script.
INSERT INTO categories(id,"slugZh","slugEn","nameZh","updatedAt") VALUES('fixture-category','fixture-zh','fixture-en','虛構分類','2026-12-01');
INSERT INTO works(id,slug,"titleZh","descriptionZh","categoryId",materials,techniques,"priceType",price,"updatedAt")
 VALUES('fixture-work','fixture-work','虛構作品','合成資料','fixture-category',ARRAY['fixture-metal'],ARRAY['fixture-technique'],'fixed',123.45,'2026-12-01');
INSERT INTO work_images(id,"workId",url) VALUES('fixture-image','fixture-work','/media/00000000-0000-4000-8000-000000000040.webp');
INSERT INTO members(id,email,"passwordHash","updatedAt") VALUES('fixture-member','member@db001.invalid','NOT-A-REAL-HASH','2026-12-01');
INSERT INTO favorites(id,"memberId","workId") VALUES('fixture-favorite','fixture-member','fixture-work');
INSERT INTO inquiries(id,name,email,message,"updatedAt") VALUES('fixture-inquiry','虛構顧客','inquiry@db001.invalid','synthetic-message','2026-12-01');
INSERT INTO orders(id,"inquiryId","totalAmount","updatedAt") VALUES('fixture-order','fixture-inquiry',123.45,'2026-12-01');
INSERT INTO campaigns(id,title,"updatedAt") VALUES('fixture-campaign','虛構活動','2026-12-01');
INSERT INTO products(id,name,category,"updatedAt") VALUES('fixture-product','虛構商品','fixture','2026-12-01');
INSERT INTO snapshot_sequences(scope,"currentSeq","updatedAt") VALUES('fixture-scope',9007199254740993,'2026-12-01');
INSERT INTO outbox_events("eventId","aggregateType","aggregateId","eventType",payload,"correlationId")
 VALUES('fixture-event','fixture','fixture-work','NEVER_DISPATCHED','{"synthetic":true}','fixture-correlation');
