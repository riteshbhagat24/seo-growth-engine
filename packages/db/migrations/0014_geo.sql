CREATE TABLE "geo_citations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"response_id" uuid NOT NULL,
	"organization_id" uuid NOT NULL,
	"website_id" uuid NOT NULL,
	"url" text NOT NULL,
	"domain" text NOT NULL,
	"title" text,
	"kind" text NOT NULL,
	"owner_key" text,
	CONSTRAINT "geo_citations_kind_ck" CHECK (kind in ('cited', 'source'))
);
--> statement-breakpoint
CREATE TABLE "geo_competitors" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"website_id" uuid NOT NULL,
	"name" text NOT NULL,
	"aliases" text[] DEFAULT '{}'::text[] NOT NULL,
	"domain" text,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "geo_mentions" (
	"response_id" uuid NOT NULL,
	"entity_key" text NOT NULL,
	"organization_id" uuid NOT NULL,
	"website_id" uuid NOT NULL,
	"mentioned" boolean NOT NULL,
	"rank" integer,
	"sentiment" text,
	"evidence" text,
	CONSTRAINT "geo_mentions_pk" PRIMARY KEY("response_id","entity_key"),
	CONSTRAINT "geo_mentions_sentiment_ck" CHECK (sentiment is null or sentiment in ('positive', 'neutral', 'negative'))
);
--> statement-breakpoint
CREATE TABLE "geo_prompts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"website_id" uuid NOT NULL,
	"text" text NOT NULL,
	"stage" text,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "geo_prompts_stage_ck" CHECK (stage is null or stage in ('discovery', 'consideration', 'comparison', 'brand'))
);
--> statement-breakpoint
CREATE TABLE "geo_responses" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"website_id" uuid NOT NULL,
	"scan_id" uuid NOT NULL,
	"prompt_id" uuid NOT NULL,
	"engine" text NOT NULL,
	"run_index" integer NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"model" text,
	"answer" text,
	"search_queries" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"other_brands" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"analyzer" text,
	"latency_ms" integer,
	"input_tokens" integer DEFAULT 0 NOT NULL,
	"output_tokens" integer DEFAULT 0 NOT NULL,
	"cost_usd" numeric(12, 6) DEFAULT '0' NOT NULL,
	"error" text,
	"simulated" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"answered_at" timestamp with time zone,
	CONSTRAINT "geo_responses_status_ck" CHECK (status in ('pending', 'ok', 'error')),
	CONSTRAINT "geo_responses_engine_ck" CHECK (engine in ('chatgpt', 'claude', 'gemini', 'perplexity'))
);
--> statement-breakpoint
CREATE TABLE "geo_scans" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"website_id" uuid NOT NULL,
	"status" text DEFAULT 'running' NOT NULL,
	"trigger" text DEFAULT 'manual' NOT NULL,
	"engines" text[] DEFAULT '{}'::text[] NOT NULL,
	"runs_per_prompt" integer NOT NULL,
	"total_jobs" integer NOT NULL,
	"done_jobs" integer DEFAULT 0 NOT NULL,
	"failed_jobs" integer DEFAULT 0 NOT NULL,
	"cost_usd" numeric(12, 6) DEFAULT '0' NOT NULL,
	"simulated" boolean DEFAULT false NOT NULL,
	"error" text,
	"created_by_user_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone,
	CONSTRAINT "geo_scans_status_ck" CHECK (status in ('running', 'done', 'failed', 'cancelled')),
	CONSTRAINT "geo_scans_trigger_ck" CHECK (trigger in ('manual', 'schedule'))
);
--> statement-breakpoint
CREATE TABLE "geo_settings" (
	"website_id" uuid PRIMARY KEY NOT NULL,
	"organization_id" uuid NOT NULL,
	"brand_name" text NOT NULL,
	"brand_aliases" text[] DEFAULT '{}'::text[] NOT NULL,
	"category" text,
	"country" text,
	"engines" text[] DEFAULT '{chatgpt,claude,gemini,perplexity}'::text[] NOT NULL,
	"runs_per_prompt" integer DEFAULT 2 NOT NULL,
	"schedule" text DEFAULT 'off' NOT NULL,
	"mode" text DEFAULT 'live' NOT NULL,
	"claude_model" text DEFAULT 'claude-sonnet-5-5' NOT NULL,
	"scoring" text DEFAULT 'auto' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "geo_settings_schedule_ck" CHECK (schedule in ('off', 'daily', 'weekly')),
	CONSTRAINT "geo_settings_mode_ck" CHECK (mode in ('live', 'simulated')),
	CONSTRAINT "geo_settings_scoring_ck" CHECK (scoring in ('auto', 'rules')),
	CONSTRAINT "geo_settings_runs_ck" CHECK (runs_per_prompt between 1 and 5)
);
--> statement-breakpoint
CREATE TABLE "geo_workspace_settings" (
	"organization_id" uuid PRIMARY KEY NOT NULL,
	"monthly_budget_usd" numeric(10, 2) DEFAULT '50' NOT NULL,
	"spent_month" date,
	"spent_usd" numeric(12, 6) DEFAULT '0' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "geo_citations" ADD CONSTRAINT "geo_citations_response_id_geo_responses_id_fk" FOREIGN KEY ("response_id") REFERENCES "public"."geo_responses"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "geo_citations" ADD CONSTRAINT "geo_citations_website_fk" FOREIGN KEY ("website_id","organization_id") REFERENCES "public"."websites"("id","organization_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "geo_competitors" ADD CONSTRAINT "geo_competitors_website_fk" FOREIGN KEY ("website_id","organization_id") REFERENCES "public"."websites"("id","organization_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "geo_mentions" ADD CONSTRAINT "geo_mentions_response_id_geo_responses_id_fk" FOREIGN KEY ("response_id") REFERENCES "public"."geo_responses"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "geo_mentions" ADD CONSTRAINT "geo_mentions_website_fk" FOREIGN KEY ("website_id","organization_id") REFERENCES "public"."websites"("id","organization_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "geo_prompts" ADD CONSTRAINT "geo_prompts_website_fk" FOREIGN KEY ("website_id","organization_id") REFERENCES "public"."websites"("id","organization_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "geo_responses" ADD CONSTRAINT "geo_responses_scan_id_geo_scans_id_fk" FOREIGN KEY ("scan_id") REFERENCES "public"."geo_scans"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "geo_responses" ADD CONSTRAINT "geo_responses_prompt_id_geo_prompts_id_fk" FOREIGN KEY ("prompt_id") REFERENCES "public"."geo_prompts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "geo_responses" ADD CONSTRAINT "geo_responses_website_fk" FOREIGN KEY ("website_id","organization_id") REFERENCES "public"."websites"("id","organization_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "geo_scans" ADD CONSTRAINT "geo_scans_website_fk" FOREIGN KEY ("website_id","organization_id") REFERENCES "public"."websites"("id","organization_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "geo_settings" ADD CONSTRAINT "geo_settings_website_fk" FOREIGN KEY ("website_id","organization_id") REFERENCES "public"."websites"("id","organization_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "geo_workspace_settings" ADD CONSTRAINT "geo_workspace_settings_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "geo_citations_response_idx" ON "geo_citations" USING btree ("response_id");--> statement-breakpoint
CREATE INDEX "geo_competitors_website_idx" ON "geo_competitors" USING btree ("website_id");--> statement-breakpoint
CREATE UNIQUE INDEX "geo_competitors_name_uq" ON "geo_competitors" USING btree ("website_id",lower("name"));--> statement-breakpoint
CREATE INDEX "geo_prompts_website_idx" ON "geo_prompts" USING btree ("website_id");--> statement-breakpoint
CREATE UNIQUE INDEX "geo_prompts_text_uq" ON "geo_prompts" USING btree ("website_id",lower("text"));--> statement-breakpoint
CREATE UNIQUE INDEX "geo_responses_slot_uq" ON "geo_responses" USING btree ("scan_id","prompt_id","engine","run_index");--> statement-breakpoint
CREATE INDEX "geo_responses_scan_idx" ON "geo_responses" USING btree ("scan_id","status");--> statement-breakpoint
CREATE INDEX "geo_responses_website_idx" ON "geo_responses" USING btree ("website_id","answered_at");--> statement-breakpoint
CREATE INDEX "geo_scans_website_idx" ON "geo_scans" USING btree ("website_id","created_at");--> statement-breakpoint
CREATE INDEX "geo_scans_org_month_idx" ON "geo_scans" USING btree ("organization_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "geo_scans_one_running_uq" ON "geo_scans" USING btree ("website_id") WHERE status = 'running';--> statement-breakpoint
CREATE INDEX "geo_settings_org_idx" ON "geo_settings" USING btree ("organization_id");