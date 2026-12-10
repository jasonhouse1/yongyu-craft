"use client";

/**
 * WO-HERO-SLOT-01 · C 段：首屏主視覺對位工具（後台）。
 * 上傳 WebP → 在素材上標出戒指外框、戒圈圓心、主石 → 即時看它落進首屏版位 → 存草稿／送審。
 * 發布、回退、撤下不在此頁（需個人身分＋總監核定）。伺服器是唯一裁決者。
 *
 * R5-A 補修：
 * - C-F01 送審內容＝畫面內容：只有畫面與「已存草稿」快照一致才允許送審。
 * - C-F02 409 衝突不自動覆蓋：顯示伺服器現況，由人選擇「載入伺服器內容」或「確認以畫面覆蓋」。
 * - C-F03 網路失敗不會卡住：所有請求 try/finally；連線失敗回 status 0。
 * - C-F04 預覽圖與素材一致：換圖先清舊圖、取消舊請求、釋放 Blob URL；只顯示屬於目前素材的圖。
 * - C-F05 邊界：幾何防呆（無除零、座標須在素材內）；無主石同步關閉反光；空白欄位不當 0。
 * - C-F06 鍵盤：標點區可聚焦，方向鍵移動游標、Enter 放點；精修欄位在尚無標點時也可直接輸入建立。
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  FRAME_HEIGHT,
  HERO_CONTRACT_VERSION,
  MIN_VISIBLE_PX,
  RING_CENTER_Y,
  SAFE_AREA_TOLERANCE,
  deriveMetadata,
  geometryIssue,
  imagePlacement,
  localHints,
  toFrame,
  type BBox,
  type HeroMetadata,
  type Point,
} from "@/lib/hero-slot";
import "./hero-admin.css";

const API_URL = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:3000";
const BASE = `${API_URL}/api/admin/site-media`;
const FRAME_PX = 360;
const SAFE_PAD = SAFE_AREA_TOLERANCE * FRAME_PX;

type Tool = "bbox" | "center" | "stone";
interface Asset { id: string; width: number; height: number; hasAlpha: boolean; provenance: string }
interface Issue { code: string; path?: string; message?: string }
interface Notice { kind: "ok" | "error"; text: string; issues?: Issue[] }
/** lockVersion 為 null：伺服器現況讀取失敗，狀態未知（不得另存，只能重新讀取）。 */
interface Conflict { lockVersion: number | null; draftRevision: number | null }
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- API 回應由伺服器定義，逐欄位防呆取用
type ApiResult = { ok: boolean; status: number; body: any };

function adminKey(): string {
  if (typeof document === "undefined") return "";
  const m = document.cookie.match(/(?:^|;\s*)admin_key=([^;]*)/);
  return m ? decodeURIComponent(m[1]) : "";
}

/** 不丟例外：連線失敗回 status 0，讓呼叫端一律走同一條錯誤顯示路徑（C-F03）。 */
async function api(path: string, init: RequestInit = {}): Promise<ApiResult> {
  try {
    const res = await fetch(`${BASE}${path}`, {
      ...init,
      headers: { "x-admin-key": adminKey(), ...(init.headers ?? {}) },
      cache: "no-store",
    });
    const body = res.headers.get("content-type")?.includes("json") ? await res.json().catch(() => null) : null;
    return { ok: res.ok, status: res.status, body };
  } catch {
    return { ok: false, status: 0, body: { message: "無法連線到伺服器，請確認網路後再試" } };
  }
}

function errText(r: ApiResult, prefix: string): string {
  if (r.status === 0) return `${prefix}：${r.body?.message}`;
  return `${prefix}（${r.status}）：${r.body?.message ?? r.body?.code ?? "未知錯誤"}`;
}

/** 畫面內容快照：送審只允許畫面＝已存草稿（C-F01）。 */
const contentKey = (assetId: string, alt: string, m: HeroMetadata) => JSON.stringify({ assetId, alt, m });

