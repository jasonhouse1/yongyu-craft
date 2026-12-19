# RR-02｜累計差異逐檔索引

本機 `git diff --numstat b1da62b bf31548` 與 `--name-status` 的交集共 257 檔，新增 186、修改 70、刪除 1。按主要責任分組，跨模組影響見[主審](review.md)。各段標記只表示該段有異動，同一檔可跨段。增刪行數取起訖淨差異，二進位檔以「–」表示。

| 段 | 起訖 | 提交 | 檔案 | 增／刪 |
| --- | --- | ---: | ---: | ---: |
| A | `b1da62b..930473b`，本機 main 到原工作起點 | 30 | 25 | 1,324／81 |
| B | `930473b..758e4cb`，原 R0 送審段 | 73 | 125 | 7,798／2,320 |
| C | `758e4cb..bf31548`，R0 之後 | 34 | 168 | 10,125／740 |
| 合計 | `b1da62b..bf31548` | 137 | 257 | 18,993／2,887 |

A、M、D 分別表示新增、修改、刪除。測試與參考文件的歸組只供追溯，未將檔案存在視為測試已通過。

## V01　入口、限流、共用池與停機（8 檔）

| 檔案 | 異動 | 涉及段 | 新增 | 移除 |
| --- | --- | --- | ---: | ---: |
| `apps/backend/src/application.ts` | A | BC | 88 | 0 |
| `apps/backend/src/bootstrap-policy.ts` | A | C | 5 | 0 |
| `apps/backend/src/server.ts` | M | ABC | 54 | 79 |
| `apps/backend/src/shared/db/prisma.ts` | M | B | 2 | 1 |
| `apps/backend/src/shared/middleware/admin-auth.middleware.ts` | M | B | 6 | 1 |
| `apps/backend/src/shared/middleware/inquiry-limits.ts` | A | BC | 137 | 0 |
| `apps/backend/src/shared/shutdown.ts` | A | BC | 100 | 0 |
| `apps/backend/src/shared/startup-policy.ts` | A | C | 44 | 0 |

## V02　詢價提交、重試與降級（8 檔）

| 檔案 | 異動 | 涉及段 | 新增 | 移除 |
| --- | --- | --- | ---: | ---: |
| `apps/backend/src/modules/inquiry/inquiry-products.ts` | A | B | 3 | 0 |
| `apps/backend/src/modules/inquiry/inquiry.controller.ts` | M | B | 45 | 49 |
| `apps/backend/src/modules/inquiry/inquiry.repository.ts` | M | B | 74 | 66 |
| `apps/backend/src/modules/inquiry/inquiry.service.ts` | M | AB | 6 | 51 |
| `apps/frontend/app/inquiry/_components/InquiryForm.tsx` | M | ABC | 180 | 216 |
| `apps/frontend/app/inquiry/_components/attempt.ts` | A | B | 23 | 0 |
| `apps/frontend/app/inquiry/inquiry.css` | A | BC | 103 | 0 |
| `apps/frontend/app/inquiry/page.tsx` | M | BC | 32 | 158 |

## V03　分封通知與輪詢（6 檔）

| 檔案 | 異動 | 涉及段 | 新增 | 移除 |
| --- | --- | --- | ---: | ---: |
| `apps/backend/src/modules/inquiry/inquiry-mail-claim.ts` | A | B | 128 | 0 |
| `apps/backend/src/modules/inquiry/inquiry.events.ts` | A | B | 35 | 0 |
| `apps/backend/src/modules/inquiry/inquiry.subscribers.ts` | A | AB | 73 | 0 |
| `apps/backend/src/shared/email/email.service.ts` | M | B | 44 | 32 |
| `apps/backend/src/shared/outbox/outbox-processor.ts` | M | B | 10 | 20 |
| `apps/backend/src/shared/outbox/poll-loop.ts` | A | B | 34 | 0 |

## V04　後台詢價、對帳及登入（11 檔）

