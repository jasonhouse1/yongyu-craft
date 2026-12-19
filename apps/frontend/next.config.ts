import type { NextConfig } from "next";
import path from "path";

const nextConfig: NextConfig = {
  // 不讓 Next 代理另存可撤回素材，也不讓它代讀管理預覽。
  images: { unoptimized: true, localPatterns: [] },
  turbopack: {
    root: path.resolve(__dirname, "../.."),
  },
};

export default nextConfig;
