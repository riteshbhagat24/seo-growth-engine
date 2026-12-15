CREATE TABLE "website_icons" (
	"website_id" uuid PRIMARY KEY NOT NULL,
	"organization_id" uuid NOT NULL,
	"content_type" text,
	"data" "bytea",
	"source_url" text,
	"checked_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "website_icons" ADD CONSTRAINT "website_icons_website_fk" FOREIGN KEY ("website_id","organization_id") REFERENCES "public"."websites"("id","organization_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
-- Same isolation as the other per-website tables: FORCE RLS, tenant isolation, and
-- for app_user only rows whose website is visible in the member's client scope.
ALTER TABLE website_icons ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE website_icons FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON website_icons
  USING (organization_id = app_current_org())
  WITH CHECK (organization_id = app_current_org());
--> statement-breakpoint
CREATE POLICY website_visible ON website_icons AS RESTRICTIVE TO app_user
  USING (EXISTS (SELECT 1 FROM websites w WHERE w.id = website_icons.website_id))
  WITH CHECK (EXISTS (SELECT 1 FROM websites w WHERE w.id = website_icons.website_id));
