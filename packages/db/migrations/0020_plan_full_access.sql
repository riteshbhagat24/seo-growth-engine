-- Paid features. A plan with features.full_access opens every section; the free defaults do not, and give a first
-- website and a basic audit (packages/core/src/plans.ts, FULL_ACCESS). Every other plan, private ones included,
-- gets the feature. FORCE RLS applies to the owner too.
ALTER TABLE plans NO FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
UPDATE plans SET features = features || '{"full_access": true}'::jsonb, updated_at = now()
WHERE id NOT IN ('free', 'agency_free');
--> statement-breakpoint
ALTER TABLE plans FORCE ROW LEVEL SECURITY;
