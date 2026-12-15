CREATE TABLE "geo_alert_rules" (
	"website_id" uuid NOT NULL,
	"type" text NOT NULL,
	"organization_id" uuid NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"threshold" numeric(8, 2),
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "geo_alert_rules_pk" PRIMARY KEY("website_id","type"),
	CONSTRAINT "geo_alert_rules_type_ck" CHECK (type in ('visibility_drop', 'engine_drop', 'competitor_overtakes', 'position_slip', 'prompt_lost', 'failed_requests')),
	CONSTRAINT "geo_alert_rules_threshold_ck" CHECK (threshold is null or threshold >= 0)
);
--> statement-breakpoint
CREATE TABLE "geo_alerts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"website_id" uuid NOT NULL,
	"scan_id" uuid NOT NULL,
	"type" text NOT NULL,
	"severity" text NOT NULL,
	"title" text NOT NULL,
	"detail" text NOT NULL,
	"link" text,
	"dedupe_key" text NOT NULL,
	"simulated" boolean DEFAULT false NOT NULL,
	"scan_date" timestamp with time zone NOT NULL,
	"read_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "geo_alerts_type_ck" CHECK (type in ('visibility_drop', 'engine_drop', 'competitor_overtakes', 'position_slip', 'prompt_lost', 'failed_requests')),
	CONSTRAINT "geo_alerts_severity_ck" CHECK (severity in ('critical', 'warning', 'info'))
);
--> statement-breakpoint
ALTER TABLE "geo_scans" ADD COLUMN "alerts_checked_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "geo_alert_rules" ADD CONSTRAINT "geo_alert_rules_website_fk" FOREIGN KEY ("website_id","organization_id") REFERENCES "public"."websites"("id","organization_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "geo_alerts" ADD CONSTRAINT "geo_alerts_scan_id_geo_scans_id_fk" FOREIGN KEY ("scan_id") REFERENCES "public"."geo_scans"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "geo_alerts" ADD CONSTRAINT "geo_alerts_website_fk" FOREIGN KEY ("website_id","organization_id") REFERENCES "public"."websites"("id","organization_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "geo_alerts_dedupe_uq" ON "geo_alerts" USING btree ("website_id","dedupe_key");--> statement-breakpoint
CREATE INDEX "geo_alerts_website_idx" ON "geo_alerts" USING btree ("website_id","scan_date");--> statement-breakpoint
CREATE INDEX "geo_alerts_unread_idx" ON "geo_alerts" USING btree ("website_id") WHERE read_at is null;
--> statement-breakpoint
-- Same isolation as the other GEO tables (0015): FORCE RLS, tenant isolation, and
-- for app_user only rows whose website is visible in the member's client scope.
ALTER TABLE geo_alert_rules ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE geo_alert_rules FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON geo_alert_rules
  USING (organization_id = app_current_org())
  WITH CHECK (organization_id = app_current_org());
--> statement-breakpoint
CREATE POLICY website_visible ON geo_alert_rules AS RESTRICTIVE TO app_user
  USING (EXISTS (SELECT 1 FROM websites w WHERE w.id = geo_alert_rules.website_id))
  WITH CHECK (EXISTS (SELECT 1 FROM websites w WHERE w.id = geo_alert_rules.website_id));
--> statement-breakpoint
ALTER TABLE geo_alerts ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE geo_alerts FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON geo_alerts
  USING (organization_id = app_current_org())
  WITH CHECK (organization_id = app_current_org());
--> statement-breakpoint
CREATE POLICY website_visible ON geo_alerts AS RESTRICTIVE TO app_user
  USING (EXISTS (SELECT 1 FROM websites w WHERE w.id = geo_alerts.website_id))
  WITH CHECK (EXISTS (SELECT 1 FROM websites w WHERE w.id = geo_alerts.website_id));
