-- WO-H02-K06-IDENTITY-01 · H02-B：員工身分與授權資料模型（SQL 候選）。
--
-- 性質：候選檔，不是 migration；只在 CI 拋棄式 PostgreSQL 驗收（h02-pg-acceptance.mjs）。不碰 main 的 Prisma schema。
-- 以 yy_identity_owner 執行（管理者先建角色，見下方前置）。
--
-- 信任邊界（R6 裁定）：員工身分是獨立信任邊界。
--   - 獨立 schema「identity」，擁有者 yy_identity_owner（NOLOGIN，只在離線維運時由管理者 SET ROLE 使用）。
--   - H02 服務以 yy_identity_svc 登入（LOGIN NOINHERIT）；本階段只給 schema USAGE，資料表一律不直接授權，
--     之後各步驟（C 憑證、D session、E 權限、F 授予）只以 SECURITY DEFINER 函式開放最小能力。
--   - 一般業務後台 yy_app 對 identity schema 沒有任何權限（連 USAGE 都沒有）。
--   - 員工與顧客完全隔離：不引用 public."Member"，id 空間不同（員工 stf_*，對外身分 user:<staffId>）。
--
-- 前置（管理者執行，不在本檔；密碼由密鑰管理提供，不入版本庫）：
--   CREATE ROLE yy_identity_owner NOLOGIN;
--   CREATE ROLE yy_identity_svc LOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS PASSWORD '<密鑰管理>';
--   ALTER ROLE yy_identity_svc SET TimeZone = 'UTC';
--   ALTER ROLE yy_identity_svc SET default_transaction_isolation = 'read committed';
--   CREATE SCHEMA identity AUTHORIZATION yy_identity_owner;
--   REVOKE ALL ON SCHEMA identity FROM PUBLIC;

SET search_path = identity, pg_catalog;

-- ═══════════════════════════ 1. 員工 ═══════════════════════════════════════════
CREATE TABLE identity.staff (
    id            TEXT PRIMARY KEY CHECK (id ~ '^stf_[A-Za-z0-9]{16,32}$'),
    display_name  TEXT NOT NULL CHECK (length(display_name) BETWEEN 1 AND 100),
    status        TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'suspended', 'offboarded')),
    created_at    TIMESTAMP(3) NOT NULL DEFAULT (now() AT TIME ZONE 'UTC'),
    created_by    TEXT NOT NULL CHECK (created_by ~ '^(user:stf_[A-Za-z0-9]{16,32}|bootstrap:offline)$'),
    status_at     TIMESTAMP(3) NOT NULL DEFAULT (now() AT TIME ZONE 'UTC'),
    -- WebAuthn user handle：32 位元組隨機值，不含 email、姓名或員工 id；不可變（H02-C）
    webauthn_handle BYTEA NOT NULL UNIQUE
                    DEFAULT (uuid_send(gen_random_uuid()) || uuid_send(gen_random_uuid()))
                    CHECK (octet_length(webauthn_handle) = 32)
);
-- 聯絡用 email 不作為身分或授權依據（K06：不得以 email 授權）；另表存放、可遮罩
CREATE TABLE identity.staff_contact (
    staff_id  TEXT PRIMARY KEY REFERENCES identity.staff(id) ON DELETE RESTRICT,
    email     TEXT NOT NULL CHECK (email ~ '^[^@\s]+@[^@\s]+$' AND length(email) <= 254)
);

