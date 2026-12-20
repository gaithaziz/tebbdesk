-- Bundles are deactivated, never deleted (sold plans point at them).
REVOKE DELETE ON bundles FROM app_user;
