-- The super-admin console saves, replaces and removes a clinic's WhatsApp key and reads the connection's state. It can
-- never read the key back: SELECT excludes `token_encrypted`. (The row policy is in the schema; these are the grants.)
GRANT SELECT ("id", "clinic_id", "waba_id", "phone_number_id", "status", "provider", "key_hint", "display_phone", "last_checked_at", "last_error", "created_at", "updated_at") ON "whatsapp_connections" TO platform_admin;--> statement-breakpoint
GRANT INSERT, UPDATE ON "whatsapp_connections" TO platform_admin;--> statement-breakpoint
GRANT DELETE ON "whatsapp_connections" TO platform_admin;--> statement-breakpoint
-- Counts for the console's WhatsApp card: delivery results only, never a patient or a text.
GRANT SELECT ("clinic_id", "status", "sent_at", "created_at", "delivered_at", "read_at", "error_code", "channel") ON "messages" TO platform_admin;--> statement-breakpoint
-- Sent messages are history. The app removes nothing from `messages` or from the template history.
REVOKE DELETE ON "whatsapp_templates" FROM app_user;