-- ═══════════════════════════ 2. Passkey 憑證（H02-C 使用）═══════════════════════
CREATE TABLE identity.staff_credential (
    id             TEXT PRIMARY KEY CHECK (id ~ '^crd_[A-Za-z0-9]{16,32}$'),
    staff_id       TEXT NOT NULL REFERENCES identity.staff(id) ON DELETE RESTRICT,
    kind           TEXT NOT NULL DEFAULT 'passkey' CHECK (kind = 'passkey'),
    credential_id  TEXT NOT NULL UNIQUE CHECK (credential_id ~ '^[A-Za-z0-9_-]+$' AND length(credential_id) BETWEEN 16 AND 1366),  -- base64url
    public_key     BYTEA NOT NULL CHECK (octet_length(public_key) BETWEEN 32 AND 2048),        -- COSE
    algorithm      INTEGER NOT NULL CHECK (algorithm IN (-7, -8, -257)),                       -- ES256、EdDSA、RS256
    sign_count     BIGINT NOT NULL DEFAULT 0 CHECK (sign_count >= 0),
    transports     TEXT[] NOT NULL DEFAULT '{}',
    label          TEXT CHECK (label IS NULL OR length(label) <= 60),
    created_at     TIMESTAMP(3) NOT NULL DEFAULT (now() AT TIME ZONE 'UTC'),
    last_used_at   TIMESTAMP(3),
    revoked_at     TIMESTAMP(3),
    revoked_by     TEXT CHECK (revoked_by IS NULL OR revoked_by ~ '^(user:stf_[A-Za-z0-9]{16,32}|bootstrap:offline)$'),
    CHECK ((revoked_at IS NULL) = (revoked_by IS NULL))
);
CREATE INDEX staff_credential_staff_idx ON identity.staff_credential(staff_id) WHERE revoked_at IS NULL;

-- 一次性挑戰：只存雜湊；用途與對象綁定；短時效；消耗後不可再用
CREATE TABLE identity.webauthn_challenge (
    challenge_hash TEXT PRIMARY KEY CHECK (challenge_hash ~ '^[0-9a-f]{64}$'),
    purpose        TEXT NOT NULL CHECK (purpose IN ('register', 'login', 'step_up')),
    staff_id       TEXT REFERENCES identity.staff(id) ON DELETE RESTRICT,
    created_at     TIMESTAMP(3) NOT NULL DEFAULT (now() AT TIME ZONE 'UTC'),
    expires_at     TIMESTAMP(3) NOT NULL,
    consumed_at    TIMESTAMP(3),
    -- 用途綁定（B-F01）：register＝註冊授權（邀請）雜湊；step_up＝操作意圖摘要；login 不綁
    binding        TEXT CHECK (binding IS NULL OR binding ~ '^[0-9a-f]{64}$'),
    CHECK (expires_at > created_at AND expires_at <= created_at + interval '5 minutes'),
    CHECK (purpose = 'login' OR staff_id IS NOT NULL),
    CHECK ((purpose = 'login') = (binding IS NULL))
);

-- ═══════════════════════════ 3. 工作階段（H02-D 使用）══════════════════════════
-- 只存識別碼的 SHA-256；閒置 30 分鐘、絕對 12 小時；step-up 有效 10 分鐘（由函式判定）
CREATE TABLE identity.staff_session (
    id_hash              TEXT PRIMARY KEY CHECK (id_hash ~ '^[0-9a-f]{64}$'),
    staff_id             TEXT NOT NULL REFERENCES identity.staff(id) ON DELETE RESTRICT,
    credential_id        TEXT NOT NULL REFERENCES identity.staff_credential(id) ON DELETE RESTRICT,
    created_at           TIMESTAMP(3) NOT NULL DEFAULT (now() AT TIME ZONE 'UTC'),
    last_seen_at         TIMESTAMP(3) NOT NULL DEFAULT (now() AT TIME ZONE 'UTC'),
    absolute_expires_at  TIMESTAMP(3) NOT NULL,
    step_up_at           TIMESTAMP(3),
    csrf_hash            TEXT NOT NULL CHECK (csrf_hash ~ '^[0-9a-f]{64}$'),
    revoked_at           TIMESTAMP(3),
    revoke_reason        TEXT CHECK (revoke_reason IS NULL OR revoke_reason IN
                           ('logout', 'admin_revoke', 'staff_suspended', 'credential_revoked', 'expired')),
    CHECK (absolute_expires_at > created_at AND absolute_expires_at <= created_at + interval '12 hours'),
    CHECK (last_seen_at >= created_at),
    CHECK ((revoked_at IS NULL) = (revoke_reason IS NULL))
);
CREATE INDEX staff_session_staff_idx ON identity.staff_session(staff_id) WHERE revoked_at IS NULL;

