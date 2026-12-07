# K13 S0 全站文字盤點（自動產生，啟發式，需人工複核）

- 掃描範圍：app、components、lib（.ts/.tsx）；有文字或字典的檔案 48 個，其中匯入字典 10 個
- 硬編碼候選：文字 510、屬性 62、metadata 1；其中敏感語意 84
- 依 scope：public 28、admin 343、member 71、shared 101、server 30
- 字典 key：zh 89、en 58；en 缺 31：works.pageTitle、works.pageSubtitle、works.filterAll、works.materials、works.techniques、works.dimensions、works.year、works.inquiryBtn、works.backToWorks、works.breadcrumbHome、works.breadcrumbWorks、inquiry.relatedWork、about.storyBody、about.craftsmanship、about.craftBody、about.values、about.value1、about.value1Body、about.value2、about.value2Body、about.value3、about.value3Body、contact.subtitle、contact.emailValue、contact.lineValue、contact.whatsappValue、contact.inquiryBtn、notFound.title、notFound.message、notFound.backHome、notFound.browseWorks；en 多出 0

| 檔案 | scope | route | 字典 | 文字 | 屬性 | meta | 敏感 |
|---|---|---|---|---|---|---|---|
| `app/admin/campaigns/[id]/edit/page.tsx` | admin | /admin/campaigns/[id]/edit |  | 18 | 0 | 0 | 2 |
| `app/admin/campaigns/new/page.tsx` | admin | /admin/campaigns/new |  | 19 | 6 | 0 | 1 |
| `app/admin/campaigns/page.tsx` | admin | /admin/campaigns |  | 17 | 0 | 0 | 1 |
| `app/admin/inquiries/_components/InquiriesTable.tsx` | admin | /admin/inquiries (component) |  | 16 | 0 | 0 | 2 |
| `app/admin/inquiries/page.tsx` | admin | /admin/inquiries |  | 1 | 0 | 0 | 0 |
| `app/admin/login/page.tsx` | admin | /admin/login |  | 5 | 0 | 0 | 4 |
| `app/admin/page.tsx` | admin | /admin |  | 6 | 0 | 0 | 0 |
| `app/admin/works/_components/WorksArchive.tsx` | admin | /admin/works (component) |  | 151 | 37 | 0 | 22 |
| `app/admin/works/[id]/edit/page.tsx` | admin | /admin/works/[id]/edit |  | 26 | 0 | 0 | 7 |
| `app/admin/works/new/page.tsx` | admin | /admin/works/new |  | 14 | 2 | 0 | 3 |
| `components/admin/ImageUploader.tsx` | admin | (component/lib) |  | 6 | 1 | 0 | 2 |
| `components/admin/WorkImagesManager.tsx` | admin | (component/lib) |  | 13 | 5 | 0 | 2 |
| `app/member/favorites/page.tsx` | member | /member/favorites |  | 3 | 1 | 0 | 0 |
| `app/member/forgot-password/page.tsx` | member | /member/forgot-password |  | 4 | 0 | 0 | 3 |
| `app/member/inquiries/page.tsx` | member | /member/inquiries |  | 14 | 0 | 0 | 0 |
| `app/member/layout.tsx` | member | /member |  | 4 | 0 | 0 | 0 |
| `app/member/login/page.tsx` | member | /member/login |  | 5 | 0 | 0 | 5 |
| `app/member/page.tsx` | member | /member |  | 7 | 0 | 0 | 0 |
| `app/member/register/page.tsx` | member | /member/register |  | 7 | 0 | 0 | 5 |
| `app/member/reset-password/page.tsx` | member | /member/reset-password |  | 7 | 0 | 0 | 5 |
| `app/member/settings/page.tsx` | member | /member/settings |  | 19 | 0 | 0 | 11 |
| `app/about/page.tsx` | public | /about | ✓ | 6 | 0 | 0 | 0 |
| `app/contact/page.tsx` | public | /contact | ✓ | 0 | 0 | 0 | 0 |
| `app/inquiry/_components/InquiryForm.tsx` | public | /inquiry (component) | ✓ | 7 | 1 | 0 | 0 |
| `app/inquiry/page.tsx` | public | /inquiry | ✓ | 6 | 0 | 0 | 0 |
| `app/layout.tsx` | public | / | ✓ | 2 | 0 | 1 | 0 |
| `app/not-found.tsx` | public | / | ✓ | 0 | 0 | 0 | 0 |
| `app/page.tsx` | public | / | ✓ | 0 | 0 | 0 | 0 |
| `app/works/[category]/[id]/page.tsx` | public | /works/[category]/[id] | ✓ | 5 | 0 | 0 | 0 |
| `app/works/page.tsx` | public | /works | ✓ | 0 | 0 | 0 | 0 |
| `lib/server/media/image.ts` | server | (component/lib) |  | 4 | 0 | 0 | 0 |
| `lib/server/media/policy.ts` | server | (component/lib) |  | 3 | 0 | 0 | 0 |
| `lib/server/media/service.ts` | server | (component/lib) |  | 12 | 0 | 0 | 2 |
| `lib/server/media/storage.ts` | server | (component/lib) |  | 11 | 0 | 0 | 0 |
| `components/hero/CraftSection.tsx` | shared | (component/lib) |  | 3 | 0 | 0 | 0 |
| `components/hero/RingHero.tsx` | shared | (component/lib) |  | 8 | 0 | 0 | 0 |
| `components/ui/BackButton.tsx` | shared | (component/lib) |  | 1 | 0 | 0 | 0 |
| `components/ui/CampaignBanner.tsx` | shared | (component/lib) |  | 1 | 1 | 0 | 0 |
| `components/ui/FavoriteButton.tsx` | shared | (component/lib) |  | 2 | 1 | 0 | 0 |
| `components/ui/Footer.tsx` | shared | (component/lib) |  | 4 | 0 | 0 | 0 |
| `components/ui/WorkGallery.tsx` | shared | (component/lib) |  | 6 | 7 | 0 | 0 |
| `lib/categories.ts` | shared | (component/lib) |  | 12 | 0 | 0 | 0 |
| `lib/i18n/access.ts` | shared | (component/lib) |  | 8 | 0 | 0 | 5 |
| `lib/i18n/format.ts` | shared | (component/lib) |  | 2 | 0 | 0 | 1 |
| `lib/i18n/manifest.ts` | shared | (component/lib) |  | 16 | 0 | 0 | 1 |
| `lib/i18n/message.ts` | shared | (component/lib) |  | 6 | 0 | 0 | 0 |
| `lib/i18n/registry.ts` | shared | (component/lib) |  | 17 | 0 | 0 | 0 |
| `lib/i18n/translator.ts` | shared | (component/lib) | ✓ | 6 | 0 | 0 | 0 |

