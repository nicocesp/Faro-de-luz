-- FARO DE LUZ | WARCES | PostgreSQL 17 | MER físico v0.2
-- Migración inicial; no ejecutar sobre datos existentes.
BEGIN;

CREATE TYPE "role_code" AS ENUM ('OWNER', 'ADMIN', 'EDITOR');
CREATE TYPE "user_status" AS ENUM ('INVITED', 'ACTIVE', 'DISABLED');
CREATE TYPE "permission_effect" AS ENUM ('ALLOW', 'DENY');
CREATE TYPE "access_token_kind" AS ENUM ('INVITATION', 'RECOVERY');
CREATE TYPE "audit_origin" AS ENUM ('USER', 'SYSTEM');
CREATE TYPE "content_kind" AS ENUM ('PROFILE', 'PAGE', 'NEWS', 'SERMON', 'EVENT', 'RECURRING_SERVICE', 'SPECIAL_SERVICE', 'SERVICE_EXCEPTION', 'THEME');
CREATE TYPE "content_stage" AS ENUM ('DRAFT', 'PUBLISHED');
CREATE TYPE "review_state" AS ENUM ('NOT_REQUESTED', 'IN_REVIEW', 'APPROVED', 'RETURNED');
CREATE TYPE "social_platform" AS ENUM ('FACEBOOK', 'INSTAGRAM', 'YOUTUBE', 'TIKTOK', 'X');
CREATE TYPE "business_status" AS ENUM ('ACTIVE', 'CANCELLED');
CREATE TYPE "exception_operation" AS ENUM ('RESCHEDULE', 'CANCEL');

CREATE TABLE "roles" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "code" "role_code" NOT NULL,
  "name" varchar(150) NOT NULL,
  CONSTRAINT "roles_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "permissions" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "code" varchar(120) NOT NULL,
  "description" text NOT NULL,
  "delegable" boolean NOT NULL DEFAULT false,
  CONSTRAINT "permissions_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "role_permissions" (
  "role_id" uuid NOT NULL,
  "permission_id" uuid NOT NULL,
  CONSTRAINT "role_permissions_pkey" PRIMARY KEY ("role_id", "permission_id")
);

CREATE TABLE "users" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "role_id" uuid NOT NULL,
  "email" varchar(254) NOT NULL,
  "display_name" varchar(120) NOT NULL,
  "password_hash" text,
  "status" "user_status" NOT NULL DEFAULT 'INVITED',
  "created_at" timestamptz(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" timestamptz(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "users_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "users_email_normalized_ck" CHECK (email = lower(btrim(email)) AND email <> ''),
  CONSTRAINT "users_active_password_ck" CHECK (status <> 'ACTIVE' OR (password_hash IS NOT NULL AND length(password_hash) > 0))
);