-- ═══════════════════════════ 4. 角色與權限（H02-E 使用）═════════════════════════
CREATE TABLE identity.permission (
    key        TEXT PRIMARY KEY CHECK (key ~ '^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*){1,4}$'),
    sensitive  BOOLEAN NOT NULL,          -- 授予含此權限的角色須第二人核准；使用時須 step-up
    description TEXT NOT NULL
);
CREATE TABLE identity.role (
    key         TEXT PRIMARY KEY CHECK (key ~ '^[a-z][a-z0-9_]{1,40}$'),
    description TEXT NOT NULL
);
CREATE TABLE identity.role_permission (
    role_key        TEXT NOT NULL REFERENCES identity.role(key) ON DELETE RESTRICT,
    permission_key  TEXT NOT NULL REFERENCES identity.permission(key) ON DELETE RESTRICT,
    PRIMARY KEY (role_key, permission_key)
);
-- 角色是否敏感＝是否含任一敏感權限（不另存旗標，避免不一致）
CREATE VIEW identity.role_sensitivity AS
  SELECT r.key AS role_key,
         coalesce(bool_or(p.sensitive), false) AS sensitive
    FROM identity.role r
    LEFT JOIN identity.role_permission rp ON rp.role_key = r.key
    LEFT JOIN identity.permission p ON p.key = rp.permission_key
   GROUP BY r.key;

-- 角色授予：不可自授；敏感角色須第二人核准（核准者≠申請者≠被授予者）；授予後只可撤銷一次
CREATE TABLE identity.staff_role (
    id           TEXT PRIMARY KEY CHECK (id ~ '^grt_[A-Za-z0-9]{16,32}$'),
    staff_id     TEXT NOT NULL REFERENCES identity.staff(id) ON DELETE RESTRICT,
    role_key     TEXT NOT NULL REFERENCES identity.role(key) ON DELETE RESTRICT,
    granted_by   TEXT NOT NULL CHECK (granted_by ~ '^(user:stf_[A-Za-z0-9]{16,32}|bootstrap:offline)$'),
    approved_by  TEXT CHECK (approved_by IS NULL OR approved_by ~ '^user:stf_[A-Za-z0-9]{16,32}$'),
    granted_at   TIMESTAMP(3) NOT NULL DEFAULT (now() AT TIME ZONE 'UTC'),
    revoked_at   TIMESTAMP(3),
    revoked_by   TEXT CHECK (revoked_by IS NULL OR revoked_by ~ '^(user:stf_[A-Za-z0-9]{16,32}|bootstrap:offline)$'),
    CHECK (granted_by <> 'user:' || staff_id),
    CHECK (approved_by IS NULL OR (approved_by <> granted_by AND approved_by <> 'user:' || staff_id)),
    CHECK ((revoked_at IS NULL) = (revoked_by IS NULL))
);
CREATE UNIQUE INDEX staff_role_active_uniq ON identity.staff_role(staff_id, role_key) WHERE revoked_at IS NULL;

-- ═══════════════════════════ 5. 稽核（只追加）═══════════════════════════════════
CREATE TABLE identity.audit (
    id          BIGSERIAL PRIMARY KEY,
    at          TIMESTAMP(3) NOT NULL DEFAULT (clock_timestamp() AT TIME ZONE 'UTC'),
    actor       TEXT NOT NULL CHECK (actor ~ '^(user:stf_[A-Za-z0-9]{16,32}|bootstrap:offline|system:[a-z_]{1,40})$'),
    action      TEXT NOT NULL CHECK (action ~ '^[a-z][a-z0-9_.]{1,60}$'),
    target      TEXT CHECK (target IS NULL OR length(target) <= 120),
    outcome     TEXT NOT NULL CHECK (outcome IN ('allow', 'deny', 'error')),
    detail      JSONB NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(detail) = 'object' AND octet_length(detail::text) <= 2000)
);

