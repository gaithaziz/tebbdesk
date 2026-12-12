ALTER TABLE "package_uses" DROP CONSTRAINT "package_uses_appointment_uq";--> statement-breakpoint
DROP INDEX "invoice_items_visit_uq";--> statement-breakpoint
ALTER TABLE "appointments" ADD COLUMN "checked_out_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "expenses" ADD COLUMN "from_cash" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "invoice_items" ADD COLUMN "removed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "package_uses" ADD COLUMN "undone_at" timestamp with time zone;--> statement-breakpoint
CREATE UNIQUE INDEX "package_uses_appointment_uq" ON "package_uses" USING btree ("appointment_id") WHERE "package_uses"."undone_at" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "invoice_items_visit_uq" ON "invoice_items" USING btree ("appointment_id") WHERE not "invoice_items"."extra" and "invoice_items"."removed_at" is null;--> statement-breakpoint
-- A session used by mistake goes back to the package; the row itself stays (0024 revoked every UPDATE and DELETE).
GRANT UPDATE ("undone_at", "updated_at") ON "package_uses" TO app_user;
