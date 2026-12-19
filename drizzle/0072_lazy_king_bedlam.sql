DROP INDEX "invoice_items_visit_uq";--> statement-breakpoint
DROP INDEX "package_uses_appointment_uq";--> statement-breakpoint
ALTER TABLE "appointments" ADD COLUMN "extra_service_ids" uuid[] DEFAULT '{}' NOT NULL;--> statement-breakpoint
ALTER TABLE "invoices" ADD COLUMN "discounted_at" timestamp with time zone;--> statement-breakpoint
CREATE UNIQUE INDEX "invoice_items_visit_uq" ON "invoice_items" USING btree ("appointment_id","service_id") WHERE not "invoice_items"."extra" and "invoice_items"."removed_at" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "package_uses_appointment_uq" ON "package_uses" USING btree ("appointment_id","package_id") WHERE "package_uses"."undone_at" is null;