| 檔案 | 異動 | 涉及段 | 新增 | 移除 |
| --- | --- | --- | ---: | ---: |
| `apps/backend/src/modules/admin/admin-inquiries.controller.ts` | M | BC | 67 | 44 |
| `apps/backend/src/modules/admin/inquiry-reconciliation.ts` | A | B | 87 | 0 |
| `apps/backend/src/modules/admin/inquiry-status.ts` | A | C | 28 | 0 |
| `apps/frontend/app/admin/inquiries/_components/InquiriesTable.tsx` | M | B | 96 | 192 |
| `apps/frontend/app/admin/inquiries/_components/InquiryDetail.tsx` | A | B | 116 | 0 |
| `apps/frontend/app/admin/inquiries/actions.ts` | A | B | 60 | 0 |
| `apps/frontend/app/admin/inquiries/inquiries.css` | A | B | 71 | 0 |
| `apps/frontend/app/admin/inquiries/model.ts` | A | B | 72 | 0 |
| `apps/frontend/app/admin/inquiries/page.tsx` | M | B | 3 | 32 |
| `apps/frontend/app/admin/layout.tsx` | M | B | 4 | 3 |
| `apps/frontend/app/admin/login/page.tsx` | M | B | 13 | 2 |

## V05　會員與收藏（10 檔）

| 檔案 | 異動 | 涉及段 | 新增 | 移除 |
| --- | --- | --- | ---: | ---: |
| `apps/backend/src/modules/member/member-auth.controller.ts` | M | ABC | 109 | 82 |
| `apps/backend/src/modules/member/member-profile.controller.ts` | M | BC | 38 | 48 |
| `apps/backend/src/shared/auth/jwt.ts` | A | A | 25 | 0 |
| `apps/backend/src/shared/middleware/member-auth.middleware.ts` | M | AB | 19 | 6 |
| `apps/frontend/app/member/favorites/page.tsx` | M | BC | 28 | 40 |
| `apps/frontend/app/member/inquiries/page.tsx` | M | B | 2 | 77 |
| `apps/frontend/app/member/layout.tsx` | M | BC | 8 | 13 |
| `apps/frontend/app/member/page.tsx` | M | B | 8 | 24 |
| `apps/frontend/components/ui/FavoriteButton.tsx` | M | BC | 26 | 33 |
| `apps/frontend/lib/member-favorites.ts` | A | BC | 62 | 0 |

## V06　授權、公開資料與媒體交付（16 檔）

| 檔案 | 異動 | 涉及段 | 新增 | 移除 |
| --- | --- | --- | ---: | ---: |
| `apps/backend/src/modules/product/product.repository.ts` | M | C | 11 | 7 |
| `apps/backend/src/modules/work/media-access.ts` | A | C | 51 | 0 |
| `apps/backend/src/modules/work/media-approvals.json` | A | C | 5 | 0 |
| `apps/backend/src/modules/work/media-authority.ts` | A | C | 90 | 0 |
| `apps/backend/src/modules/work/public-media.ts` | A | C | 92 | 0 |
| `apps/backend/src/modules/work/work.controller.ts` | M | BC | 39 | 22 |
| `apps/backend/src/modules/work/work.repository.ts` | M | BC | 7 | 15 |
| `apps/backend/src/modules/work/work.service.ts` | M | C | 8 | 11 |
| `apps/frontend/app/api/admin/media/[filename]/route.ts` | A | C | 11 | 0 |
| `apps/frontend/lib/api.ts` | M | BC | 59 | 13 |
| `apps/frontend/lib/approvedWorkMedia.ts` | A | BC | 6 | 0 |
| `apps/frontend/lib/media-path.ts` | A | C | 13 | 0 |
| `apps/frontend/lib/media-protocol.ts` | A | C | 8 | 0 |
| `apps/frontend/lib/server/media/access.ts` | A | C | 33 | 0 |
| `apps/frontend/lib/server/media/service.ts` | M | C | 41 | 11 |
| `apps/frontend/lib/server/media/storage.ts` | M | C | 42 | 8 |

## V07　作品管理及活動（6 檔）

| 檔案 | 異動 | 涉及段 | 新增 | 移除 |
| --- | --- | --- | ---: | ---: |
| `apps/backend/src/modules/admin/admin-works.controller.ts` | M | BC | 18 | 12 |
| `apps/backend/src/modules/campaign/admin-campaign.controller.ts` | M | B | 13 | 11 |
| `apps/backend/src/modules/campaign/campaign.controller.ts` | M | B | 3 | 2 |
| `apps/frontend/app/admin/works/_components/WorksArchive.tsx` | M | C | 5 | 2 |
| `apps/frontend/components/admin/WorkImagesManager.tsx` | M | C | 8 | 5 |
| `apps/frontend/components/ui/CampaignBanner.tsx` | M | C | 6 | 8 |

## V08　型錄、商品展示與價格（15 檔）

