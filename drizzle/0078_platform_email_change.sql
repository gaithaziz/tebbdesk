-- Changing a login email from the super-admin console cancels the person's unused invitation and reset links, so one
-- sitting in the old inbox stops working. The platform may only mark them used: it can't read the hashes or make links.
GRANT SELECT ("user_id", "used_at"), UPDATE ("used_at") ON "auth_tokens" TO platform_admin;
