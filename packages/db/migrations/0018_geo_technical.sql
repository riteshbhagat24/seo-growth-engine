CREATE TABLE "geo_crawler_uploads" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"website_id" uuid NOT NULL,
	"name" text NOT NULL,
	"simulated" boolean DEFAULT false NOT NULL,
	"format" text DEFAULT '' NOT NULL,
	"lines" integer DEFAULT 0 NOT NULL,
	"requests" integer DEFAULT 0 NOT NULL,
	"ai_requests" integer DEFAULT 0 NOT NULL,
	"search_requests" integer DEFAULT 0 NOT NULL,
	"first_day" date,
	"last_day" date,
	"summary" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_by_user_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "crawls" ADD COLUMN "llms_txt" jsonb;--> statement-breakpoint
ALTER TABLE "geo_crawler_uploads" ADD CONSTRAINT "geo_crawler_uploads_website_fk" FOREIGN KEY ("website_id","organization_id") REFERENCES "public"."websites"("id","organization_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "geo_crawler_uploads_website_idx" ON "geo_crawler_uploads" USING btree ("website_id","created_at");--> statement-breakpoint
-- Same isolation as the other GEO tables (0015): FORCE RLS, tenant isolation, and
-- for app_user only rows whose website is visible in the member's client scope.
ALTER TABLE geo_crawler_uploads ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE geo_crawler_uploads FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON geo_crawler_uploads
  USING (organization_id = app_current_org())
  WITH CHECK (organization_id = app_current_org());
--> statement-breakpoint
CREATE POLICY website_visible ON geo_crawler_uploads AS RESTRICTIVE TO app_user
  USING (EXISTS (SELECT 1 FROM websites w WHERE w.id = geo_crawler_uploads.website_id))
  WITH CHECK (EXISTS (SELECT 1 FROM websites w WHERE w.id = geo_crawler_uploads.website_id));