CREATE TABLE "user_permission_overrides" (
  "user_id" uuid NOT NULL,
  "permission_id" uuid NOT NULL,
  "effect" "permission_effect" NOT NULL,
  "assigned_by" uuid NOT NULL,
  "assigned_at" timestamptz(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "user_permission_overrides_pkey" PRIMARY KEY ("user_id", "permission_id")
);

CREATE TABLE "sessions" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "user_id" uuid NOT NULL,
  "token_hash" varchar(64) NOT NULL,
  "created_at" timestamptz(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "expires_at" timestamptz(3) NOT NULL,
  "revoked_at" timestamptz(3),
  CONSTRAINT "sessions_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "sessions_hash_ck" CHECK (token_hash ~ '^[0-9a-f]{64}$'),
  CONSTRAINT "sessions_expiry_ck" CHECK (expires_at > created_at),
  CONSTRAINT "sessions_revocation_ck" CHECK (revoked_at IS NULL OR revoked_at >= created_at)
);

CREATE TABLE "access_tokens" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "user_id" uuid NOT NULL,
  "issued_by" uuid,
  "kind" "access_token_kind" NOT NULL,
  "token_hash" varchar(64) NOT NULL,
  "created_at" timestamptz(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "expires_at" timestamptz(3) NOT NULL,
  "consumed_at" timestamptz(3),
  "revoked_at" timestamptz(3),
  CONSTRAINT "access_tokens_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "access_tokens_hash_ck" CHECK (token_hash ~ '^[0-9a-f]{64}$'),
  CONSTRAINT "access_tokens_expiry_ck" CHECK (expires_at > created_at),
  CONSTRAINT "access_tokens_issuer_ck" CHECK (kind <> 'INVITATION' OR issued_by IS NOT NULL),
  CONSTRAINT "access_tokens_terminal_ck" CHECK (NOT (consumed_at IS NOT NULL AND revoked_at IS NOT NULL)),
  CONSTRAINT "access_tokens_consumed_time_ck" CHECK (consumed_at IS NULL OR (consumed_at >= created_at AND consumed_at < expires_at)),
  CONSTRAINT "access_tokens_revocation_ck" CHECK (revoked_at IS NULL OR revoked_at >= created_at)
);

CREATE TABLE "audit_logs" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "actor_id" uuid,
  "origin" "audit_origin" NOT NULL,
  "action" varchar(80) NOT NULL,
  "target_type" varchar(80) NOT NULL,
  "target_id" varchar(180),
  "occurred_at" timestamptz(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "details" jsonb,
  CONSTRAINT "audit_logs_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "audit_logs_actor_ck" CHECK (((origin = 'USER' AND actor_id IS NOT NULL) OR (origin = 'SYSTEM' AND actor_id IS NULL))),
  CONSTRAINT "audit_logs_details_json_ck" CHECK (details IS NULL OR jsonb_typeof(details) = 'object')
);

CREATE TABLE "content_items" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "kind" "content_kind" NOT NULL,
  "route_key" varchar(160),
  "created_at" timestamptz(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "archived_at" timestamptz(3),
  CONSTRAINT "content_items_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "content_items_route_kind_ck" CHECK (CASE kind
 WHEN 'PROFILE' THEN route_key IS NOT NULL AND route_key = 'profile'
 WHEN 'THEME' THEN route_key IS NOT NULL AND route_key = 'theme'
 WHEN 'PAGE' THEN route_key IS NOT NULL AND route_key IN ('home','church','new')
 WHEN 'NEWS' THEN route_key IS NOT NULL
 WHEN 'SERMON' THEN route_key IS NOT NULL
 WHEN 'EVENT' THEN route_key IS NOT NULL
 ELSE route_key IS NULL
 END),
  CONSTRAINT "content_items_route_format_ck" CHECK (route_key IS NULL OR route_key ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  CONSTRAINT "content_items_archive_time_ck" CHECK (archived_at IS NULL OR archived_at >= created_at)
);

CREATE TABLE "content_editions" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "content_id" uuid NOT NULL,
  "stage" "content_stage" NOT NULL DEFAULT 'DRAFT',
  "revision" integer NOT NULL DEFAULT 1,
  "review_state" "review_state" DEFAULT 'NOT_REQUESTED',
  "created_by" uuid NOT NULL,
  "updated_by" uuid NOT NULL,
  "approved_by" uuid,
  "approved_revision" integer,
  "approved_at" timestamptz(3),
  "created_at" timestamptz(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" timestamptz(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "published_by" uuid,
  "published_at" timestamptz(3),
  CONSTRAINT "content_editions_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "content_editions_revision_ck" CHECK (revision >= 1),
  CONSTRAINT "content_editions_stage_metadata_ck" CHECK ((stage = 'DRAFT' AND review_state IS NOT NULL AND published_by IS NULL AND published_at IS NULL)
 OR (stage = 'PUBLISHED' AND review_state IS NULL AND published_by IS NOT NULL AND published_at IS NOT NULL)),
  CONSTRAINT "content_editions_approval_metadata_ck" CHECK (CASE WHEN review_state = 'APPROVED'
 THEN approved_by IS NOT NULL AND approved_revision IS NOT NULL AND approved_revision = revision AND approved_at IS NOT NULL
 ELSE approved_by IS NULL AND approved_revision IS NULL AND approved_at IS NULL END),
  CONSTRAINT "content_editions_times_ck" CHECK (updated_at >= created_at AND (approved_at IS NULL OR approved_at >= created_at) AND (published_at IS NULL OR published_at >= created_at))
);

CREATE TABLE "media_assets" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "uploaded_by" uuid NOT NULL,
  "storage_key" varchar(512) NOT NULL,
  "original_name" varchar(255) NOT NULL,
  "mime_type" varchar(80) NOT NULL,
  "size_bytes" integer NOT NULL,
  "width_px" integer NOT NULL,
  "height_px" integer NOT NULL,
  "created_at" timestamptz(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "media_assets_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "media_assets_dimensions_ck" CHECK (size_bytes > 0 AND width_px > 0 AND height_px > 0)
);

CREATE TABLE "edition_images" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "edition_id" uuid NOT NULL,
  "asset_id" uuid NOT NULL,
  "slot" varchar(120) NOT NULL,
  "position" integer NOT NULL DEFAULT 0,
  "alt_text" varchar(500),
  "is_decorative" boolean NOT NULL DEFAULT false,
  CONSTRAINT "edition_images_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "edition_images_position_ck" CHECK (position >= 0 AND (slot NOT IN ('cover','logo','hero') OR position=0)),
  CONSTRAINT "edition_images_decorative_alt_ck" CHECK (NOT is_decorative OR alt_text IS NULL OR alt_text = '')
);

