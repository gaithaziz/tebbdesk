"use server";

import { runStaff } from "@/server/action";
import { withTenant } from "@/server/db";
import { saveMessaging } from "./service";

/** Saves the owner's timing choices. The shape is checked by zod inside the service. */
export async function saveMessagingAction(input: unknown) {
  return runStaff("reminders", (a) => withTenant(a.clinicId, (tx) => saveMessaging(tx, a, input)));
}