| 檔案 | 異動 | 涉及段 | 新增 | 移除 |
| --- | --- | --- | ---: | ---: |
| `apps/frontend/app/works/[category]/[id]/gallery.css` | A | BC | 150 | 0 |
| `apps/frontend/app/works/[category]/[id]/page.tsx` | M | ABC | 91 | 163 |
| `apps/frontend/app/works/[category]/[id]/work-detail.css` | A | BC | 102 | 0 |
| `apps/frontend/app/works/page.tsx` | M | ABC | 51 | 129 |
| `apps/frontend/components/ui/WorkGallery.tsx` | M | B | 100 | 199 |
| `apps/frontend/components/ui/WorkHeroImage.tsx` | M | B | 132 | 37 |
| `apps/frontend/components/ui/WorkHeroVideo.tsx` | M | B | 22 | 80 |
| `apps/frontend/components/works/WorkThumbnail.tsx` | A | BC | 25 | 0 |
| `apps/frontend/components/works/WorksGallery.tsx` | M | BC | 21 | 158 |
| `apps/frontend/components/works/catalogue.css` | A | C | 55 | 0 |
| `apps/frontend/lib/catalogue.ts` | A | B | 27 | 0 |
| `apps/frontend/lib/heroVideos.ts` | D | B | 0 | 19 |
| `apps/frontend/lib/standInImages.ts` | M | ABC | 39 | 22 |
| `apps/frontend/lib/workMetadata.ts` | A | A | 52 | 0 |
| `apps/frontend/lib/workOffer.ts` | A | B | 41 | 0 |

## V09　首頁、品牌、導覽及搜尋收錄（18 檔）

| 檔案 | 異動 | 涉及段 | 新增 | 移除 |
| --- | --- | --- | ---: | ---: |
| `apps/frontend/DESIGN.md` | M | C | 5 | 5 |
| `apps/frontend/app/about/about.css` | A | BC | 32 | 0 |
| `apps/frontend/app/about/page.tsx` | M | BC | 18 | 121 |
| `apps/frontend/app/contact/contact.css` | A | BC | 53 | 0 |
| `apps/frontend/app/contact/page.tsx` | M | BC | 22 | 112 |
| `apps/frontend/app/globals.css` | M | BC | 25 | 61 |
| `apps/frontend/app/layout.tsx` | M | C | 3 | 1 |
| `apps/frontend/app/page.tsx` | M | BC | 17 | 77 |
| `apps/frontend/app/robots.ts` | A | A | 19 | 0 |
| `apps/frontend/app/sitemap.ts` | A | AB | 40 | 0 |
| `apps/frontend/components/hero/CraftSection.tsx` | M | BC | 7 | 32 |
| `apps/frontend/components/hero/RingHero.tsx` | M | C | 47 | 152 |
| `apps/frontend/components/hero/ring-hero.css` | A | C | 120 | 0 |
| `apps/frontend/components/ui/Footer.tsx` | M | C | 10 | 7 |
| `apps/frontend/components/ui/InnerNav.tsx` | A | BC | 56 | 0 |
| `apps/frontend/components/ui/PageTransition.tsx` | M | C | 3 | 1 |
| `apps/frontend/components/ui/site-nav.css` | A | C | 63 | 0 |
| `apps/frontend/messages/zh.json` | M | BC | 9 | 23 |

## V10　AP-R23 資料演進（1 檔）

| 檔案 | 異動 | 涉及段 | 新增 | 移除 |
| --- | --- | --- | ---: | ---: |
| `apps/backend/prisma/migrations/20261219000000_ap_r23_forward_fix/migration.sql` | A | C | 270 | 0 |

## V11　驗收、展示及測試工具（80 檔）