CREATE TABLE "church_profile_editions" (
  "edition_id" uuid NOT NULL,
  "church_name" varchar(150),
  "address" text,
  "map_url" varchar(2048),
  "public_phone" varchar(32),
  "whatsapp_number" varchar(32),
  "public_email" varchar(254),
  CONSTRAINT "church_profile_editions_pkey" PRIMARY KEY ("edition_id")
);

CREATE TABLE "profile_social_links" (
  "edition_id" uuid NOT NULL,
  "platform" "social_platform" NOT NULL,
  "url" varchar(2048) NOT NULL,
  CONSTRAINT "profile_social_links_pkey" PRIMARY KEY ("edition_id", "platform")
);

CREATE TABLE "page_editions" (
  "edition_id" uuid NOT NULL,
  "title" varchar(200),
  CONSTRAINT "page_editions_pkey" PRIMARY KEY ("edition_id")
);

CREATE TABLE "page_section_editions" (
  "edition_id" uuid NOT NULL,
  "section_key" varchar(80) NOT NULL,
  "heading" varchar(200),
  "body" text,
  CONSTRAINT "page_section_editions_pkey" PRIMARY KEY ("edition_id", "section_key")
);

CREATE TABLE "news_editions" (
  "edition_id" uuid NOT NULL,
  "title" varchar(200),
  "body" jsonb,
  "news_date" date,
  CONSTRAINT "news_editions_pkey" PRIMARY KEY ("edition_id"),
  CONSTRAINT "news_editions_body_json_ck" CHECK (body IS NULL OR (jsonb_typeof(body) = 'object' AND (body->>'type') IS NOT NULL AND body->>'type' = 'doc'))
);

CREATE TABLE "youtube_channels" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "channel_key" varchar(64) NOT NULL,
  "author_url" varchar(2048) NOT NULL,
  "name" varchar(150) NOT NULL,
  "is_enabled" boolean NOT NULL DEFAULT true,
  CONSTRAINT "youtube_channels_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "youtube_channels_channel_key_ck" CHECK (channel_key ~ '^UC[A-Za-z0-9_-]{22}$')
);

