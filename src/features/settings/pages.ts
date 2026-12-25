/** The settings screens, grouped as the index shows them. One list for the index, the menu on each page and the search. */
export const SETTINGS_GROUPS = [
  { group: "daily", keys: ["hours", "services", "team", "booking"] },
  { group: "clinic", keys: ["clinic", "branches", "calendar", "files", "reminders"] },
  { group: "admin", keys: ["roles", "plan", "export"] },
] as const;

export type SettingsKey = (typeof SETTINGS_GROUPS)[number]["keys"][number];

/** Where a page's title and hint live in the messages («clinic» holds the form's own texts). */
export const settingsText = (key: SettingsKey) => (key === "clinic" ? "clinicCard" : key);

/** A support session never exports a clinic's data, so it doesn't see that page. */
export const settingsKeys = (support: boolean): SettingsKey[] =>
  SETTINGS_GROUPS.flatMap((g) => [...g.keys]).filter((k) => k !== "export" || !support);
