import { getWorks, type WorkSnapshot } from "./api";

const pageSize = 100;
const maxPages = 20;

export async function loadCatalogue(fetchPage = getWorks): Promise<WorkSnapshot[]> {
  const works: WorkSnapshot[] = [];
  const ids = new Set<string>();
  let total: number | undefined;
  for (let page = 1; page <= maxPages; page++) {
    const result = await fetchPage({ page, limit: pageSize });
    total ??= result?.total;
    if (!Number.isSafeInteger(total) || total === undefined || total < 0 || total > maxPages * pageSize
      || result?.total !== total || result.page !== page || result.limit !== pageSize || !Array.isArray(result.items)
      || result.items.length !== Math.min(pageSize, total - works.length)) {
      throw new Error("Incomplete catalogue");
    }
    for (const work of result.items) {
      if (!work || typeof work.id !== "string" || !work.id || ids.has(work.id)
        || typeof work.categoryId !== "string" || !work.categoryId) throw new Error("Invalid catalogue entry");
      ids.add(work.id);
      works.push(work);
    }
    if (works.length === total) return works;
  }
  throw new Error("Incomplete catalogue");
}
