-- AP-R23: replay after 20260428093949_init. For an existing database,
-- reconcile the baseline first (docs/site/migration-forward-fix.md).
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL row_security = off;

-- Refuse an existing or mixed application schema before deleting anything.
DO $guard$
BEGIN
    IF current_schema() IS DISTINCT FROM 'public'
       OR to_regnamespace('ap_r23_legacy') IS NOT NULL OR (
        SELECT array_agg(relname::text ORDER BY relname COLLATE "C") FROM pg_catalog.pg_class
        WHERE relnamespace = 'public'::regnamespace
          AND relkind IN ('r', 'p', 'f')
          AND relname <> '_prisma_migrations'
    ) IS DISTINCT FROM ARRAY[
        'inquiries', 'orders', 'outbox_events', 'product_public_views',
        'products', 'snapshot_metadata', 'snapshot_sequences'
    ] THEN
        RAISE EXCEPTION 'AP-R23: expected public init tables only; review baseline';
    END IF;
END;
$guard$;

SET LOCAL search_path = public, pg_temp;
-- Hold the locks through COMMIT so no row can appear after the empty checks.
LOCK TABLE "products", "snapshot_metadata", "product_public_views", "inquiries"
    IN ACCESS EXCLUSIVE MODE;

DO $guard$
BEGIN
    IF EXISTS (SELECT FROM "products")
        OR EXISTS (SELECT FROM "snapshot_metadata")
        OR EXISTS (SELECT FROM "product_public_views") THEN
        -- No approved mapping for hidden prices, old assets or snapshot history.
        -- Move the original relations as a unit: rows, keys, indexes and FK survive.
        CREATE SCHEMA ap_r23_legacy;
        REVOKE ALL ON SCHEMA ap_r23_legacy FROM PUBLIC;
        ALTER TABLE public.products SET SCHEMA ap_r23_legacy;
        ALTER TABLE public.snapshot_metadata SET SCHEMA ap_r23_legacy;
        ALTER TABLE public.product_public_views SET SCHEMA ap_r23_legacy;
        ALTER TYPE public."PriceType" SET SCHEMA ap_r23_legacy;
    ELSE
        -- Empty replay leaves no archive. Never cascade into unknown dependencies.
        DROP TABLE public.product_public_views;
        DROP TABLE public.snapshot_metadata;
        DROP TABLE public.products;
        DROP TYPE public."PriceType";
    END IF;
END;
$guard$;

-- Creating a replacement enum avoids using uncommitted ALTER TYPE ADD VALUE labels.
ALTER TABLE "inquiries" ALTER COLUMN "status" DROP DEFAULT;
ALTER TYPE "InquiryStatus" RENAME TO "InquiryStatus_init";

-- CreateEnum
CREATE TYPE "PriceType" AS ENUM ('fixed', 'range', 'inquiry');

-- CreateEnum
CREATE TYPE "WorkPriceType" AS ENUM ('fixed', 'range', 'inquiry');

-- CreateEnum
CREATE TYPE "WorkStatus" AS ENUM ('draft', 'published', 'archived');

-- CreateEnum
CREATE TYPE "InquiryType" AS ENUM ('artwork', 'custom', 'appointment', 'corporate', 'international');

-- CreateEnum
CREATE TYPE "InquiryStatus" AS ENUM ('new', 'pending', 'replied', 'contacted', 'negotiating', 'completed', 'closed');

-- CreateTable
CREATE TABLE "products" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "description" TEXT,
    "priceType" "PriceType" NOT NULL DEFAULT 'inquiry',
    "price" DECIMAL(12,2),
    "priceMin" DECIMAL(12,2),
    "priceMax" DECIMAL(12,2),
    "currency" TEXT NOT NULL DEFAULT 'TWD',
    "imageUrl" TEXT,
    "isAvailable" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "products_pkey" PRIMARY KEY ("id")
);

-- Retain existing status values and JSON. Only future inserts default to 'new'.
ALTER TABLE "inquiries"
    ALTER COLUMN "status" TYPE "InquiryStatus" USING ("status"::text::"InquiryStatus"),
    ALTER COLUMN "products" DROP DEFAULT,
    ALTER COLUMN "products" DROP NOT NULL,
    ADD COLUMN "lineId" TEXT,
    ADD COLUMN "whatsapp" TEXT,
    ADD COLUMN "country" TEXT,
    ADD COLUMN "inquiryType" "InquiryType" NOT NULL DEFAULT 'artwork',
    ADD COLUMN "workId" TEXT,
    ADD COLUMN "budgetRange" TEXT,
    ADD COLUMN "purpose" TEXT,
    ADD COLUMN "needsShipping" BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN "contactPreference" TEXT,
    ADD COLUMN "adminNote" TEXT;
ALTER TABLE "inquiries" ALTER COLUMN "status" SET DEFAULT 'new';
DROP TYPE "InquiryStatus_init";

