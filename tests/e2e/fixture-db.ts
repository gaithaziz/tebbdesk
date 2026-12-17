import postgres from "postgres";
export function fixtureDb() {
  const connection = process.env.TEST_DATABASE_URL_MIGRATOR;
  if (!connection) throw new Error("Missing test database");
  const target = new URL(connection);
  if (!["localhost", "127.0.0.1"].includes(target.hostname) || target.pathname !== "/tebbak_test")
    throw new Error("Local test database required");
  return postgres(connection, { max: 1 });
}