-- ═══════════════════════════ 6. 守門觸發器 ═══════════════════════════════════════
CREATE FUNCTION identity.append_only() RETURNS trigger
  LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  RAISE EXCEPTION '% is append-only', TG_TABLE_NAME USING ERRCODE = 'insufficient_privilege';
END;
$$;
CREATE TRIGGER audit_no_update_delete BEFORE UPDATE OR DELETE ON identity.audit
  FOR EACH ROW EXECUTE FUNCTION identity.append_only();
CREATE TRIGGER audit_no_truncate BEFORE TRUNCATE ON identity.audit
  FOR EACH STATEMENT EXECUTE FUNCTION identity.append_only();

-- 員工：id 與建立紀錄不可變；狀態只能 active↔suspended、任一→offboarded（不可復職）
CREATE FUNCTION identity.staff_guard() RETURNS trigger
  LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'staff rows are never deleted' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NEW.id <> OLD.id OR NEW.created_at <> OLD.created_at OR NEW.created_by <> OLD.created_by
     OR NEW.webauthn_handle <> OLD.webauthn_handle THEN
    RAISE EXCEPTION 'staff identity fields are immutable' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF OLD.status = 'offboarded' AND NEW.status <> 'offboarded' THEN
    RAISE EXCEPTION 'offboarded staff cannot be reactivated' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.status <> OLD.status THEN NEW.status_at := now() AT TIME ZONE 'UTC'; END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER staff_guard BEFORE UPDATE OR DELETE ON identity.staff
  FOR EACH ROW EXECUTE FUNCTION identity.staff_guard();

-- 憑證：只能撤銷（一次）與更新使用計數（只增）；公鑰等不可變；不可刪除
CREATE FUNCTION identity.credential_guard() RETURNS trigger
  LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'credentials are revoked, never deleted' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NEW.id <> OLD.id OR NEW.staff_id <> OLD.staff_id OR NEW.credential_id <> OLD.credential_id
     OR NEW.public_key <> OLD.public_key OR NEW.algorithm <> OLD.algorithm OR NEW.created_at <> OLD.created_at THEN
    RAISE EXCEPTION 'credential key material is immutable' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF OLD.revoked_at IS NOT NULL AND (NEW.revoked_at IS DISTINCT FROM OLD.revoked_at OR NEW.revoked_by IS DISTINCT FROM OLD.revoked_by
       OR NEW.sign_count <> OLD.sign_count OR NEW.last_used_at IS DISTINCT FROM OLD.last_used_at) THEN
    RAISE EXCEPTION 'revoked credential is frozen' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NEW.sign_count < OLD.sign_count THEN
    RAISE EXCEPTION 'sign_count must not decrease' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER credential_guard BEFORE UPDATE OR DELETE ON identity.staff_credential
  FOR EACH ROW EXECUTE FUNCTION identity.credential_guard();

-- session：只能延長 last_seen（不得超過絕對期限）、記 step-up、撤銷一次；不可刪除
CREATE FUNCTION identity.session_guard() RETURNS trigger
  LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'sessions are revoked, never deleted' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NEW.id_hash <> OLD.id_hash OR NEW.staff_id <> OLD.staff_id OR NEW.credential_id <> OLD.credential_id
     OR NEW.created_at <> OLD.created_at OR NEW.absolute_expires_at <> OLD.absolute_expires_at OR NEW.csrf_hash <> OLD.csrf_hash THEN
    RAISE EXCEPTION 'session binding fields are immutable' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF OLD.revoked_at IS NOT NULL THEN
    RAISE EXCEPTION 'revoked session is frozen' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NEW.last_seen_at < OLD.last_seen_at OR NEW.last_seen_at > NEW.absolute_expires_at
     OR (NEW.step_up_at IS NOT NULL AND NEW.step_up_at < coalesce(OLD.step_up_at, NEW.created_at)) THEN
    RAISE EXCEPTION 'session timestamps must move forward within the absolute lifetime' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER session_guard BEFORE UPDATE OR DELETE ON identity.staff_session
  FOR EACH ROW EXECUTE FUNCTION identity.session_guard();

