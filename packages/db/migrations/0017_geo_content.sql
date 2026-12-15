CREATE TABLE "geo_brand_facts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"website_id" uuid NOT NULL,
	"category" text DEFAULT '' NOT NULL,
	"fact" text NOT NULL,
	"keywords" text[] DEFAULT '{}'::text[] NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "geo_content_checks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"website_id" uuid NOT NULL,
	"title" text DEFAULT '' NOT NULL,
	"prompt_id" uuid,
	"target_prompt" text DEFAULT '' NOT NULL,
	"body" text NOT NULL,
	"word_count" integer DEFAULT 0 NOT NULL,
	"score" integer DEFAULT 0 NOT NULL,
	"results" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"review" jsonb,
	"created_by_user_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "geo_content_checks_score_ck" CHECK (score between 0 and 100)
);
--> statement-breakpoint
CREATE TABLE "geo_content_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"website_id" uuid NOT NULL,
	"title" text NOT NULL,
	"type" text DEFAULT 'article' NOT NULL,
	"status" text DEFAULT 'idea' NOT NULL,
	"due_date" date,
	"prompt_id" uuid,
	"target_site" text DEFAULT '' NOT NULL,
	"notes" text DEFAULT '' NOT NULL,
	"published_url" text DEFAULT '' NOT NULL,
	"published_on" date,
	"source" text DEFAULT '' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "geo_content_items_type_ck" CHECK (type in ('article', 'comparison', 'faq', 'listicle_pitch', 'review_profile', 'outreach', 'other')),
	CONSTRAINT "geo_content_items_status_ck" CHECK (status in ('idea', 'writing', 'review', 'published'))
);
--> statement-breakpoint
CREATE TABLE "geo_fact_checks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"website_id" uuid NOT NULL,
	"scan_id" uuid,
	"model" text,
	"statements" integer DEFAULT 0 NOT NULL,
	"cost_usd" numeric(12, 6) DEFAULT '0' NOT NULL,
	"findings" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"created_by_user_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "geo_prompt_ideas" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"website_id" uuid NOT NULL,
	"text" text NOT NULL,
	"norm" text NOT NULL,
	"source" text NOT NULL,
	"stage" text,
	"reason" text DEFAULT '' NOT NULL,
	"evidence" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"status" text DEFAULT 'new' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone,
	CONSTRAINT "geo_prompt_ideas_source_ck" CHECK (source in ('searches', 'generated', 'claude')),
	CONSTRAINT "geo_prompt_ideas_status_ck" CHECK (status in ('new', 'tracked', 'dismissed')),
	CONSTRAINT "geo_prompt_ideas_stage_ck" CHECK (stage is null or stage in ('discovery', 'consideration', 'comparison', 'brand'))
);
--> statement-breakpoint
ALTER TABLE "geo_brand_facts" ADD CONSTRAINT "geo_brand_facts_website_fk" FOREIGN KEY ("website_id","organization_id") REFERENCES "public"."websites"("id","organization_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "geo_content_checks" ADD CONSTRAINT "geo_content_checks_prompt_id_geo_prompts_id_fk" FOREIGN KEY ("prompt_id") REFERENCES "public"."geo_prompts"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "geo_content_checks" ADD CONSTRAINT "geo_content_checks_website_fk" FOREIGN KEY ("website_id","organization_id") REFERENCES "public"."websites"("id","organization_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "geo_content_items" ADD CONSTRAINT "geo_content_items_prompt_id_geo_prompts_id_fk" FOREIGN KEY ("prompt_id") REFERENCES "public"."geo_prompts"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "geo_content_items" ADD CONSTRAINT "geo_content_items_website_fk" FOREIGN KEY ("website_id","organization_id") REFERENCES "public"."websites"("id","organization_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "geo_fact_checks" ADD CONSTRAINT "geo_fact_checks_scan_id_geo_scans_id_fk" FOREIGN KEY ("scan_id") REFERENCES "public"."geo_scans"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "geo_fact_checks" ADD CONSTRAINT "geo_fact_checks_website_fk" FOREIGN KEY ("website_id","organization_id") REFERENCES "public"."websites"("id","organization_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "geo_prompt_ideas" ADD CONSTRAINT "geo_prompt_ideas_website_fk" FOREIGN KEY ("website_id","organization_id") REFERENCES "public"."websites"("id","organization_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "geo_brand_facts_website_idx" ON "geo_brand_facts" USING btree ("website_id");--> statement-breakpoint
CREATE INDEX "geo_content_checks_website_idx" ON "geo_content_checks" USING btree ("website_id","created_at");--> statement-breakpoint
CREATE INDEX "geo_content_items_website_idx" ON "geo_content_items" USING btree ("website_id","due_date");--> statement-breakpoint
CREATE INDEX "geo_fact_checks_website_idx" ON "geo_fact_checks" USING btree ("website_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "geo_prompt_ideas_norm_uq" ON "geo_prompt_ideas" USING btree ("website_id","norm");
--> statement-breakpoint
-- Same isolation as the other GEO tables (0015): FORCE RLS, tenant isolation, and
-- for app_user only rows whose website is visible in the member's client scope.
ALTER TABLE geo_prompt_ideas ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE geo_prompt_ideas FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON geo_prompt_ideas
  USING (organization_id = app_current_org())
  WITH CHECK (organization_id = app_current_org());
--> statement-breakpoint
CREATE POLICY website_visible ON geo_prompt_ideas AS RESTRICTIVE TO app_user
  USING (EXISTS (SELECT 1 FROM websites w WHERE w.id = geo_prompt_ideas.website_id))
  WITH CHECK (EXISTS (SELECT 1 FROM websites w WHERE w.id = geo_prompt_ideas.website_id));
--> statement-breakpoint
ALTER TABLE geo_brand_facts ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE geo_brand_facts FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON geo_brand_facts
  USING (organization_id = app_current_org())
  WITH CHECK (organization_id = app_current_org());
--> statement-breakpoint
CREATE POLICY website_visible ON geo_brand_facts AS RESTRICTIVE TO app_user
  USING (EXISTS (SELECT 1 FROM websites w WHERE w.id = geo_brand_facts.website_id))
  WITH CHECK (EXISTS (SELECT 1 FROM websites w WHERE w.id = geo_brand_facts.website_id));
--> statement-breakpoint
ALTER TABLE geo_fact_checks ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE geo_fact_checks FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON geo_fact_checks
  USING (organization_id = app_current_org())
  WITH CHECK (organization_id = app_current_org());
--> statement-breakpoint
CREATE POLICY website_visible ON geo_fact_checks AS RESTRICTIVE TO app_user
  USING (EXISTS (SELECT 1 FROM websites w WHERE w.id = geo_fact_checks.website_id))
  WITH CHECK (EXISTS (SELECT 1 FROM websites w WHERE w.id = geo_fact_checks.website_id));
--> statement-breakpoint
ALTER TABLE geo_content_items ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE geo_content_items FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON geo_content_items
  USING (organization_id = app_current_org())
  WITH CHECK (organization_id = app_current_org());
--> statement-breakpoint
CREATE POLICY website_visible ON geo_content_items AS RESTRICTIVE TO app_user
  USING (EXISTS (SELECT 1 FROM websites w WHERE w.id = geo_content_items.website_id))
  WITH CHECK (EXISTS (SELECT 1 FROM websites w WHERE w.id = geo_content_items.website_id));
--> statement-breakpoint
ALTER TABLE geo_content_checks ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE geo_content_checks FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON geo_content_checks
  USING (organization_id = app_current_org())
  WITH CHECK (organization_id = app_current_org());
--> statement-breakpoint
CREATE POLICY website_visible ON geo_content_checks AS RESTRICTIVE TO app_user
  USING (EXISTS (SELECT 1 FROM websites w WHERE w.id = geo_content_checks.website_id))
  WITH CHECK (EXISTS (SELECT 1 FROM websites w WHERE w.id = geo_content_checks.website_id));