CREATE TABLE "sermon_editions" (
  "edition_id" uuid NOT NULL,
  "title" varchar(200),
  "sermon_date" date,
  "description" jsonb,
  "preacher_name" varchar(150),
  "youtube_video_key" varchar(11),
  "channel_id" uuid,
  CONSTRAINT "sermon_editions_pkey" PRIMARY KEY ("edition_id"),
  CONSTRAINT "sermon_editions_description_json_ck" CHECK (description IS NULL OR (jsonb_typeof(description) = 'object' AND (description->>'type') IS NOT NULL AND description->>'type' = 'doc')),
  CONSTRAINT "sermon_editions_video_key_ck" CHECK (youtube_video_key IS NULL OR youtube_video_key ~ '^[A-Za-z0-9_-]{11}$')
);

CREATE TABLE "theme_editions" (
  "edition_id" uuid NOT NULL,
  "primary_color" varchar(7),
  "secondary_color" varchar(7),
  "accent_color" varchar(7),
  "background_color" varchar(7),
  "text_color" varchar(7),
  CONSTRAINT "theme_editions_pkey" PRIMARY KEY ("edition_id"),
  CONSTRAINT "theme_editions_primary_color_ck" CHECK (primary_color IS NULL OR primary_color ~ '^#[0-9A-Fa-f]{6}$'),
  CONSTRAINT "theme_editions_secondary_color_ck" CHECK (secondary_color IS NULL OR secondary_color ~ '^#[0-9A-Fa-f]{6}$'),
  CONSTRAINT "theme_editions_accent_color_ck" CHECK (accent_color IS NULL OR accent_color ~ '^#[0-9A-Fa-f]{6}$'),
  CONSTRAINT "theme_editions_background_color_ck" CHECK (background_color IS NULL OR background_color ~ '^#[0-9A-Fa-f]{6}$'),
  CONSTRAINT "theme_editions_text_color_ck" CHECK (text_color IS NULL OR text_color ~ '^#[0-9A-Fa-f]{6}$')
);

CREATE TABLE "event_editions" (
  "edition_id" uuid NOT NULL,
  "title" varchar(200),
  "description" jsonb,
  "starts_at" timestamptz(3),
  "ends_at" timestamptz(3),
  "location" varchar(200),
  "business_status" "business_status" NOT NULL DEFAULT 'ACTIVE',
  CONSTRAINT "event_editions_pkey" PRIMARY KEY ("edition_id"),
  CONSTRAINT "event_editions_description_json_ck" CHECK (description IS NULL OR (jsonb_typeof(description) = 'object' AND (description->>'type') IS NOT NULL AND description->>'type' = 'doc')),
  CONSTRAINT "event_editions_time_range_ck" CHECK (starts_at IS NULL OR ends_at IS NULL OR ends_at > starts_at)
);

CREATE TABLE "recurring_service_editions" (
  "edition_id" uuid NOT NULL,
  "name" varchar(150),
  "description" text,
  "weekday" smallint,
  "start_time" time(0),
  "end_time" time(0),
  "end_day_offset" smallint,
  "valid_from" date,
  "valid_until" date,
  CONSTRAINT "recurring_service_editions_pkey" PRIMARY KEY ("edition_id"),
  CONSTRAINT "recurring_service_editions_weekday_ck" CHECK (weekday IS NULL OR weekday BETWEEN 1 AND 7),
  CONSTRAINT "recurring_service_editions_offset_ck" CHECK (end_day_offset IS NULL OR end_day_offset IN (0,1)),
  CONSTRAINT "recurring_service_editions_end_fields_ck" CHECK ((end_time IS NULL AND end_day_offset IS NULL) OR (end_time IS NOT NULL AND end_day_offset IS NOT NULL)),
  CONSTRAINT "recurring_service_editions_time_range_ck" CHECK (start_time IS NULL OR end_time IS NULL OR end_day_offset = 1 OR end_time > start_time),
  CONSTRAINT "recurring_service_editions_dates_ck" CHECK (valid_from IS NULL OR valid_until IS NULL OR valid_until >= valid_from)
);