-- ═══════════════════════════ 6a. Offline-context check (B-F05, first part; H02-C) ═══════════════════════════
-- Inside a SECURITY DEFINER function owned by the owner, current_user becomes yy_identity_owner,
-- so current_user alone cannot prove an offline operation.
-- Additionally require that the actual login role (session_user) is a member of yy_identity_owner.
-- yy_identity_svc is not (the h02-b self-check enforces this), so calling an owner function through the
-- service can never satisfy this check.
CREATE FUNCTION identity.offline_context() RETURNS boolean
  LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT current_user::text = 'yy_identity_owner'
     AND session_user::text <> 'yy_identity_svc'
     AND pg_has_role(session_user, 'yy_identity_owner', 'MEMBER')
$$;

-- 授予：新增時檢查授予者與核准者資格；之後只可撤銷一次；不可刪除
--   - granted_by＝bootstrap:offline：只能由離線擁有者角色執行，只能授予 identity_admin／identity_approver，
--     且該角色的關鍵權限（role.grant／role.approve）目前沒有任何 active 持有者（單人情境起始；之後線上無自我提權路徑）。
--   - 一般授予：授予者須為 active 員工、持有 identity.role.grant；
--     敏感角色另須 approved_by（active、持有 identity.role.approve、與授予者及被授予者都不同）。
CREATE FUNCTION identity.staff_role_guard() RETURNS trigger
  LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  sensitive boolean;
  has_granter boolean;
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'role grants are revoked, never deleted' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF TG_OP = 'UPDATE' THEN
    IF NEW.id <> OLD.id OR NEW.staff_id <> OLD.staff_id OR NEW.role_key <> OLD.role_key OR NEW.granted_by <> OLD.granted_by
       OR NEW.approved_by IS DISTINCT FROM OLD.approved_by OR NEW.granted_at <> OLD.granted_at OR OLD.revoked_at IS NOT NULL THEN
      RAISE EXCEPTION 'role grant is immutable except a single revocation' USING ERRCODE = 'insufficient_privilege';
    END IF;
    RETURN NEW;
  END IF;
  -- 先判身分關係（不可自授、核准者須為第三人），再判資格，錯誤訊息才明確
  IF NEW.granted_by = 'user:' || NEW.staff_id
     OR (NEW.approved_by IS NOT NULL AND (NEW.approved_by = NEW.granted_by OR NEW.approved_by = 'user:' || NEW.staff_id)) THEN
    RAISE EXCEPTION 'self-grant or self-approval is not allowed' USING ERRCODE = 'check_violation';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM identity.staff WHERE id = NEW.staff_id AND status = 'active') THEN
    RAISE EXCEPTION 'grantee must be active staff' USING ERRCODE = 'check_violation';
  END IF;
  SELECT rs.sensitive INTO sensitive FROM identity.role_sensitivity rs WHERE rs.role_key = NEW.role_key;
  IF NEW.granted_by = 'bootstrap:offline' THEN
    IF NEW.role_key NOT IN ('identity_admin', 'identity_approver') THEN
      RAISE EXCEPTION 'offline bootstrap may only seed identity_admin or identity_approver' USING ERRCODE = 'insufficient_privilege';
    END IF;
    -- serialize: two concurrent transactions cannot both conclude that no holder exists yet
    PERFORM pg_advisory_xact_lock(hashtext('identity.bootstrap'));
    SELECT EXISTS (
      SELECT 1 FROM identity.staff_role sr
        JOIN identity.role_permission rp ON rp.role_key = sr.role_key
         AND rp.permission_key = CASE NEW.role_key WHEN 'identity_admin' THEN 'identity.role.grant' ELSE 'identity.role.approve' END
        JOIN identity.staff s ON s.id = sr.staff_id AND s.status = 'active'
       WHERE sr.revoked_at IS NULL) INTO has_granter;
    IF NOT identity.offline_context() OR has_granter THEN
      RAISE EXCEPTION 'offline bootstrap only by the owner role and only before any active granter exists'
        USING ERRCODE = 'insufficient_privilege';
    END IF;
    IF NEW.approved_by IS NOT NULL THEN
      RAISE EXCEPTION 'bootstrap grant has no approver' USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;
  IF NOT identity.staff_has_permission(substr(NEW.granted_by, 6), 'identity.role.grant') THEN
    RAISE EXCEPTION 'granter lacks identity.role.grant' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF sensitive THEN
    IF NEW.approved_by IS NULL THEN
      RAISE EXCEPTION 'sensitive role requires a second-person approval' USING ERRCODE = 'insufficient_privilege';
    END IF;
    IF NOT identity.staff_has_permission(substr(NEW.approved_by, 6), 'identity.role.approve') THEN
      RAISE EXCEPTION 'approver lacks identity.role.approve' USING ERRCODE = 'insufficient_privilege';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

