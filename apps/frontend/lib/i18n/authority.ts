/**
 * K13 信任 authority（#64 R2-01）：把「驗證＋信任品牌＋存取＋翻譯＋發布資格」綁在同一個實例。
 * - 每個 authority 有自己的私有 WeakSet 品牌；A authority 發出的 pack，B authority 的 translator／selectPack 一律拒。
 * - 正式 authority 只在 server/loader.ts 內部、以固定本地來源（registry、REVIEWERS、PUBLICATION_RECORDS）建立，
 *   不 export；應用程式碼只能用 loader 的公開函式，無法注入 pack、名冊或發布紀錄。
 * - 任何人可以 createAuthority(自建設定) 跑測試或工具，但其產物對正式 loader 毫無作用（品牌不同）。
 * - @internal：應用程式碼不得匯入（boundary 測試守住）。
 */
import type { LocaleRegistry } from "./registry";
import { validatePack, PackRejectedError, type PackManifest, type PublicationRecord, type ReviewerRegistry, type Scope, type VerifiedPack } from "./manifest";
import { selectPackWith, type SelectedPack } from "./access";
import { createTranslatorWith, pageCanPublishWith, seoLocalesForPageWith, type MessageKey, type PagePublication, type TranslatorOptions } from "./translator";

export interface AuthorityConfig {
  readonly registry: LocaleRegistry;
  readonly reviewers: ReviewerRegistry;
  readonly publications: readonly PublicationRecord[];
}

export function createAuthority(config: AuthorityConfig) {
  // 設定在建立時快照凍結：之後改原物件不影響本 authority
  const registry = config.registry;
  const reviewers = Object.freeze({ ...config.reviewers });
  const publications = Object.freeze(config.publications.map((r) => Object.freeze({ ...r })));
  const brand = new WeakSet<object>();
  const isPack = (x: unknown): x is VerifiedPack => typeof x === "object" && x !== null && brand.has(x);

  return Object.freeze({
    registry,
    isPack,
    async verify(manifest: PackManifest, messages: unknown, source?: VerifiedPack): Promise<VerifiedPack> {
      if (source !== undefined && !isPack(source)) throw new PackRejectedError("基線 pack 非本 authority 發出");
      const pack = await validatePack(manifest, messages, { registry, reviewers, publications, source });
      brand.add(pack);
      return pack;
    },
    selectPack: (packs: Readonly<Record<string, unknown>>, scope: Scope, locale: string): SelectedPack => selectPackWith(isPack, packs, scope, locale, registry),
    createTranslator: (opts: Omit<TranslatorOptions, "registry">) => createTranslatorWith(isPack, { ...opts, registry }),
    pageCanPublish: (packs: Readonly<Record<string, unknown>>, locale: string, keys: readonly MessageKey[]): PagePublication => pageCanPublishWith(isPack, registry, packs, locale, keys),
    seoLocalesForPage: (packs: Readonly<Record<string, unknown>>, keys: readonly MessageKey[]): string[] => seoLocalesForPageWith(isPack, registry, packs, keys),
  });
}

export type Authority = ReturnType<typeof createAuthority>;
