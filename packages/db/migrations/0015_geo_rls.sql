-- GEO (AI-assistant visibility): FORCE RLS, tenant isolation, and (for app_user)
-- rows visible only when their website is visible in the member's client scope.
-- geo_workspace_settings is workspace-wide (spending cap), so it has tenant isolation only.

ALTER TABLE geo_workspace_settings ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE geo_workspace_settings FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON geo_workspace_settings
  USING (organization_id = app_current_org())
  WITH CHECK (organization_id = app_current_org());
--> statement-breakpoint

ALTER TABLE geo_settings ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE geo_settings FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON geo_settings
  USING (organization_id = app_current_org())
  WITH CHECK (organization_id = app_current_org());
--> statement-breakpoint
CREATE POLICY website_visible ON geo_settings AS RESTRICTIVE TO app_user
  USING (EXISTS (SELECT 1 FROM websites w WHERE w.id = geo_settings.website_id))
  WITH CHECK (EXISTS (SELECT 1 FROM websites w WHERE w.id = geo_settings.website_id));
--> statement-breakpoint

ALTER TABLE geo_competitors ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE geo_competitors FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON geo_competitors
  USING (organization_id = app_current_org())
  WITH CHECK (organization_id = app_current_org());
--> statement-breakpoint
CREATE POLICY website_visible ON geo_competitors AS RESTRICTIVE TO app_user
  USING (EXISTS (SELECT 1 FROM websites w WHERE w.id = geo_competitors.website_id))
  WITH CHECK (EXISTS (SELECT 1 FROM websites w WHERE w.id = geo_competitors.website_id));
--> statement-breakpoint

ALTER TABLE geo_prompts ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE geo_prompts FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON geo_prompts
  USING (organization_id = app_current_org())
  WITH CHECK (organization_id = app_current_org());
--> statement-breakpoint
CREATE POLICY website_visible ON geo_prompts AS RESTRICTIVE TO app_user
  USING (EXISTS (SELECT 1 FROM websites w WHERE w.id = geo_prompts.website_id))
  WITH CHECK (EXISTS (SELECT 1 FROM websites w WHERE w.id = geo_prompts.website_id));
--> statement-breakpoint

ALTER TABLE geo_scans ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE geo_scans FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON geo_scans
  USING (organization_id = app_current_org())
  WITH CHECK (organization_id = app_current_org());
--> statement-breakpoint
CREATE POLICY website_visible ON geo_scans AS RESTRICTIVE TO app_user
  USING (EXISTS (SELECT 1 FROM websites w WHERE w.id = geo_scans.website_id))
  WITH CHECK (EXISTS (SELECT 1 FROM websites w WHERE w.id = geo_scans.website_id));
--> statement-breakpoint

ALTER TABLE geo_responses ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE geo_responses FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON geo_responses
  USING (organization_id = app_current_org())
  WITH CHECK (organization_id = app_current_org());
--> statement-breakpoint
CREATE POLICY website_visible ON geo_responses AS RESTRICTIVE TO app_user
  USING (EXISTS (SELECT 1 FROM websites w WHERE w.id = geo_responses.website_id))
  WITH CHECK (EXISTS (SELECT 1 FROM websites w WHERE w.id = geo_responses.website_id));
--> statement-breakpoint

ALTER TABLE geo_mentions ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE geo_mentions FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON geo_mentions
  USING (organization_id = app_current_org())
  WITH CHECK (organization_id = app_current_org());
--> statement-breakpoint
CREATE POLICY website_visible ON geo_mentions AS RESTRICTIVE TO app_user
  USING (EXISTS (SELECT 1 FROM websites w WHERE w.id = geo_mentions.website_id))
  WITH CHECK (EXISTS (SELECT 1 FROM websites w WHERE w.id = geo_mentions.website_id));
--> statement-breakpoint

ALTER TABLE geo_citations ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE geo_citations FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON geo_citations
  USING (organization_id = app_current_org())
  WITH CHECK (organization_id = app_current_org());
--> statement-breakpoint
CREATE POLICY website_visible ON geo_citations AS RESTRICTIVE TO app_user
  USING (EXISTS (SELECT 1 FROM websites w WHERE w.id = geo_citations.website_id))
  WITH CHECK (EXISTS (SELECT 1 FROM websites w WHERE w.id = geo_citations.website_id));
