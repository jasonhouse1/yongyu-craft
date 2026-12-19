// 只辨識上游是否支援逐次查核。這個回應標頭不能替代後端主庫判定。
export function hasMediaGate(response: Response) {
  return response.headers.get("X-Media-Policy") === "revision-v1";
}

export function withoutMedia<T extends { coverImage: string }>(work: T): T {
  return { ...work, coverImage: "", images: [], videoUrl: undefined, relatedWorks: [] };
}