-- CreateTable
CREATE TABLE "works" (
    "id" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "titleZh" TEXT NOT NULL,
    "titleEn" TEXT,
    "subtitleZh" TEXT,
    "subtitleEn" TEXT,
    "descriptionZh" TEXT NOT NULL,
    "descriptionEn" TEXT,
    "storyZh" TEXT,
    "storyEn" TEXT,
    "categoryId" TEXT NOT NULL,
    "materials" TEXT[],
    "techniques" TEXT[],
    "dimensions" TEXT,
    "weight" TEXT,
    "year" TEXT,
    "priceType" "WorkPriceType" NOT NULL DEFAULT 'inquiry',
    "price" DECIMAL(12,2),
    "priceMin" DECIMAL(12,2),
    "priceMax" DECIMAL(12,2),
    "currency" TEXT NOT NULL DEFAULT 'TWD',
    "isAvailable" BOOLEAN NOT NULL DEFAULT true,
    "isCustomizable" BOOLEAN NOT NULL DEFAULT false,
    "isFeatured" BOOLEAN NOT NULL DEFAULT false,
    "status" "WorkStatus" NOT NULL DEFAULT 'draft',
    "coverImage" TEXT NOT NULL DEFAULT '',
    "images" JSONB NOT NULL DEFAULT '[]',
    "videoUrl" TEXT,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "seoTitleZh" TEXT,
    "seoTitleEn" TEXT,
    "seoDescriptionZh" TEXT,
    "seoDescriptionEn" TEXT,
    "aiSummaryZh" TEXT,
    "aiSummaryEn" TEXT,
    "aiKnowledgeZh" TEXT,
    "aiKnowledgeEn" TEXT,
    "careInstructionsZh" TEXT,
    "careInstructionsEn" TEXT,
    "inquiryNotesZh" TEXT,
    "inquiryNotesEn" TEXT,
    "viewCount" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "works_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "work_images" (
    "id" TEXT NOT NULL,
    "workId" TEXT NOT NULL,
    "url" TEXT NOT NULL,
    "altZh" TEXT,
    "altEn" TEXT,
    "captionZh" TEXT,
    "captionEn" TEXT,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "work_images_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "categories" (
    "id" TEXT NOT NULL,
    "slugZh" TEXT NOT NULL,
    "slugEn" TEXT NOT NULL,
    "nameZh" TEXT NOT NULL,
    "nameEn" TEXT,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "categories_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "campaigns" (
    "id" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "subtitle" TEXT,
    "ctaText" TEXT,
    "ctaUrl" TEXT,
    "isActive" BOOLEAN NOT NULL DEFAULT false,
    "startDate" TIMESTAMP(3),
    "endDate" TIMESTAMP(3),
    "bgColor" TEXT NOT NULL DEFAULT '#080706',
    "accentColor" TEXT NOT NULL DEFAULT '#C49A5A',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "campaigns_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "members" (
    "id" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "passwordHash" TEXT NOT NULL,
    "name" TEXT,
    "phone" TEXT,
    "isVerified" BOOLEAN NOT NULL DEFAULT false,
    "verifyToken" TEXT,
    "resetToken" TEXT,
    "resetTokenExp" TIMESTAMP(3),
    "lastLoginAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "members_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "favorites" (
    "id" TEXT NOT NULL,
    "memberId" TEXT NOT NULL,
    "workId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "favorites_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "works_slug_key" ON "works"("slug");

-- CreateIndex
CREATE INDEX "works_categoryId_idx" ON "works"("categoryId");

-- CreateIndex
CREATE INDEX "works_status_sortOrder_idx" ON "works"("status", "sortOrder");

-- CreateIndex
CREATE INDEX "works_isFeatured_idx" ON "works"("isFeatured");

-- CreateIndex
CREATE INDEX "work_images_workId_sortOrder_idx" ON "work_images"("workId", "sortOrder");

-- CreateIndex
CREATE UNIQUE INDEX "categories_slugZh_key" ON "categories"("slugZh");

-- CreateIndex
CREATE UNIQUE INDEX "categories_slugEn_key" ON "categories"("slugEn");

-- CreateIndex
CREATE INDEX "inquiries_inquiryType_idx" ON "inquiries"("inquiryType");

-- CreateIndex
CREATE UNIQUE INDEX "members_email_key" ON "members"("email");

-- CreateIndex
CREATE UNIQUE INDEX "favorites_memberId_workId_key" ON "favorites"("memberId", "workId");

-- AddForeignKey
ALTER TABLE "favorites" ADD CONSTRAINT "favorites_memberId_fkey" FOREIGN KEY ("memberId") REFERENCES "members"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "favorites" ADD CONSTRAINT "favorites_workId_fkey" FOREIGN KEY ("workId") REFERENCES "works"("id") ON DELETE CASCADE ON UPDATE CASCADE;

COMMIT;