## 敏感語意候選（交易／法律／安全／錯誤；缺譯時必須阻擋發布）

- `app/admin/campaigns/[id]/edit/page.tsx`：62:載入失敗；90:儲存失敗
- `app/admin/campaigns/new/page.tsx`：60:儲存失敗
- `app/admin/campaigns/page.tsx`：74:確認刪除此活動？
- `app/admin/inquiries/_components/InquiriesTable.tsx`：84:更新失敗；87:更新失敗，請重試
- `app/admin/login/page.tsx`：26:金鑰錯誤；33:連線失敗，請稍後再試；121:登入中...；121:登入
- `app/admin/works/_components/WorksArchive.tsx`：16:固定價格；16:價格區間；29:${money(w.priceMin, w.currency)} 起；30:至 ${money(w.priceMax, w.currency)}；322:更新失敗；372:${okCount} 筆更新成功、${failIds.length} 筆失敗；已；373:${okCount} 筆成功、${failIds.length} 筆失敗；無法重；398:復原時 ${undoFail.length} 筆失敗；已與伺服器同步 …（共 22）
- `app/admin/works/[id]/edit/page.tsx`：85:載入作品失敗；120:儲存失敗；127:確認刪除（封存）此作品？；137:刪除失敗；169:刪除中...；232:價格類型；239:價格（NT$）
- `app/admin/works/new/page.tsx`：72:儲存失敗；145:價格類型；152:價格（NT$）
- `components/admin/ImageUploader.tsx`：28:上傳失敗；34:上傳失敗
- `components/admin/WorkImagesManager.tsx`：44:上傳失敗；51:上傳失敗
- `app/member/forgot-password/page.tsx`：26:連線失敗，請稍後再試；89:送出中...；89:送出
- `app/member/login/page.tsx`：31:登入失敗；38:連線失敗，請稍後再試；77:密碼；91:登入中...；91:登入
- `app/member/register/page.tsx`：19:密碼至少 8 個字元；30:註冊失敗；35:連線失敗，請稍後再試；99:密碼（至少 8 字元）；114:送出中...
- `app/member/reset-password/page.tsx`：19:密碼至少 8 字元；29:重設失敗；32:連線失敗，請稍後再試；89:新密碼（至少 8 字元）；104:重設密碼
- `app/member/settings/page.tsx`：44:儲存失敗；48:連線失敗；56:新密碼至少 8 字元；66:更新失敗；67:密碼已更新；71:連線失敗；121:CHANGE PASSWORD；124:目前密碼 …（共 11）
- `lib/server/media/service.ts`：17:請先登入後台；23:上傳來源驗證失敗
- `lib/i18n/access.ts`：29:未知 scope，fail closed：${String(scope)}；30:未知 locale，fail closed：${locale}；36:pack 未發布，fail closed；37:pack scope/locale 不符，fail closed；42:FORBIDDEN：未登入不得讀 member pack
- `lib/i18n/format.ts`：15:金額須為 Decimal 字串：${String(amount)}
- `lib/i18n/manifest.ts`：67:缺可信審核人名冊，fail closed