-- 權限判定（共用）：active 員工、有效授予、角色含該權限
CREATE FUNCTION identity.staff_has_permission(p_staff text, p_permission text) RETURNS boolean
  LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT EXISTS (
    SELECT 1 FROM identity.staff s
      JOIN identity.staff_role sr ON sr.staff_id = s.id AND sr.revoked_at IS NULL
      JOIN identity.role_permission rp ON rp.role_key = sr.role_key
     WHERE s.id = p_staff AND s.status = 'active' AND rp.permission_key = p_permission)
$$;

CREATE TRIGGER staff_role_guard BEFORE INSERT OR UPDATE OR DELETE ON identity.staff_role
  FOR EACH ROW EXECUTE FUNCTION identity.staff_role_guard();

-- 角色定義、權限定義、對應：上線後由 migration 管理；執行期不可改（防止把敏感權限偷塞進一般角色）
CREATE FUNCTION identity.catalog_guard() RETURNS trigger
  LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF current_setting('identity.catalog_migration', true) IS DISTINCT FROM 'on' OR NOT identity.offline_context() THEN
    RAISE EXCEPTION 'role/permission catalog changes only in an owner migration' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN coalesce(NEW, OLD);
END;
$$;
CREATE TRIGGER permission_catalog_guard BEFORE INSERT OR UPDATE OR DELETE ON identity.permission
  FOR EACH ROW EXECUTE FUNCTION identity.catalog_guard();
CREATE TRIGGER role_catalog_guard BEFORE INSERT OR UPDATE OR DELETE ON identity.role
  FOR EACH ROW EXECUTE FUNCTION identity.catalog_guard();
CREATE TRIGGER role_permission_catalog_guard BEFORE INSERT OR UPDATE OR DELETE ON identity.role_permission
  FOR EACH ROW EXECUTE FUNCTION identity.catalog_guard();

-- ═══════════════════════════ 7. 角色與權限目錄（K06 遵循＋增補提案 D4）═══════════════
SELECT set_config('identity.catalog_migration', 'on', false);
INSERT INTO identity.permission (key, sensitive, description) VALUES
  ('content.hero.edit',          false, '登錄素材、存草稿、送審'),
  ('content.hero.asset.read',    false, '讀私有素材預覽'),
  ('content.hero.asset.verify',  true,  '核實素材來源'),
  ('content.hero.publish',       true,  '發布、回退（另需總監核定）'),
  ('content.hero.takedown',      true,  '緊急撤下'),
  ('identity.staff.manage',      true,  '建立、停權、離職員工'),
  ('identity.credential.revoke', true,  '撤銷他人 passkey'),
  ('identity.session.revoke',    true,  '撤銷他人 session'),
  ('identity.role.grant',        true,  '提出角色授予'),
  ('identity.role.approve',      true,  '核准敏感角色授予（第二人）'),
  ('identity.audit.read',        false, '讀身分稽核');
