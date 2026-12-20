CREATE TABLE "bundles" (
	"id" uuid PRIMARY KEY NOT NULL,
	"clinic_id" uuid NOT NULL,
	"name_ar" text NOT NULL,
	"name_en" text,
	"price_fils" bigint NOT NULL,
	"lines" jsonb NOT NULL,
	"valid_days" integer,
	"is_bookable_online" boolean DEFAULT true NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "bundles" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "payments" DROP CONSTRAINT "payments_positive";--> statement-breakpoint
ALTER TABLE "appointments" ADD COLUMN "bundle_id" uuid;--> statement-breakpoint
ALTER TABLE "packages" ADD COLUMN "bundle_id" uuid;--> statement-breakpoint
ALTER TABLE "bundles" ADD CONSTRAINT "bundles_clinic_id_clinics_id_fk" FOREIGN KEY ("clinic_id") REFERENCES "public"."clinics"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "bundles_clinic_idx" ON "bundles" USING btree ("clinic_id","active");--> statement-breakpoint
ALTER TABLE "appointments" ADD CONSTRAINT "appointments_bundle_id_bundles_id_fk" FOREIGN KEY ("bundle_id") REFERENCES "public"."bundles"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "packages" ADD CONSTRAINT "packages_bundle_id_bundles_id_fk" FOREIGN KEY ("bundle_id") REFERENCES "public"."bundles"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payments" ADD CONSTRAINT "payments_nonzero" CHECK ("payments"."amount_fils" <> 0);--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "bundles" AS PERMISSIVE FOR ALL TO "app_user" USING (clinic_id = nullif(current_setting('app.clinic_id', true), '')::uuid) WITH CHECK (clinic_id = nullif(current_setting('app.clinic_id', true), '')::uuid);