const TOOL_LABEL: Record<Tool, string> = { bbox: "戒指外框", center: "戒圈圓心", stone: "主石" };
const round = (n: number) => Math.round(n * 10) / 10;
const boxOf = (a: Point, b: Point): BBox => ({ left: Math.min(a.x, b.x), top: Math.min(a.y, b.y), right: Math.max(a.x, b.x), bottom: Math.max(a.y, b.y) });

export default function HeroSlotAdminPage() {
  const [asset, setAsset] = useState<Asset | null>(null);
  const [img, setImg] = useState<{ url: string; assetId: string } | null>(null);
  const [imgError, setImgError] = useState<string | null>(null);
  const [tool, setTool] = useState<Tool>("bbox");
  const [bbox, setBbox] = useState<BBox | null>(null);
  const [center, setCenter] = useState<Point | null>(null);
  const [stone, setStone] = useState<Point | null>(null);
  const [effects, setEffects] = useState({ sweep: false, glint: false });
  const [alt, setAlt] = useState("");
  const [lockVersion, setLockVersion] = useState(0);
  const [draftId, setDraftId] = useState<string | null>(null);
  const [savedKey, setSavedKey] = useState<string | null>(null);
  const [conflict, setConflict] = useState<Conflict | null>(null);
  const [provRef, setProvRef] = useState("");
  const [notice, setNotice] = useState<Notice | null>(null);
  const [busy, setBusy] = useState(false);
  const [cursor, setCursor] = useState<Point | null>(null);
  /** 初次讀取版位完成前不得編輯（R6：避免使用者操作被稍後抵達的伺服器內容蓋掉）。 */
  const [ready, setReady] = useState<"loading" | "ready" | "failed">("loading");
  const drag = useRef<Point | null>(null);
  const corner = useRef<Point | null>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const imgUrlRef = useRef<string | null>(null);
  const imgAbort = useRef<AbortController | null>(null);

  const showImage = useCallback((next: { url: string; assetId: string } | null) => {
    if (imgUrlRef.current) URL.revokeObjectURL(imgUrlRef.current);
    imgUrlRef.current = next?.url ?? null;
    setImg(next);
  }, []);

  /** 讀受保護預覽：先清舊圖並取消舊請求，失敗不留上一張（C-F04）。 */
  const loadImage = useCallback(
    async (id: string) => {
      imgAbort.current?.abort();
      const ac = new AbortController();
      imgAbort.current = ac;
      showImage(null);
      setImgError(null);
      try {
        const res = await fetch(`${BASE}/assets/${encodeURIComponent(id)}/content`, {
          headers: { "x-admin-key": adminKey() },
          cache: "no-store",
          signal: ac.signal,
        });
        if (!res.ok) throw new Error(`素材預覽讀取失敗（${res.status}）`);
        const blob = await res.blob();
        if (ac.signal.aborted) return;
        showImage({ url: URL.createObjectURL(blob), assetId: id });
      } catch (e) {
        if (ac.signal.aborted) return;
        setImgError(e instanceof Error && e.message.startsWith("素材預覽") ? e.message : "素材預覽讀取失敗：無法連線到伺服器");
      }
    },
    [showImage],
  );

  useEffect(
    () => () => {
      imgAbort.current?.abort();
      if (imgUrlRef.current) URL.revokeObjectURL(imgUrlRef.current);
    },
    [],
  );

  /** 讀伺服器版位現況；有草稿就把畫面還原成草稿內容並記快照。 */
  const loadFromServer = useCallback(async (): Promise<boolean> => {
    // 先讀齊（版位＋草稿內容）再一次套用；任一步失敗都不改動畫面狀態（含衝突狀態與鎖版本）。
    const r = await api("/slots/hero.ring");
    if (!r.ok) {
      setNotice({ kind: "error", text: errText(r, "版位讀取失敗") });
      return false;
    }
    const lv: number = r.body?.slot?.lockVersion ?? 0;
    const draft = r.body?.draft;
    const id: string | null = draft?.status === "draft" ? draft.id : null;
    if (!id) {
      setLockVersion(lv);
      setDraftId(null);
      setSavedKey(null);
      setConflict(null);
      return true;
    }
    const p = await api(`/slots/hero.ring/preview?versionId=${encodeURIComponent(id)}`);
    if (!p.ok) {
      setNotice({ kind: "error", text: errText(p, "草稿內容讀取失敗") });
      return false;
    }
    setLockVersion(lv);
    setDraftId(id);
    setConflict(null);
    const a: Asset = p.body.asset;
    const m: HeroMetadata = p.body.version.metadata;
    const altText: string = p.body.version.alt ?? "";
    const px = {
      bbox: { left: m.bbox.left * a.width, top: m.bbox.top * a.height, right: m.bbox.right * a.width, bottom: m.bbox.bottom * a.height },
      center: { x: m.cx * a.width, y: m.cy * a.height },
      stone: m.stone ? { x: m.stone.x * a.width, y: m.stone.y * a.height } : null,
    };
    setAsset(a);
    setAlt(altText);
    setBbox(px.bbox);
    setCenter(px.center);
    setStone(px.stone);
    setEffects(m.effects);
    corner.current = null;
    setCursor(null);
    setSavedKey(geometryIssue(a, px) ? null : contentKey(a.id, altText, deriveMetadata(a, px, m.effects)));
    void loadImage(a.id);
    return true;
  }, [loadImage]);

  useEffect(() => {
    let live = true;
    void loadFromServer().then((ok) => live && setReady(ok ? "ready" : "failed"));
    return () => {
      live = false;
    };
  }, [loadFromServer]);

  // C-F05：效果開關與前提同步（無主石不得留著反光、無透明不得留著光掃）
  useEffect(() => {
    if (!stone && effects.glint) setEffects((e) => ({ ...e, glint: false }));
  }, [stone, effects.glint]);
  useEffect(() => {
    if (asset && !asset.hasAlpha && effects.sweep) setEffects((e) => ({ ...e, sweep: false }));
  }, [asset, effects.sweep]);

  const geomIssue = useMemo(() => (asset && bbox && center ? geometryIssue(asset, { bbox, center, stone }) : null), [asset, bbox, center, stone]);
  const metadata = useMemo(
    () => (asset && bbox && center && !geomIssue ? deriveMetadata(asset, { bbox, center, stone }, effects) : null),
    [asset, bbox, center, stone, effects, geomIssue],
  );
  const hints = useMemo(() => (metadata && asset ? localHints(metadata, asset, asset.hasAlpha) : []), [metadata, asset]);
  const currentKey = asset && metadata ? contentKey(asset.id, alt, metadata) : null;
  const dirty = !draftId || currentKey === null || currentKey !== savedKey;

  async function onUpload(file: File) {
    if (busy || ready !== "ready") return;
    setBusy(true);
    setNotice(null);
    try {
      const r = await api("/uploads", { method: "POST", headers: { "Content-Type": "image/webp" }, body: file });
      if (!r.ok) {
        const text =
          r.status === 409
            ? "這張圖之前已上傳過（內容相同），未重複建立。請換一張，或回到既有草稿。"
            : r.status === 422
              ? `無法使用這個檔案：${r.body?.message ?? "請上傳靜態 WebP"}`
              : errText(r, "上傳失敗");
        setNotice({ kind: "error", text });
        return;
      }
      const a: Asset = r.body.asset;
      setAsset(a);
      setBbox(null);
      setCenter(null);
      setStone(null);
      setEffects({ sweep: false, glint: false });
      setTool("bbox");
      corner.current = null;
      setCursor(null);
      setNotice({ kind: "ok", text: `已上傳 ${a.width}×${a.height}${a.hasAlpha ? "（含透明背景）" : ""}。請依序標出外框、圓心、主石。` });
      void loadImage(a.id);
    } finally {
      setBusy(false);
    }
  }

  const clampPt = (x: number, y: number): Point =>
    asset ? { x: Math.min(Math.max(x, 0), asset.width), y: Math.min(Math.max(y, 0), asset.height) } : { x, y };

  function assetPoint(e: React.PointerEvent): Point | null {
    const svg = svgRef.current;
    if (!svg || !asset) return null;
    const r = svg.getBoundingClientRect();
    return clampPt(((e.clientX - r.left) / r.width) * asset.width, ((e.clientY - r.top) / r.height) * asset.height);
  }

  function onPointerDown(e: React.PointerEvent<SVGSVGElement>) {
    if (ready !== "ready") return;
    const p = assetPoint(e);
    if (!p) return;
    corner.current = null;
    if (tool === "center") return setCenter(p);
    if (tool === "stone") return setStone(p);
    drag.current = p;
    e.currentTarget.setPointerCapture(e.pointerId);
    setBbox(boxOf(p, p));
  }
  function onPointerMove(e: React.PointerEvent<SVGSVGElement>) {
    if (!drag.current) return;
    const p = assetPoint(e);
    if (p) setBbox(boxOf(drag.current, p));
  }
  function onPointerUp(e: React.PointerEvent<SVGSVGElement>) {
    const s = drag.current;
    drag.current = null;
    const p = assetPoint(e);
    if (s && p && tool === "bbox" && Math.abs(p.x - s.x) >= 1 && Math.abs(p.y - s.y) >= 1) setTool("center");
  }

  /** 鍵盤放點（C-F06）：外框需兩次 Enter（第一角、對角）。 */
  function placeAt(p: Point) {
    if (tool === "center") return setCenter(p);
    if (tool === "stone") return setStone(p);
    if (!corner.current) {
      corner.current = p;
      setBbox(boxOf(p, p));
      return;
    }
    const b = boxOf(corner.current, p);
    corner.current = null;
    setBbox(b);
    if (b.right - b.left >= 1 && b.bottom - b.top >= 1) setTool("center");
  }
  function onKeyDown(e: React.KeyboardEvent<SVGSVGElement>) {
    if (!asset || ready !== "ready") return;
    const c = cursor ?? { x: asset.width / 2, y: asset.height / 2 };
    const step = e.shiftKey ? 10 : 1;
    const moves: Record<string, [number, number]> = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
    const mv = moves[e.key];
    if (mv) {
      e.preventDefault();
      const p = clampPt(c.x + mv[0], c.y + mv[1]);
      setCursor(p);
      if (tool === "bbox" && corner.current) setBbox(boxOf(corner.current, p));
      return;
    }
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      setCursor(c);
      placeAt(c);
    } else if (e.key === "Escape") {
      corner.current = null;
    }
  }

  async function saveDraft(lv: number | null = lockVersion) {
    if (!asset || !metadata || busy || lv === null || ready !== "ready") return;
    const key = contentKey(asset.id, alt, metadata);
    setBusy(true);
    try {
      const r = await api("/slots/hero.ring/draft", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ lockVersion: lv, draft: { contractVersion: HERO_CONTRACT_VERSION, assetId: asset.id, alt, metadata } }),
      });
      if (r.ok) {
        setLockVersion(r.body.lockVersion);
        setDraftId(r.body.version.id);
        setSavedKey(key);
        setConflict(null);
        setNotice({ kind: "ok", text: `草稿已存（第 ${r.body.version.revision} 版）。` });
        return;
      }
      if (r.status === 409) return void (await openConflict());
      setNotice({ kind: "error", text: errText(r, "草稿未通過"), issues: Array.isArray(r.body?.details) ? r.body.details : undefined });
    } finally {
      setBusy(false);
    }
  }

  /** 409：只讀現況給人看，不自動換版本號重存（C-F02）。 */
  async function openConflict() {
    const s = await api("/slots/hero.ring");
    if (!s.ok) {
      // 讀取失敗仍要停在衝突狀態：存草稿、送審都擋住，只能重新讀取（R6）
      setConflict({ lockVersion: null, draftRevision: null });
      setNotice({ kind: "error", text: errText(s, "版位已被他人更新，但重新讀取失敗") });
      return;
    }
    const d = s.body?.draft;
    setNotice(null);
    setConflict({ lockVersion: s.body?.slot?.lockVersion ?? 0, draftRevision: d?.status === "draft" ? (d.revision ?? null) : null });
  }

  async function reloadFromServer() {
    if (busy) return;
    setBusy(true);
    try {
      if (await loadFromServer()) {
        setReady("ready");
        setNotice({ kind: "ok", text: "已載入伺服器目前內容。" });
      }
    } finally {
      setBusy(false);
    }
  }

  async function verifyProvenance() {
    if (!asset || !provRef.trim() || busy) return;
    setBusy(true);
    try {
      const r = await api(`/assets/${encodeURIComponent(asset.id)}/provenance`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: "verified", ref: provRef.trim() }),
      });
      if (r.ok) {
        setAsset({ ...asset, provenance: "verified" });
        setNotice({ kind: "ok", text: "素材來源已核實。" });
      } else {
        setNotice({ kind: "error", text: errText(r, "來源核實失敗") });
      }
    } finally {
      setBusy(false);
    }
  }

  async function submit() {
    if (!draftId || dirty || conflict || busy) return;
    setBusy(true);
    try {
      const r = await api("/slots/hero.ring/submit", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ lockVersion, versionId: draftId }),
      });
      if (r.ok) {
        await loadFromServer();
        setNotice({ kind: "ok", text: "已送審，等待總監核定。" });
        return;
      }
      if (r.status === 409) return void (await openConflict());
      setNotice({ kind: "error", text: errText(r, "送審失敗") });
    } finally {
      setBusy(false);
    }
  }

  const noticeEl = notice ? (
    <div className={`yh-notice yh-notice--${notice.kind}`} role={notice.kind === "error" ? "alert" : "status"}>
      <p>{notice.text}</p>
      {notice.issues?.length ? (
        <ul>
          {notice.issues.map((i, n) => (
            <li key={n}>
              <code>{i.code}</code> {i.path ? <span className="yh-path">{i.path}</span> : null} {i.message}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  ) : null;

  const imgUrl = img && asset && img.assetId === asset.id ? img.url : null;
  const place = metadata ? imagePlacement(metadata) : null;
  const frameBox = metadata
    ? (() => {
        const tl = toFrame(metadata, metadata.bbox.left, metadata.bbox.top);
        const br = toFrame(metadata, metadata.bbox.right, metadata.bbox.bottom);
        return { left: tl.x, top: tl.y, width: br.x - tl.x, height: br.y - tl.y };
      })()
    : null;
  const stoneInFrame = metadata?.stone ? toFrame(metadata, metadata.stone.x, metadata.stone.y) : null;
  const ringPx = metadata && asset ? Math.round(metadata.span * asset.width) : null;
  const canSave = !!(asset && metadata && alt.trim()) && !busy && !conflict && ready === "ready";
  // 預覽圖片未成功載入時不得送審（R6）：審核者看不到的內容不能送出
  const canSubmit = !busy && !conflict && ready === "ready" && !!draftId && !dirty && asset?.provenance === "verified" && !!imgUrl;

  return (
    <div className="yh">
      <header className="yh-head">
        <div>
          <h1>首屏主視覺對位</h1>
          <p>版位 hero.ring · 標出戒指外框、戒圈圓心與主石，確認落在版位內再存草稿。</p>
        </div>
        <label className="yh-upload">
          <input
            type="file"
            accept="image/webp"
            disabled={busy || ready !== "ready"}
            onChange={(e) => {
              const f = e.target.files?.[0];
              e.target.value = "";
              if (f) void onUpload(f);
            }}
          />
          {asset ? "換一張素材" : "上傳 WebP 素材"}
        </label>
      </header>

      {!asset && noticeEl}
      {ready === "loading" && <p className="yh-muted" role="status">正在讀取版位現況…讀取完成前無法上傳或編輯。</p>}
      {ready === "failed" && (
        <div className="yh-actions">
          <button type="button" className="yh-btn" disabled={busy} onClick={reloadFromServer}>
            重新讀取版位
          </button>
        </div>
      )}

      {!asset ? (
        <div className="yh-empty">
          <p>尚未選擇素材。</p>
          <p className="yh-muted">只收靜態 WebP；伺服器會完整解碼、移除中繼資料並轉存。戒指可見寬至少 {MIN_VISIBLE_PX}px。</p>
        </div>
      ) : (
        <div className="yh-grid">
          <section className="yh-stage" aria-label="素材標點">
            <div className="yh-tools" role="radiogroup" aria-label="標點工具">
              {(Object.keys(TOOL_LABEL) as Tool[]).map((t) => (
                <button
                  key={t}
                  type="button"
                  role="radio"
                  aria-checked={tool === t}
                  className={tool === t ? "is-on" : ""}
                  onClick={() => {
                    corner.current = null;
                    setTool(t);
                  }}
                >
                  <span className={`yh-dot yh-dot--${t}`} aria-hidden />
                  {TOOL_LABEL[t]}
                </button>
              ))}
              {stone && (
                <button type="button" className="yh-link" onClick={() => setStone(null)}>
                  無主石
                </button>
              )}
            </div>
            <div className="yh-canvas" style={{ aspectRatio: `${asset.width} / ${asset.height}` }}>
              {/* eslint-disable-next-line @next/next/no-img-element -- 受保護 blob 預覽，不走 next/image */}
              {imgUrl && <img src={imgUrl} alt="" draggable={false} />}
              <svg
                ref={svgRef}
                viewBox={`0 0 ${asset.width} ${asset.height}`}
                className={`yh-overlay yh-overlay--${tool}`}
                tabIndex={0}
                role="application"
                aria-label={`標點區（目前工具：${TOOL_LABEL[tool]}）。方向鍵移動游標，Shift 加方向鍵每次 10px，Enter 放點；外框需按兩次 Enter 標出兩個對角，Esc 取消。`}
                onPointerDown={onPointerDown}
                onPointerMove={onPointerMove}
                onPointerUp={onPointerUp}
                onKeyDown={onKeyDown}
                onFocus={() => setCursor((c) => c ?? { x: asset.width / 2, y: asset.height / 2 })}
              >
                {bbox && <rect className="yh-bbox" x={bbox.left} y={bbox.top} width={bbox.right - bbox.left} height={bbox.bottom - bbox.top} vectorEffect="non-scaling-stroke" />}
                {center && <Cross p={center} size={asset.width / 40} className="yh-mark--center" />}
                {stone && <circle className="yh-mark--stone" cx={stone.x} cy={stone.y} r={asset.width / 90} vectorEffect="non-scaling-stroke" />}
                {cursor && <Cross p={cursor} size={asset.width / 25} className="yh-mark--cursor" />}
              </svg>
              {/* 疊在標點層之上，重試鈕才點得到 */}
              {imgError && (
                <div className="yh-imgerr" role="alert">
                  <p>{imgError}</p>
                  <button type="button" className="yh-btn" onClick={() => void loadImage(asset.id)}>
                    重新讀取預覽
                  </button>
                </div>
              )}
            </div>
            {cursor && (
              <p className="yh-kbd" aria-live="polite">
                鍵盤游標 ({round(cursor.x)}, {round(cursor.y)}){tool === "bbox" && corner.current ? " · 已標第一角，移到對角後按 Enter" : ""}
              </p>
            )}
            <PxFields asset={asset} bbox={bbox} center={center} stone={stone} onBbox={setBbox} onCenter={setCenter} onStone={setStone} />
          </section>

          <aside className="yh-side">
            <section aria-label="版位預覽">
              <h2>版位預覽</h2>
              <div className="yh-frame-wrap" style={{ padding: SAFE_PAD }}>
                <div className="yh-frame" style={{ width: FRAME_PX, height: FRAME_PX * FRAME_HEIGHT }}>
                  {place && imgUrl && (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={imgUrl}
                      alt=""
                      style={{ left: place.left * FRAME_PX, top: place.top * FRAME_PX, width: place.width * FRAME_PX, height: place.height * FRAME_PX }}
                    />
                  )}
                </div>
                {/* 參考線不裁切：放在版位框外層，超出安全區時看得見 */}
                <div className="yh-guides" style={{ left: SAFE_PAD, top: SAFE_PAD, width: FRAME_PX, height: FRAME_PX * FRAME_HEIGHT }} aria-hidden>
                  <div className="yh-safe" style={{ inset: -SAFE_PAD }} />
                  {frameBox && (
                    <div
                      className={`yh-fbox ${hints.some((h) => h.includes("安全區")) ? "is-bad" : ""}`}
                      style={{ left: frameBox.left * FRAME_PX, top: frameBox.top * FRAME_PX, width: frameBox.width * FRAME_PX, height: frameBox.height * FRAME_PX }}
                    />
                  )}
                  <div className="yh-anchor" style={{ left: FRAME_PX / 2, top: RING_CENTER_Y * FRAME_PX }} />
                  {stoneInFrame && <div className="yh-sanchor" style={{ left: stoneInFrame.x * FRAME_PX, top: stoneInFrame.y * FRAME_PX }} />}
                </div>
              </div>
              <p className="yh-muted">十字為版位固定的戒圈圓心；虛線為安全區（容差 {SAFE_AREA_TOLERANCE}W）。</p>
            </section>

            <section aria-label="檢查">
              <h2>檢查</h2>
              <dl className="yh-facts">
                <dt>素材</dt>
                <dd>{asset.width}×{asset.height}{asset.hasAlpha ? " · 透明背景" : ""}</dd>
                <dt>戒指可見寬</dt>
                <dd className={ringPx !== null && ringPx < MIN_VISIBLE_PX ? "is-bad" : ""}>{ringPx === null ? "—" : `${ringPx}px`}</dd>
                <dt>來源</dt>
                <dd className={asset.provenance === "verified" ? "is-ok" : ""}>{({ verified: "已核實", rejected: "已否決", unverified: "未核實" } as Record<string, string>)[asset.provenance] ?? asset.provenance}</dd>
              </dl>
              {geomIssue ? (
                <ul className="yh-hints"><li>{geomIssue}</li></ul>
              ) : metadata ? (
                hints.length ? (
                  <ul className="yh-hints">{hints.map((h) => <li key={h}>{h}</li>)}</ul>
                ) : (
                  <p className="yh-pass">位置符合版位（送出後由伺服器最終判定）。</p>
                )
              ) : (
                <p className="yh-muted">標出外框與圓心後顯示檢查結果。</p>
              )}
            </section>

            <section aria-label="內容">
              <h2>內容</h2>
              <label className="yh-field">
                <span>替代文字（必填）</span>
                <input value={alt} onChange={(e) => setAlt(e.target.value)} maxLength={200} placeholder="例：18K 金單鑽求婚戒" />
              </label>
              <label className="yh-check">
                <input type="checkbox" checked={effects.sweep} disabled={!asset.hasAlpha} onChange={(e) => setEffects({ ...effects, sweep: e.target.checked })} />
                光掃{asset.hasAlpha ? "" : "（需透明背景）"}
              </label>
              <label className="yh-check">
                <input type="checkbox" checked={effects.glint} disabled={!stone} onChange={(e) => setEffects({ ...effects, glint: e.target.checked })} />
                主石反光{stone ? "" : "（需主石點）"}
              </label>
            </section>

            {asset.provenance !== "verified" && (
              <section aria-label="來源核實">
                <h2>來源核實</h2>
                <label className="yh-field">
                  <span>證據引用（拍攝單號、作品編號等）</span>
                  <input value={provRef} onChange={(e) => setProvRef(e.target.value)} maxLength={500} />
                </label>
                <button type="button" className="yh-btn" disabled={busy || !provRef.trim()} onClick={verifyProvenance}>
                  核實來源
                </button>
              </section>
            )}

            {conflict && (
              <div className="yh-conflict" role="alert">
                <p>
                  {conflict.lockVersion === null ? (
                    <>你編輯期間，這個版位已被其他操作更新，但目前讀不到伺服器現況。你畫面上的內容尚未存入；請先重新讀取。</>
                  ) : (
                    <>
                      你編輯期間，這個版位已被其他操作更新（伺服器目前{conflict.draftRevision !== null ? `有草稿第 ${conflict.draftRevision} 版` : "沒有草稿"}）。
                      你畫面上的內容尚未存入。請選擇：
                    </>
                  )}
                </p>
                <div className="yh-actions">
                  <button type="button" className="yh-btn" disabled={busy} onClick={reloadFromServer}>
                    載入伺服器內容（捨棄我的修改）
                  </button>
                  <button type="button" className="yh-btn yh-btn--primary" disabled={busy || conflict.lockVersion === null || !metadata || !alt.trim()} onClick={() => void saveDraft(conflict.lockVersion)}>
                    我已確認，以畫面內容另存新草稿
                  </button>
                </div>
              </div>
            )}

            {noticeEl}
            <div className="yh-actions">
              <button type="button" className="yh-btn yh-btn--primary" disabled={!canSave} onClick={() => void saveDraft()}>
                存草稿
              </button>
              <button type="button" className="yh-btn" disabled={!canSubmit} onClick={submit}>
                送審
              </button>
            </div>
            {!alt.trim() && metadata && <p className="yh-muted">填寫替代文字後才能存草稿。</p>}
            {draftId && dirty && metadata && <p className="yh-muted">畫面有未儲存的修改；請先存草稿，送審內容才會與畫面一致。</p>}
            {draftId && !dirty && asset.provenance !== "verified" && <p className="yh-muted">送審前須先核實素材來源。</p>}
            {draftId && !dirty && !imgUrl && <p className="yh-muted">預覽圖片尚未載入成功，無法送審；請先重新讀取預覽。</p>}
          </aside>
        </div>
      )}
    </div>
  );
}

function Cross({ p, size, className }: { p: Point; size: number; className: string }) {
  return (
    <g className={className}>
      <line x1={p.x - size} y1={p.y} x2={p.x + size} y2={p.y} vectorEffect="non-scaling-stroke" />
      <line x1={p.x} y1={p.y - size} x2={p.x} y2={p.y + size} vectorEffect="non-scaling-stroke" />
    </g>
  );
}

/** 精修欄位：尚無標點時直接輸入即建立（C-F06）；空白不當 0（C-F05）。 */
function PxFields(props: {
  asset: Asset;
  bbox: BBox | null;
  center: Point | null;
  stone: Point | null;
  onBbox: (b: BBox) => void;
  onCenter: (p: Point) => void;
  onStone: (p: Point) => void;
}) {
  const { asset, bbox, center, stone } = props;
  const box = bbox ?? { left: 0, top: 0, right: asset.width, bottom: asset.height };
  const mid = { x: asset.width / 2, y: asset.height / 2 };
  const num = (label: string, value: number | undefined, max: number, set: (n: number) => void) => (
    <label className="yh-num">
      <span>{label}</span>
      <input
        type="number"
        step="0.5"
        min={0}
        max={max}
        value={value === undefined ? "" : round(value)}
        placeholder="—"
        onChange={(e) => {
          if (e.target.value.trim() === "") return;
          const n = Number(e.target.value);
          if (Number.isFinite(n)) set(Math.min(Math.max(n, 0), max));
        }}
      />
    </label>
  );
  return (
    <fieldset className="yh-px">
      <legend>精修（素材像素）</legend>
      {num("外框 左", bbox?.left, asset.width, (n) => props.onBbox({ ...box, left: n }))}
      {num("上", bbox?.top, asset.height, (n) => props.onBbox({ ...box, top: n }))}
      {num("右", bbox?.right, asset.width, (n) => props.onBbox({ ...box, right: n }))}
      {num("下", bbox?.bottom, asset.height, (n) => props.onBbox({ ...box, bottom: n }))}
      {num("圓心 x", center?.x, asset.width, (n) => props.onCenter({ ...(center ?? mid), x: n }))}
      {num("y", center?.y, asset.height, (n) => props.onCenter({ ...(center ?? mid), y: n }))}
      {num("主石 x", stone?.x, asset.width, (n) => props.onStone({ ...(stone ?? mid), x: n }))}
      {num("y", stone?.y, asset.height, (n) => props.onStone({ ...(stone ?? mid), y: n }))}
    </fieldset>
  );
}
