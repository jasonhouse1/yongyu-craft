import { cpSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { join, basename, dirname } from "node:path";
import { frontend, state } from "./config.mjs";
import { mediaPath, works } from "./fixtures.mjs";

const shapes = {
  ring: '<ellipse rx="150" ry="100"/><path d="M-65-86 -38-137H38L65-86 0-50Z M-38-137 0-50 38-137"/>',
  necklace: '<path d="M-190-155Q-139 52 0 13 139 52 190-155 M0 17l64 72-64 87-64-87Z"/>',
  bracelet: '<ellipse rx="183" ry="112"/><ellipse rx="158" ry="85"/><path d="M-55-104 0-156 55-104 0-47Z"/>',
  earring: '<path d="M-27-144C52-145 49-77 0-63L-78 61 0 145 78 61 0-63M-78 61H78M0 145 30 61 0-63"/>',
};

function diagram(work, index) {
  const view = ['scale(1)', 'rotate(-23) scale(.83,.58)', 'translate(0 36) scale(1.25)'][index];
  return `<svg xmlns="http://www.w3.org/2000/svg" width="800" height="620" viewBox="0 0 800 620">
  <rect width="800" height="620" fill="#211e1b"/>
  <rect x="32" y="32" width="736" height="556" rx="4" fill="none" stroke="#706457"/>
  <g transform="translate(400 280) ${view}" fill="none" stroke="#e0bd8a" stroke-width="5" stroke-linejoin="round">${shapes[work.category]}</g>
  <g fill="#f2e4d2" font-family="sans-serif" text-anchor="middle">
    <text x="400" y="520" font-size="25">測試用・合成示意</text>
    <text x="400" y="553" font-size="19">${work.name}／${work.angles[index]}</text>
  </g></svg>`;
}

export function prepareFrontend(dir) {
  for (const item of ["app", "components", "lib", "messages", "public", "middleware.ts",
    "package.json", "tsconfig.json", "postcss.config.mjs"]) {
    cpSync(join(frontend, item), join(dir, item), {
      recursive: true, filter: source => !basename(source).startsWith("."),
    });
  }
  symlinkSync(join(frontend, "node_modules"), join(dir, "node_modules"), "junction");

  const layout = join(dir, "app/layout.tsx");
  const source = readFileSync(layout, "utf8");
  const offline = source.replace(/import .* from "next\/font\/google";/, "")
    .replace(/const notoSansTC =[\s\S]*?export const metadata/, 'const notoSansTC = { variable: "" }, notoSerifTC = notoSansTC;\nexport const metadata')
    .replace("<body>", '<body><div style={{ background: "#f1e1c9", color: "#241b15", textAlign: "center", padding: "6px" }}>測試用展示環境・合成資料</div>');
  if (offline.includes("next/font/google") || !offline.includes("測試用展示環境")) throw Error("OFFLINE_LAYOUT_REJECTED");
  writeFileSync(layout, offline);
  writeFileSync(join(dir, "next.config.mjs"), "export default { devIndicators: false };\n");

  mkdirSync(join(dir, "public/demo-1218"), { recursive: true });
  const approved = Object.fromEntries(works.map(work => {
    const images = work.angles.map((_, index) => {
      const url = mediaPath(work.id, index);
      writeFileSync(join(dir, "public", url), diagram(work, index));
      return url;
    });
    return [work.id, { images, video: work.video }];
  }));
  writeFileSync(join(dir, "lib/approvedWorkMedia.ts"),
    "export const approvedWorkMedia: Readonly<Record<string, { images: string[]; video?: string } | undefined>> = "
    + JSON.stringify(approved));
}

export function cleanupFrontend(dir) {
  const resolved = realpathSync(dir);
  if (dirname(resolved) !== realpathSync(state) || !basename(resolved).startsWith("site-")) {
    throw Error("CLEANUP_PATH_REJECTED");
  }
  // 移除連結後才清理副本。
  try { unlinkSync(join(resolved, "node_modules")); }
  catch (error) { if (error.code !== "ENOENT") throw error; }
  rmSync(resolved, { recursive: true, maxRetries: 3 });
}

export function newFrontend() {
  return mkdtempSync(join(state, "site-"));
}