INSERT INTO identity.role (key, description) VALUES
  ('staff_sales',       'K06 業務'),
  ('staff_workshop',    'K06 工坊'),
  ('staff_inventory',   'K06 庫存'),
  ('content_editor',    'D4 增補：內容編輯'),
  ('content_publisher', 'D4 增補：內容核實與發布（不含撤下）'),
  ('content_takedown',  'D4 增補：緊急撤下（與發布分權）'),
  ('identity_admin',    '身分管理（授予）'),
  ('identity_approver', '身分核准（第二人）'),
  ('admin',             'K06 系統管理；不自動擁有發布、撤下、核准');
INSERT INTO identity.role_permission (role_key, permission_key) VALUES
  ('content_editor',    'content.hero.edit'),
  ('content_editor',    'content.hero.asset.read'),
  ('content_publisher', 'content.hero.asset.read'),
  ('content_publisher', 'content.hero.asset.verify'),
  ('content_publisher', 'content.hero.publish'),
  ('content_takedown',  'content.hero.takedown'),
  ('identity_admin',    'identity.staff.manage'),
  ('identity_admin',    'identity.role.grant'),
  ('identity_admin',    'identity.credential.revoke'),
  ('identity_admin',    'identity.session.revoke'),
  ('identity_admin',    'identity.audit.read'),
  ('identity_approver', 'identity.role.approve'),
  ('identity_approver', 'identity.audit.read'),
  ('admin',             'identity.audit.read');
SELECT set_config('identity.catalog_migration', 'off', false);

-- ═══════════════════════════ 8. 權限 ════════════════════════════════════════════
REVOKE ALL ON ALL TABLES IN SCHEMA identity FROM PUBLIC;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA identity FROM PUBLIC;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA identity FROM PUBLIC;
GRANT USAGE ON SCHEMA identity TO yy_identity_svc;
-- 本階段不給 yy_identity_svc 任何表權限；H02-C～F 以 SECURITY DEFINER 函式逐項開放。

-- ═══════════════════════════ 9. 安裝時自我檢查 ═══════════════════════════════════
DO $$
DECLARE
  t record;
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'yy_app') AND has_schema_privilege('yy_app', 'identity', 'USAGE') THEN
    RAISE EXCEPTION 'h02 self-check: yy_app must not use schema identity';
  END IF;
  FOR t IN SELECT c.oid::regclass AS rel FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
            WHERE n.nspname = 'identity' AND c.relkind IN ('r', 'v') LOOP
    IF has_table_privilege('yy_identity_svc', t.rel, 'SELECT') OR has_table_privilege('yy_identity_svc', t.rel, 'INSERT')
       OR has_table_privilege('yy_identity_svc', t.rel, 'UPDATE') OR has_table_privilege('yy_identity_svc', t.rel, 'DELETE') THEN
      RAISE EXCEPTION 'h02 self-check: yy_identity_svc must not access % directly', t.rel;
    END IF;
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'yy_identity_svc'
              AND (rolsuper OR rolbypassrls OR rolcreaterole OR rolcreatedb OR rolinherit)) THEN
    RAISE EXCEPTION 'h02 self-check: yy_identity_svc has forbidden attributes';
  END IF;
  IF pg_has_role('yy_identity_svc', 'yy_identity_owner', 'MEMBER') THEN
    RAISE EXCEPTION 'h02 self-check: yy_identity_svc must not be a member of yy_identity_owner';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_constraint c JOIN pg_namespace n ON n.oid = c.connamespace
              WHERE n.nspname = 'identity' AND c.contype = 'f'
                AND c.confrelid IN (SELECT oid FROM pg_class WHERE relnamespace = 'public'::regnamespace)) THEN
    RAISE EXCEPTION 'h02 self-check: identity must not reference public (customer) tables';
  END IF;
END;
$$;