| 檔案 | 異動 | 涉及段 | 新增 | 移除 |
| --- | --- | --- | ---: | ---: |
| `apps/backend/acceptance/inquiry.pg.ts` | A | BC | 726 | 0 |
| `apps/backend/acceptance/inspect-migration-baseline.sql` | A | C | 60 | 0 |
| `apps/backend/acceptance/inspect-migration-history.sql` | A | C | 7 | 0 |
| `apps/backend/acceptance/mail-pg-worker.ts` | A | B | 61 | 0 |
| `apps/backend/acceptance/media-capacity.pg.ts` | A | C | 143 | 0 |
| `apps/backend/acceptance/migration-baseline.mjs` | A | C | 56 | 0 |
| `apps/backend/acceptance/migration-fixtures.mjs` | A | C | 85 | 0 |
| `apps/backend/acceptance/pg.config.ts` | A | BC | 7 | 0 |
| `apps/backend/acceptance/prisma.pg.config.ts` | A | B | 7 | 0 |
| `apps/backend/acceptance/prisma.rebuild.config.ts` | A | C | 27 | 0 |
| `apps/backend/acceptance/rebuild-migrations.mjs` | A | C | 273 | 0 |
| `apps/backend/acceptance/run-pg.mjs` | A | BC | 159 | 0 |
| `apps/backend/acceptance/tsconfig.json` | A | BC | 5 | 0 |
| `apps/backend/acceptance/version-worker.ts` | A | C | 65 | 0 |
| `apps/backend/acceptance/versions.pg.ts` | A | C | 200 | 0 |
| `apps/backend/demo/config.mjs` | A | B | 51 | 0 |
| `apps/backend/demo/database.mjs` | A | B | 20 | 0 |
| `apps/backend/demo/fixtures.mjs` | A | B | 68 | 0 |
| `apps/backend/demo/frontend.mjs` | A | B | 70 | 0 |
| `apps/backend/demo/inbox.mjs` | A | B | 41 | 0 |
| `apps/backend/demo/loopback.mjs` | A | B | 11 | 0 |
| `apps/backend/demo/next.mjs` | A | B | 22 | 0 |
| `apps/backend/demo/run.mjs` | A | B | 119 | 0 |
| `apps/backend/demo/setup.mjs` | A | B | 90 | 0 |
| `apps/backend/demo/verify.mjs` | A | B | 116 | 0 |
| `apps/backend/tests/admin-inquiries.test.ts` | A | BC | 151 | 0 |
| `apps/backend/tests/inquiry-limits.test.ts` | A | BC | 119 | 0 |
| `apps/backend/tests/inquiry-status.test.ts` | A | C | 38 | 0 |
| `apps/backend/tests/media-authority.test.ts` | A | C | 78 | 0 |
| `apps/backend/tests/media-budget-worker.mjs` | A | C | 117 | 0 |
| `apps/backend/tests/media-budget.test.ts` | A | C | 35 | 0 |
| `apps/backend/tests/media-capacity.test.ts` | A | C | 204 | 0 |
| `apps/backend/tests/media-policy.test.ts` | A | C | 65 | 0 |
| `apps/backend/tests/media-pool.test.ts` | A | C | 104 | 0 |
| `apps/backend/tests/member-inquiries.test.ts` | A | BC | 92 | 0 |
| `apps/backend/tests/notification-shutdown.test.ts` | A | C | 59 | 0 |
| `apps/backend/tests/public-media.test.ts` | A | C | 123 | 0 |
| `apps/backend/tests/shutdown.test.ts` | A | BC | 78 | 0 |
| `apps/backend/tests/startup-policy.test.ts` | A | C | 89 | 0 |
| `apps/backend/tests/startup-probe.mjs` | A | C | 43 | 0 |
| `apps/backend/vitest.config.ts` | A | B | 7 | 0 |
| `apps/frontend/scripts/sec001-container.mjs` | M | C | 11 | 9 |
| `apps/frontend/scripts/sec001-gallery.mjs` | M | C | 1 | 1 |
| `apps/frontend/tests/catalogue.test.ts` | A | B | 26 | 0 |
| `apps/frontend/tests/fixture-api.mjs` | M | C | 7 | 1 |
| `apps/frontend/tests/gallery.browser.ts` | M | BC | 3 | 6 |
| `apps/frontend/tests/inquiry-a11y.test.ts` | A | AB | 203 | 0 |
| `apps/frontend/tests/media-access.test.ts` | A | C | 91 | 0 |
| `apps/frontend/tests/media.browser.ts` | M | C | 11 | 11 |
| `apps/frontend/tests/media.test.ts` | M | C | 14 | 11 |
| `apps/frontend/tests/site/README.md` | A | BC | 38 | 0 |
| `apps/frontend/tests/site/admin-login-pg.mjs` | A | B | 51 | 0 |
| `apps/frontend/tests/site/admin-login.mjs` | A | B | 39 | 0 |
| `apps/frontend/tests/site/admin.mjs` | A | B | 100 | 0 |
| `apps/frontend/tests/site/brand-member.mjs` | A | B | 61 | 0 |
| `apps/frontend/tests/site/favorites.mjs` | A | B | 56 | 0 |
| `apps/frontend/tests/site/gallery.mjs` | A | BC | 119 | 0 |
| `apps/frontend/tests/site/inquiry-chain.test.mjs` | A | B | 196 | 0 |
| `apps/frontend/tests/site/inquiry-detached.mjs` | A | B | 49 | 0 |
| `apps/frontend/tests/site/inquiry-fixture.mjs` | A | BC | 215 | 0 |
| `apps/frontend/tests/site/inquiry.mjs` | A | B | 132 | 0 |
| `apps/frontend/tests/site/media-approval.mjs` | A | B | 24 | 0 |
| `apps/frontend/tests/site/media-http.mjs` | A | C | 63 | 0 |
| `apps/frontend/tests/site/media-live.mjs` | A | C | 171 | 0 |
| `apps/frontend/tests/site/media-load.mjs` | A | C | 92 | 0 |
| `apps/frontend/tests/site/media-probe.mjs` | A | C | 104 | 0 |
| `apps/frontend/tests/site/media-rsc.mjs` | A | C | 24 | 0 |
| `apps/frontend/tests/site/media-withdrawal.mjs` | A | C | 156 | 0 |
| `apps/frontend/tests/site/next-local.mjs` | A | B | 18 | 0 |
| `apps/frontend/tests/site/notification.test.mjs` | A | B | 143 | 0 |
| `apps/frontend/tests/site/reconciliation.test.mjs` | A | B | 37 | 0 |
| `apps/frontend/tests/site/regression.mjs` | A | B | 64 | 0 |
| `apps/frontend/tests/site/run.mjs` | A | BC | 165 | 0 |
| `apps/frontend/tests/site/synthetic-media.mjs` | A | C | 56 | 0 |
| `apps/frontend/tests/site/work-detail.mjs` | A | B | 19 | 0 |
| `apps/frontend/tests/site/work-visibility.mjs` | A | B | 44 | 0 |
| `apps/frontend/tests/work-metadata.test.ts` | A | A | 82 | 0 |
| `apps/frontend/tests/work-presentation.test.ts` | A | B | 94 | 0 |
| `apps/frontend/tests/work-thumbnail.test.ts` | A | BC | 61 | 0 |
| `apps/frontend/tsconfig.test.json` | A | A | 6 | 0 |

