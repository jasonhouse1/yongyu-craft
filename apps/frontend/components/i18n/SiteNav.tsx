/**
 * 伺服器端導覽組裝（#64 About/Contact 最小掛載）：在伺服器以 K13 loader 取字串，
 * 只把翻譯好的純字串與公開語系 DTO 交給 client（translator 函式與語言包不序列化）。
 */
import { getPublicLocaleOptions, getPublicTranslator } from "@/lib/i18n/server/loader";
import { LOCALE_REGISTRY } from "@/lib/i18n/registry";
import { PageNav } from "./PageNav";

type Route = "/works" | "/about" | "/contact";

export default async function SiteNav({ active }: { active: Route }) {
  const locale = LOCALE_REGISTRY.defaultLocale;
  const [{ t }, options] = await Promise.all([getPublicTranslator(locale), getPublicLocaleOptions()]);
  // 含 {name}/{current} 的標籤交給 client 端 LanguageEntry 自行代入：這裡以同名佔位原樣保留
  const keep = { name: "{name}", current: "{current}" };
  const items = ([
    ["/works", t("nav.works")],
    ["/about", t("nav.about")],
    ["/contact", t("nav.contact")],
  ] as const).map(([href, label]) => ({ href, label, current: href === active }));
  return (
    <PageNav
      brand={t("nav.brand")}
      items={items}
      options={options}
      current={locale}
      labels={{
        languageOpen: t("langEntry.languageOpen"),
        language: t("langEntry.language"),
        indexOpen: t("langEntry.indexOpen"),
        index: t("langEntry.index"),
        close: t("langEntry.close"),
        switching: t("langEntry.switching", keep),
        switched: t("langEntry.switched", keep),
        failed: t("langEntry.failed", keep),
        retry: t("langEntry.retry"),
      }}
    />
  );
}