CREATE TABLE "special_service_editions" (
  "edition_id" uuid NOT NULL,
  "name" varchar(150),
  "description" text,
  "starts_at" timestamptz(3),
  "ends_at" timestamptz(3),
  "business_status" "business_status" NOT NULL DEFAULT 'ACTIVE',
  CONSTRAINT "special_service_editions_pkey" PRIMARY KEY ("edition_id"),
  CONSTRAINT "special_service_editions_time_range_ck" CHECK (starts_at IS NULL OR ends_at IS NULL OR ends_at > starts_at)
);

CREATE TABLE "service_exception_keys" (
  "content_id" uuid NOT NULL,
  "series_id" uuid NOT NULL,
  "original_date" date NOT NULL,
  CONSTRAINT "service_exception_keys_pkey" PRIMARY KEY ("content_id")
);

CREATE TABLE "service_exception_editions" (
  "edition_id" uuid NOT NULL,
  "operation" "exception_operation" NOT NULL,
  "new_starts_at" timestamptz(3),
  "new_ends_at" timestamptz(3),
  "reason" varchar(300),
  CONSTRAINT "service_exception_editions_pkey" PRIMARY KEY ("edition_id"),
  CONSTRAINT "service_exception_editions_cancel_dates_ck" CHECK (operation <> 'CANCEL' OR (new_starts_at IS NULL AND new_ends_at IS NULL)),
  CONSTRAINT "service_exception_editions_time_range_ck" CHECK (new_starts_at IS NULL OR new_ends_at IS NULL OR new_ends_at > new_starts_at)
);

CREATE UNIQUE INDEX "roles_code_key" ON "roles" ("code");
CREATE UNIQUE INDEX "permissions_code_key" ON "permissions" ("code");
CREATE UNIQUE INDEX "users_email_key" ON "users" ("email");
CREATE UNIQUE INDEX "sessions_token_hash_key" ON "sessions" ("token_hash");
CREATE UNIQUE INDEX "access_tokens_token_hash_key" ON "access_tokens" ("token_hash");
CREATE UNIQUE INDEX "media_assets_storage_key_key" ON "media_assets" ("storage_key");
CREATE UNIQUE INDEX "youtube_channels_channel_key_key" ON "youtube_channels" ("channel_key");
CREATE UNIQUE INDEX "youtube_channels_author_url_key" ON "youtube_channels" ("author_url");
CREATE UNIQUE INDEX "content_items_kind_route_key_key" ON "content_items" ("kind", "route_key");
CREATE UNIQUE INDEX "content_editions_content_id_stage_key" ON "content_editions" ("content_id", "stage");
CREATE UNIQUE INDEX "edition_images_edition_id_slot_position_key" ON "edition_images" ("edition_id", "slot", "position");
CREATE UNIQUE INDEX "service_exception_keys_series_id_original_date_key" ON "service_exception_keys" ("series_id", "original_date");
CREATE INDEX "content_items_kind_archived_at_idx" ON "content_items" ("kind", "archived_at");
CREATE INDEX "content_editions_stage_published_at_idx" ON "content_editions" ("stage", "published_at");
CREATE INDEX "content_editions_created_by_idx" ON "content_editions" ("created_by");
CREATE INDEX "content_editions_updated_by_idx" ON "content_editions" ("updated_by");
CREATE INDEX "content_editions_approved_by_idx" ON "content_editions" ("approved_by");
CREATE INDEX "content_editions_published_by_idx" ON "content_editions" ("published_by");
CREATE INDEX "news_editions_news_date_idx" ON "news_editions" ("news_date");
CREATE INDEX "sermon_editions_sermon_date_idx" ON "sermon_editions" ("sermon_date");
CREATE INDEX "sermon_editions_channel_id_idx" ON "sermon_editions" ("channel_id");
CREATE INDEX "event_editions_business_status_starts_at_idx" ON "event_editions" ("business_status", "starts_at");
CREATE INDEX "special_service_editions_business_status_starts_at_idx" ON "special_service_editions" ("business_status", "starts_at");
CREATE INDEX "recurring_service_editions_weekday_valid_from_idx" ON "recurring_service_editions" ("weekday", "valid_from");
CREATE INDEX "service_exception_editions_new_starts_at_idx" ON "service_exception_editions" ("new_starts_at");
CREATE INDEX "access_tokens_user_id_kind_expires_at_idx" ON "access_tokens" ("user_id", "kind", "expires_at");
CREATE INDEX "access_tokens_issued_by_idx" ON "access_tokens" ("issued_by");
CREATE INDEX "sessions_user_id_revoked_at_expires_at_idx" ON "sessions" ("user_id", "revoked_at", "expires_at");
CREATE INDEX "audit_logs_occurred_at_idx" ON "audit_logs" ("occurred_at");
CREATE INDEX "audit_logs_target_type_target_id_occurred_at_idx" ON "audit_logs" ("target_type", "target_id", "occurred_at");
CREATE INDEX "audit_logs_actor_id_idx" ON "audit_logs" ("actor_id");
CREATE INDEX "role_permissions_permission_id_idx" ON "role_permissions" ("permission_id");
CREATE INDEX "users_role_id_idx" ON "users" ("role_id");
CREATE INDEX "user_permission_overrides_permission_id_idx" ON "user_permission_overrides" ("permission_id");
CREATE INDEX "user_permission_overrides_assigned_by_idx" ON "user_permission_overrides" ("assigned_by");
CREATE INDEX "media_assets_uploaded_by_idx" ON "media_assets" ("uploaded_by");
CREATE INDEX "edition_images_asset_id_idx" ON "edition_images" ("asset_id");
-- Bloqueo de doble token abierto; emitir revoca los previos, incluso vencidos.
CREATE UNIQUE INDEX "access_tokens_open_user_kind_key" ON "access_tokens" ("user_id","kind") WHERE "consumed_at" IS NULL AND "revoked_at" IS NULL;

