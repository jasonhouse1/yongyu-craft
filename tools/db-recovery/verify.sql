-- Every assertion raises on failure; all mutations roll back, preserving dump comparisons.
BEGIN;
DO $$ DECLARE n int; BEGIN
 IF (SELECT count(*) FROM works)<>1 THEN RAISE EXCEPTION 'work count'; END IF;
 IF (SELECT price::text FROM works LIMIT 1)<>'123.45' THEN RAISE EXCEPTION 'decimal precision'; END IF;
 IF (SELECT status::text FROM works LIMIT 1)<>'draft' THEN RAISE EXCEPTION 'work default'; END IF;
 IF (SELECT "titleEn" IS NOT NULL FROM works LIMIT 1) THEN RAISE EXCEPTION 'nullable title'; END IF;
 IF (SELECT images::text FROM works LIMIT 1)<>'[]' THEN RAISE EXCEPTION 'json default'; END IF;
 IF (SELECT materials[1] FROM works LIMIT 1)<>'fixture-metal' THEN RAISE EXCEPTION 'array'; END IF;
 IF (SELECT status::text FROM inquiries LIMIT 1)<>'new' THEN RAISE EXCEPTION 'mapped inquiry enum'; END IF;
 IF (SELECT "needsShipping" FROM inquiries LIMIT 1) THEN RAISE EXCEPTION 'boolean default'; END IF;
 IF (SELECT "isVerified" FROM members LIMIT 1) THEN RAISE EXCEPTION 'member default'; END IF;
 IF (SELECT "isActive" FROM campaigns LIMIT 1) THEN RAISE EXCEPTION 'campaign default'; END IF;
 IF (SELECT "priceType"::text FROM products LIMIT 1)<>'inquiry' THEN RAISE EXCEPTION 'product enum'; END IF;
 IF (SELECT "currentSeq"::text FROM snapshot_sequences LIMIT 1)<>'9007199254740993' THEN RAISE EXCEPTION 'business sequence bigint'; END IF;
 IF (SELECT status FROM outbox_events LIMIT 1)<>'pending' THEN RAISE EXCEPTION 'outbox default'; END IF;
 IF (SELECT count(*) FROM favorites f JOIN works w ON w.id=f."workId" JOIN members m ON m.id=f."memberId")<>1 THEN RAISE EXCEPTION 'relations'; END IF;
 -- Actual unique/FK/NOT NULL/enum enforcement, not fabricated relations.
 BEGIN INSERT INTO categories(id,"slugZh","slugEn","nameZh","updatedAt") VALUES('duplicate','fixture-zh','other','x',now()); RAISE EXCEPTION 'missing category unique'; EXCEPTION WHEN unique_violation THEN NULL; END;
 BEGIN INSERT INTO members(id,email,"passwordHash","updatedAt") VALUES('duplicate','member@db001.invalid','x',now()); RAISE EXCEPTION 'missing member unique'; EXCEPTION WHEN unique_violation THEN NULL; END;
 BEGIN INSERT INTO works(id,slug,"titleZh","descriptionZh","categoryId",materials,techniques,"updatedAt") VALUES('duplicate','fixture-work','x','x','x',ARRAY[]::text[],ARRAY[]::text[],now()); RAISE EXCEPTION 'missing work unique'; EXCEPTION WHEN unique_violation THEN NULL; END;
 BEGIN INSERT INTO favorites(id,"memberId","workId") VALUES('duplicate','fixture-member','fixture-work'); RAISE EXCEPTION 'missing favorite unique'; EXCEPTION WHEN unique_violation THEN NULL; END;
 BEGIN INSERT INTO favorites(id,"memberId","workId") VALUES('bad-fk','missing','fixture-work'); RAISE EXCEPTION 'missing member FK'; EXCEPTION WHEN foreign_key_violation THEN NULL; END;
 BEGIN INSERT INTO favorites(id,"memberId","workId") VALUES('bad-fk','fixture-member','missing'); RAISE EXCEPTION 'missing work FK'; EXCEPTION WHEN foreign_key_violation THEN NULL; END;
 BEGIN UPDATE works SET "titleZh"=NULL; RAISE EXCEPTION 'missing NOT NULL'; EXCEPTION WHEN not_null_violation THEN NULL; END;
 BEGIN UPDATE works SET status='invalid'; RAISE EXCEPTION 'missing enum'; EXCEPTION WHEN invalid_text_representation THEN NULL; END;
 -- These IDs are scalar strings in the Prisma schema, with NO foreign keys.
 INSERT INTO work_images(id,"workId",url) VALUES('scalar-work-id','does-not-exist','/synthetic');
 INSERT INTO orders(id,"inquiryId","totalAmount","updatedAt") VALUES('scalar-inquiry-id','does-not-exist',0,now());
 UPDATE works SET "viewCount"="viewCount"+1 WHERE id='fixture-work';
 IF (SELECT "viewCount" FROM works WHERE id='fixture-work')<>1 THEN RAISE EXCEPTION 'update/read'; END IF;
 DELETE FROM members WHERE id='fixture-member';
 IF EXISTS(SELECT 1 FROM favorites) THEN RAISE EXCEPTION 'member delete cascade'; END IF;
 INSERT INTO members(id,email,"passwordHash","updatedAt") VALUES('fixture-member','member@db001.invalid','NOT-A-REAL-HASH',now());
 INSERT INTO favorites(id,"memberId","workId") VALUES('fixture-favorite','fixture-member','fixture-work');
 DELETE FROM works WHERE id='fixture-work';
 IF EXISTS(SELECT 1 FROM favorites) THEN RAISE EXCEPTION 'work delete cascade'; END IF;
END $$;
ROLLBACK;