## V12　映像、依賴與啟動包裝（6 檔）

| 檔案 | 異動 | 涉及段 | 新增 | 移除 |
| --- | --- | --- | ---: | ---: |
| `.dockerignore` | M | C | 4 | 0 |
| `apps/backend/package.json` | M | C | 1 | 1 |
| `apps/frontend/Dockerfile` | M | C | 3 | 2 |
| `apps/frontend/next.config.ts` | M | C | 2 | 0 |
| `apps/frontend/package.json` | M | AC | 12 | 1 |
| `pnpm-lock.yaml` | M | A | 374 | 2 |

## V13　規範、研究、設計稿與交付證據（72 檔）

| 檔案 | 異動 | 涉及段 | 新增 | 移除 |
| --- | --- | --- | ---: | ---: |
| `.github/pull_request_template.md` | M | A | 23 | 22 |
| `.hub/demo-1218/README.md` | A | B | 52 | 0 |
| `.hub/test-reliability-01/report.md` | A | C | 43 | 0 |
| `docs/ARCHITECTURE.md` | M | B | 1 | 1 |
| `docs/ai-bus/FOR-CLOUD-CLAUDE.md` | M | A | 15 | 9 |
| `docs/ai-bus/README.md` | M | A | 20 | 15 |
| `docs/ai-bus/messages/0006-claude-relay-cloud-rnd-design-001-report.md` | A | A | 46 | 0 |
| `docs/rnd/RND-DESIGN-001-errata.md` | A | A | 50 | 0 |
| `docs/rnd/RND-DESIGN-001-report.md` | A | A | 351 | 0 |
| `docs/rnd/RND-DESIGN-001.md` | A | A | 40 | 0 |
| `docs/site/brand-confirmation.md` | A | B | 48 | 0 |
| `docs/site/independent-review.md` | A | B | 316 | 0 |
| `docs/site/inquiry-compatibility.md` | A | B | 27 | 0 |
| `docs/site/inquiry-data-contract.md` | A | B | 31 | 0 |
| `docs/site/inquiry-operations.md` | A | B | 38 | 0 |
| `docs/site/inquiry-pg-acceptance.md` | A | B | 108 | 0 |
| `docs/site/migration-forward-fix.md` | A | C | 95 | 0 |
| `docs/site/release-hardening-01-verify.md` | A | C | 57 | 0 |
| `docs/site/release-hardening-01.md` | A | C | 95 | 0 |
| `docs/site/release-hardening-02-callers.md` | A | C | 26 | 0 |
| `docs/site/release-hardening-02-media.md` | A | C | 62 | 0 |
| `docs/site/release-hardening-02-performance.md` | A | C | 39 | 0 |
| `docs/site/release-hardening-02-platform.md` | A | C | 62 | 0 |
| `docs/site/release-hardening-02-verify.md` | A | C | 39 | 0 |
| `docs/site/release-hardening-02.md` | A | C | 56 | 0 |
| `docs/site/release-hardening-03.md` | A | C | 117 | 0 |
| `docs/site/release-readiness-review.md` | A | C | 117 | 0 |
| `docs/site/release-static-inventory.md` | A | C | 29 | 0 |
| `docs/site/review-package.md` | A | B | 49 | 0 |
| `docs/site/rh03-activate.patch` | A | C | 72 | 0 |
| `docs/site/round-7-design/critic.md` | A | C | 291 | 0 |
| `docs/site/round-7-design/editor.md` | A | C | 271 | 0 |
| `docs/site/round-7-design/mock/README.md` | A | C | 38 | 0 |
| `docs/site/round-7-design/mock/about.html` | A | C | 1 | 0 |
| `docs/site/round-7-design/mock/build.mjs` | A | C | 19 | 0 |
| `docs/site/round-7-design/mock/capture.mjs` | A | C | 39 | 0 |
| `docs/site/round-7-design/mock/evidence.json` | A | C | 3494 | 0 |
| `docs/site/round-7-design/mock/home.html` | A | C | 1 | 0 |
| `docs/site/round-7-design/mock/index.html` | A | C | 1 | 0 |
| `docs/site/round-7-design/mock/prototype.css` | A | C | 5 | 0 |
| `docs/site/round-7-design/mock/prototype.js` | A | C | 27 | 0 |
| `docs/site/round-7-design/mock/screens/INDEX.md` | A | C | 27 | 0 |
| `docs/site/round-7-design/mock/screens/about-1440-full.png` | A | C | – | – |
| `docs/site/round-7-design/mock/screens/about-1440.png` | A | C | – | – |
| `docs/site/round-7-design/mock/screens/about-390-full.png` | A | C | – | – |
| `docs/site/round-7-design/mock/screens/about-390.png` | A | C | – | – |
| `docs/site/round-7-design/mock/screens/home-1440-t0.png` | A | C | – | – |
| `docs/site/round-7-design/mock/screens/home-1440-t3.png` | A | C | – | – |
| `docs/site/round-7-design/mock/screens/home-1440.png` | A | C | – | – |
| `docs/site/round-7-design/mock/screens/home-390-t0.png` | A | C | – | – |
| `docs/site/round-7-design/mock/screens/home-390-t3.png` | A | C | – | – |
| `docs/site/round-7-design/mock/screens/home-390.png` | A | C | – | – |
| `docs/site/round-7-design/mock/screens/states-1440.png` | A | C | – | – |
| `docs/site/round-7-design/mock/screens/states-390.png` | A | C | – | – |
| `docs/site/round-7-design/mock/screens/work-1440-full.png` | A | C | – | – |
| `docs/site/round-7-design/mock/screens/work-1440.png` | A | C | – | – |
| `docs/site/round-7-design/mock/screens/work-390-full.png` | A | C | – | – |
| `docs/site/round-7-design/mock/screens/work-390.png` | A | C | – | – |
| `docs/site/round-7-design/mock/screens/works-1440.png` | A | C | – | – |
| `docs/site/round-7-design/mock/screens/works-390.png` | A | C | – | – |
| `docs/site/round-7-design/mock/states.html` | A | C | 1 | 0 |
| `docs/site/round-7-design/mock/work.html` | A | C | 1 | 0 |
| `docs/site/round-7-design/mock/works.html` | A | C | 1 | 0 |
| `docs/site/round-7-design/proposal.md` | A | C | 301 | 0 |
| `docs/site/round-7-impl-score/claude-verify.md` | A | C | 57 | 0 |
| `docs/site/round-7-impl-score/critic-r1.md` | A | C | 84 | 0 |
| `docs/site/round-7-impl-score/critic.md` | A | C | 81 | 0 |
| `docs/site/round-7-impl-score/editor-r1.md` | A | C | 109 | 0 |
| `docs/site/round-7-impl-score/editor.md` | A | C | 89 | 0 |
| `docs/site/round-7-impl.md` | A | C | 27 | 0 |
| `docs/site/s-level-contracts.md` | A | B | 267 | 0 |
| `docs/site/work-media-inventory.md` | A | B | 40 | 0 |