ALTER TABLE "role_permissions" ADD CONSTRAINT "role_permissions_role_id_fkey" FOREIGN KEY ("role_id") REFERENCES "roles"("id") ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE "role_permissions" ADD CONSTRAINT "role_permissions_permission_id_fkey" FOREIGN KEY ("permission_id") REFERENCES "permissions"("id") ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE "users" ADD CONSTRAINT "users_role_id_fkey" FOREIGN KEY ("role_id") REFERENCES "roles"("id") ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE "user_permission_overrides" ADD CONSTRAINT "user_permission_overrides_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE "user_permission_overrides" ADD CONSTRAINT "user_permission_overrides_permission_id_fkey" FOREIGN KEY ("permission_id") REFERENCES "permissions"("id") ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE "user_permission_overrides" ADD CONSTRAINT "user_permission_overrides_assigned_by_fkey" FOREIGN KEY ("assigned_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE "sessions" ADD CONSTRAINT "sessions_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE "access_tokens" ADD CONSTRAINT "access_tokens_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE "access_tokens" ADD CONSTRAINT "access_tokens_issued_by_fkey" FOREIGN KEY ("issued_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE "audit_logs" ADD CONSTRAINT "audit_logs_actor_id_fkey" FOREIGN KEY ("actor_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE "content_editions" ADD CONSTRAINT "content_editions_content_id_fkey" FOREIGN KEY ("content_id") REFERENCES "content_items"("id") ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE "content_editions" ADD CONSTRAINT "content_editions_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE "content_editions" ADD CONSTRAINT "content_editions_updated_by_fkey" FOREIGN KEY ("updated_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE "content_editions" ADD CONSTRAINT "content_editions_approved_by_fkey" FOREIGN KEY ("approved_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE "content_editions" ADD CONSTRAINT "content_editions_published_by_fkey" FOREIGN KEY ("published_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE "media_assets" ADD CONSTRAINT "media_assets_uploaded_by_fkey" FOREIGN KEY ("uploaded_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE "edition_images" ADD CONSTRAINT "edition_images_edition_id_fkey" FOREIGN KEY ("edition_id") REFERENCES "content_editions"("id") ON DELETE CASCADE ON UPDATE NO ACTION;
ALTER TABLE "edition_images" ADD CONSTRAINT "edition_images_asset_id_fkey" FOREIGN KEY ("asset_id") REFERENCES "media_assets"("id") ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE "church_profile_editions" ADD CONSTRAINT "church_profile_editions_edition_id_fkey" FOREIGN KEY ("edition_id") REFERENCES "content_editions"("id") ON DELETE CASCADE ON UPDATE NO ACTION;
ALTER TABLE "profile_social_links" ADD CONSTRAINT "profile_social_links_edition_id_fkey" FOREIGN KEY ("edition_id") REFERENCES "church_profile_editions"("edition_id") ON DELETE CASCADE ON UPDATE NO ACTION;
ALTER TABLE "page_editions" ADD CONSTRAINT "page_editions_edition_id_fkey" FOREIGN KEY ("edition_id") REFERENCES "content_editions"("id") ON DELETE CASCADE ON UPDATE NO ACTION;
ALTER TABLE "page_section_editions" ADD CONSTRAINT "page_section_editions_edition_id_fkey" FOREIGN KEY ("edition_id") REFERENCES "page_editions"("edition_id") ON DELETE CASCADE ON UPDATE NO ACTION;
ALTER TABLE "news_editions" ADD CONSTRAINT "news_editions_edition_id_fkey" FOREIGN KEY ("edition_id") REFERENCES "content_editions"("id") ON DELETE CASCADE ON UPDATE NO ACTION;
ALTER TABLE "sermon_editions" ADD CONSTRAINT "sermon_editions_edition_id_fkey" FOREIGN KEY ("edition_id") REFERENCES "content_editions"("id") ON DELETE CASCADE ON UPDATE NO ACTION;
ALTER TABLE "sermon_editions" ADD CONSTRAINT "sermon_editions_channel_id_fkey" FOREIGN KEY ("channel_id") REFERENCES "youtube_channels"("id") ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE "theme_editions" ADD CONSTRAINT "theme_editions_edition_id_fkey" FOREIGN KEY ("edition_id") REFERENCES "content_editions"("id") ON DELETE CASCADE ON UPDATE NO ACTION;
ALTER TABLE "event_editions" ADD CONSTRAINT "event_editions_edition_id_fkey" FOREIGN KEY ("edition_id") REFERENCES "content_editions"("id") ON DELETE CASCADE ON UPDATE NO ACTION;
ALTER TABLE "recurring_service_editions" ADD CONSTRAINT "recurring_service_editions_edition_id_fkey" FOREIGN KEY ("edition_id") REFERENCES "content_editions"("id") ON DELETE CASCADE ON UPDATE NO ACTION;
ALTER TABLE "special_service_editions" ADD CONSTRAINT "special_service_editions_edition_id_fkey" FOREIGN KEY ("edition_id") REFERENCES "content_editions"("id") ON DELETE CASCADE ON UPDATE NO ACTION;
ALTER TABLE "service_exception_keys" ADD CONSTRAINT "service_exception_keys_content_id_fkey" FOREIGN KEY ("content_id") REFERENCES "content_items"("id") ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE "service_exception_keys" ADD CONSTRAINT "service_exception_keys_series_id_fkey" FOREIGN KEY ("series_id") REFERENCES "content_items"("id") ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE "service_exception_editions" ADD CONSTRAINT "service_exception_editions_edition_id_fkey" FOREIGN KEY ("edition_id") REFERENCES "content_editions"("id") ON DELETE CASCADE ON UPDATE NO ACTION;

COMMIT;
