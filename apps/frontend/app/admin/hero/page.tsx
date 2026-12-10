"use client";

/**
 * WO-HERO-SLOT-01 · C 段：首屏主視覺對位工具（後台）。
 * 上傳 WebP → 在素材上標出戒指外框、戒圈圓心、主石 → 即時看它落進首屏版位 → 存草稿／送審。
 * 發布、回退、撤下不在此頁（需個人身分＋總監核定）。伺服器是唯一裁決者。
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  FRAME_HEIGHT,
  HERO_CONTRACT_VERSION,
  MIN_VISIBLE_PX,
  RING_CENTER_Y,
  SAFE_AREA_TOLERANCE,
  deriveMetadata,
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

function adminKey(): string {
  if (typeof document === "undefined") return "";
  const m = document.cookie.match(/(?:^|;\s*)admin_key=([^;]*)/);
  return m ? decodeURIComponent(m[1]) : "";
}

async function api(path: string, init: RequestInit = {}) {
  const res = await fetch(`${BASE}${path}`, {
    ...init,
    headers: { "x-admin-key": adminKey(), ...(init.headers ?? {}) },
    cache: "no-store",
  });
  const body = res.headers.get("content-type")?.includes("json") ? await res.json() : null;
  return { ok: res.ok, status: res.status, body };
}

const TOOL_LABEL: Record<Tool, string> = { bbox: "戒指外框", center: "戒圈圓心", stone: "主石" };
const round = (n: number) => Math.round(n * 10) / 10;

export default function HeroSlotAdminPage() {
  const [asset, setAsset] = useState<Asset | null>(null);
  const [imgUrl, setImgUrl] = useState<string | null>(null);
  const [tool, setTool] = useState<Tool>("bbox");
  const [bbox, setBbox] = useState<BBox | null>(null);
  const [center, setCenter] = useState<Point | null>(null);
  const [stone, setStone] = useState<Point | null>(null);
  const [effects, setEffects] = useState({ sweep: false, glint: false });
  const [alt, setAlt] = useState("");
  const [lockVersion, setLockVersion] = useState(0);
  const [draftId, setDraftId] = useState<string | null>(null);
  const [provRef, setProvRef] = useState("");
  const [notice, setNotice] = useState<Notice | null>(null);
  const [busy, setBusy] = useState(false);
  const drag = useRef<Point | null>(null);
  const svgRef = useRef<SVGSVGElement>(null);

  const loadImage = useCallback(async (id: string) => {
    const res = await fetch(`${BASE}/assets/${encodeURIComponent(id)}/content`, { headers: { "x-admin-key": adminKey() }, cache: "no-store" });
    if (!res.ok) throw new Error(`素材預覽讀取失敗（${res.status}）`);
    const url = URL.createObjectURL(await res.blob());
    setImgUrl((old) => {
      if (old) URL.revokeObjectURL(old);
      return url;
    });
  }, []);

  const refreshSlot = useCallback(async () => {
    const r = await api("/slots/hero.ring");
    if (!r.ok) {
      setNotice({ kind: "error", text: `版位讀取失敗（${r.status}）${r.body?.message ? `：${r.body.message}` : ""}` });
      return;
    }
    setLockVersion(r.body?.slot?.lockVersion ?? 0);
    const draft = r.body?.draft;
    setDraftId(draft?.status === "draft" ? draft.id : null);
    return draft;
  }, []);

  // 進頁：若已有草稿，還原素材與標點
  useEffect(() => {
    (async () => {
      const draft = await refreshSlot();
      if (!draft?.id) return;
      const p = await api(`/slots/hero.ring/preview?versionId=${encodeURIComponent(draft.id)}`);
      if (!p.ok) return;
      const a: Asset = p.body.asset;
      const m: HeroMetadata = p.body.version.metadata;
      setAsset(a);
      setAlt(p.body.version.alt ?? "");
      setBbox({ left: m.bbox.left * a.width, top: m.bbox.top * a.height, right: m.bbox.right * a.width, bottom: m.bbox.bottom * a.height });
      setCenter({ x: m.cx * a.width, y: m.cy * a.height });
      setStone(m.stone ? { x: m.stone.x * a.width, y: m.stone.y * a.height } : null);
      setEffects(m.effects);
      await loadImage(a.id).catch(() => undefined);
    })();
  }, [refreshSlot, loadImage]);

  const metadata = useMemo(
    () => (asset && bbox && center ? deriveMetadata(asset, { bbox, center, stone }, effects) : null),
    [asset, bbox, center, stone, effects],
  );
  const hints = useMemo(() => (metadata && asset ? localHints(metadata, asset, asset.hasAlpha) : []), [metadata, asset]);

  async function onUpload(file: File) {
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
              : `上傳失敗（${r.status}）：${r.body?.message ?? r.body?.code ?? "未知錯誤"}`;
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
      await loadImage(a.id);
      setNotice({ kind: "ok", text: `已上傳 ${a.width}×${a.height}${a.hasAlpha ? "（含透明背景）" : ""}。請依序標出外框、圓心、主石。` });
    } catch (e) {
      setNotice({ kind: "error", text: e instanceof Error ? e.message : "上傳失敗" });
    } finally {
      setBusy(false);
    }
  }

  function assetPoint(e: React.PointerEvent): Point | null {
    const svg = svgRef.current;
    if (!svg || !asset) return null;
    const r = svg.getBoundingClientRect();
    const x = ((e.clientX - r.left) / r.width) * asset.width;
    const y = ((e.clientY - r.top) / r.height) * asset.height;
    return { x: Math.min(Math.max(x, 0), asset.width), y: Math.min(Math.max(y, 0), asset.height) };
  }

  function onPointerDown(e: React.PointerEvent<SVGSVGElement>) {
    const p = assetPoint(e);
    if (!p) return;
    if (tool === "center") return setCenter(p);
    if (tool === "stone") return setStone(p);
    drag.current = p;
    e.currentTarget.setPointerCapture(e.pointerId);
    setBbox({ left: p.x, top: p.y, right: p.x, bottom: p.y });
  }
  function onPointerMove(e: React.PointerEvent<SVGSVGElement>) {
    if (!drag.current) return;
    const p = assetPoint(e);
    if (!p) return;
    const s = drag.current;
    setBbox({ left: Math.min(s.x, p.x), top: Math.min(s.y, p.y), right: Math.max(s.x, p.x), bottom: Math.max(s.y, p.y) });
  }
  function onPointerUp() {
    if (drag.current && tool === "bbox") setTool("center");
    drag.current = null;
  }

  async function saveDraft() {
    if (!asset || !metadata) return;
    setBusy(true);
    const r = await api("/slots/hero.ring/draft", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ lockVersion, draft: { contractVersion: HERO_CONTRACT_VERSION, assetId: asset.id, alt, metadata } }),
    });
    setBusy(false);
    if (r.ok) {
      setLockVersion(r.body.lockVersion);
      setDraftId(r.body.version.id);
      setNotice({ kind: "ok", text: `草稿已存（第 ${r.body.version.revision} 版）。` });
      return;
    }
    if (r.status === 409) await refreshSlot();
    setNotice({
      kind: "error",
      text: r.status === 409 ? "別人剛改過這個版位，已重新讀取；請再存一次。" : `草稿未通過（${r.status}）：${r.body?.message ?? r.body?.code ?? ""}`,
      issues: Array.isArray(r.body?.details) ? r.body.details : undefined,
    });
  }

  async function verifyProvenance() {
    if (!asset || !provRef.trim()) return;
    setBusy(true);
    const r = await api(`/assets/${encodeURIComponent(asset.id)}/provenance`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status: "verified", ref: provRef.trim() }),
    });
    setBusy(false);
    if (r.ok) {
      setAsset({ ...asset, provenance: "verified" });
      setNotice({ kind: "ok", text: "素材來源已核實。" });
    } else {
      setNotice({ kind: "error", text: `來源核實失敗（${r.status}）：${r.body?.message ?? r.body?.code ?? ""}` });
    }
  }

  async function submit() {
    if (!draftId) return;
    setBusy(true);
    const r = await api("/slots/hero.ring/submit", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ lockVersion, versionId: draftId }),
    });
    setBusy(false);
    if (r.ok) {
      await refreshSlot();
      setNotice({ kind: "ok", text: "已送審，等待總監核定。" });
    } else {
      if (r.status === 409) await refreshSlot();
      setNotice({ kind: "error", text: `送審失敗（${r.status}）：${r.body?.message ?? r.body?.code ?? ""}` });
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
  const canSave = !!(asset && metadata && alt.trim()) && !busy;

  return (
    <div className="yh">
      <header className="yh-head">
        <div>
          <h1>首屏主視覺對位</h1>
          <p>版位 hero.ring · 標出戒指外框、戒圈圓心與主石，確認落在版位內再存草稿。</p>
        </div>
        <label className="yh-upload">
          <input type="file" accept="image/webp" disabled={busy} onChange={(e) => e.target.files?.[0] && onUpload(e.target.files[0])} />
          {asset ? "換一張素材" : "上傳 WebP 素材"}
        </label>
      </header>

      {!asset && noticeEl}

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
                <button key={t} type="button" role="radio" aria-checked={tool === t} className={tool === t ? "is-on" : ""} onClick={() => setTool(t)}>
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
                onPointerDown={onPointerDown}
                onPointerMove={onPointerMove}
                onPointerUp={onPointerUp}
              >
                {bbox && <rect className="yh-bbox" x={bbox.left} y={bbox.top} width={bbox.right - bbox.left} height={bbox.bottom - bbox.top} vectorEffect="non-scaling-stroke" />}
                {center && <Cross p={center} size={asset.width / 40} className="yh-mark--center" />}
                {stone && <circle className="yh-mark--stone" cx={stone.x} cy={stone.y} r={asset.width / 90} vectorEffect="non-scaling-stroke" />}
              </svg>
            </div>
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
              {metadata ? (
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

            {noticeEl}
            <div className="yh-actions">
              <button type="button" className="yh-btn yh-btn--primary" disabled={!canSave} onClick={saveDraft}>
                存草稿
              </button>
              <button type="button" className="yh-btn" disabled={busy || !draftId || asset.provenance !== "verified"} onClick={submit}>
                送審
              </button>
            </div>
            {!alt.trim() && metadata && <p className="yh-muted">填寫替代文字後才能存草稿。</p>}
            {draftId && asset.provenance !== "verified" && <p className="yh-muted">送審前須先核實素材來源。</p>}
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
  const num = (label: string, value: number | undefined, max: number, set: (n: number) => void) => (
    <label className="yh-num">
      <span>{label}</span>
      <input
        type="number"
        step="0.5"
        min={0}
        max={max}
        value={value === undefined ? "" : round(value)}
        disabled={value === undefined}
        onChange={(e) => {
          const n = Number(e.target.value);
          if (Number.isFinite(n)) set(Math.min(Math.max(n, 0), max));
        }}
      />
    </label>
  );
  return (
    <fieldset className="yh-px">
      <legend>精修（素材像素）</legend>
      {num("外框 左", bbox?.left, asset.width, (n) => bbox && props.onBbox({ ...bbox, left: n }))}
      {num("上", bbox?.top, asset.height, (n) => bbox && props.onBbox({ ...bbox, top: n }))}
      {num("右", bbox?.right, asset.width, (n) => bbox && props.onBbox({ ...bbox, right: n }))}
      {num("下", bbox?.bottom, asset.height, (n) => bbox && props.onBbox({ ...bbox, bottom: n }))}
      {num("圓心 x", center?.x, asset.width, (n) => center && props.onCenter({ ...center, x: n }))}
      {num("y", center?.y, asset.height, (n) => center && props.onCenter({ ...center, y: n }))}
      {num("主石 x", stone?.x, asset.width, (n) => stone && props.onStone({ ...stone, x: n }))}
      {num("y", stone?.y, asset.height, (n) => stone && props.onStone({ ...stone, y: n }))}
    </fieldset>
  );
}
