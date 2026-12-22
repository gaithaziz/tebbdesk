import { createWriteStream } from "node:fs";
import { mkdtemp, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eq, sql } from "drizzle-orm";
import { toCsv } from "@/lib/csv";
import { runAsTenant, type Db } from "@/server/db";
import { auditLog, dataExports, files, patients } from "@/server/db/schema";
import { exportKey, getObjectStream, putObjectFile } from "@/server/storage";
import { EXPORT_TTL_DAYS } from "./service";
import { ZipWriter } from "./zip";

/**
 * Every clinic table that goes out, in the order of the ZIP. A guard test compares this with the database, so a new
 * tenant table must be added here or to EXCLUDED on purpose.
 */
export const EXPORT_TABLES = [
  "patients",
  "appointments",
  "visits",
  "clinical_notes",
  "form_entries",
  "tracked_measurements",
  "dental_chart_entries",
  "dental_conditions",
  "file_folders",
  "treatment_plans",
  "plan_items",
  "orders",
  "files",
  "prescriptions",
  "prescription_items",
  "body_findings",
  "exercises",
  "exercise_assignments",
  "packages",
  "package_uses",
  "invoices",
  "invoice_items",
  "payments",
  "cash_boxes",
  "expenses",
  "recurring_expenses",
  "debts",
  "debt_payments",
  "services",
  "bundles",
  "rooms",
  "calendar_blocks",
  "branches",
  "clinic_roles",
  "practitioner_shares",
  "messages",
  "audit_log",
] as const;

/** Tenant tables that are deliberately not exported, and why. */
export const EXCLUDED: Record<string, string> = {
  members: "exported separately with staff names and no credentials",
  subscription_payments: "the clinic's billing with TebbDesk, kept by the platform",
  support_grants: "platform support sessions, kept by the platform",
  data_exports: "this feature's own bookkeeping",
  whatsapp_connections: "holds an encrypted access token: credentials are never exported",
  whatsapp_templates:
    "the wording history sent to WhatsApp for approval: sending machinery, not clinic records",
  provider_events: "delivery notifications from the WhatsApp provider: technical bookkeeping",
  provider_message_routes: "maps a provider message id to its clinic: technical bookkeeping",
};

/** Columns never exported: secrets and internal paths. */
const HIDDEN_COLUMNS = new Set(["manage_token_hash", "storage_key", "token_encrypted"]);

/** A part stays well under ZIP's 4 GB limit. */
export const PART_LIMIT_BYTES = 1.5 * 1024 ** 3;

const EXT: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "application/pdf": "pdf",
};

export type ExportIo = {
  stream: (key: string) => Promise<NodeJS.ReadableStream | null>;
  upload: (key: string, path: string, sizeBytes: number) => Promise<void>;
  partLimit?: number;
};

export const defaultIo: ExportIo = {
  stream: (key) => getObjectStream(key),
  upload: (key, path, size) => putObjectFile(key, path, size, "application/zip"),
};

const README = (when: Date, tables: number) =>
  `TebbDesk data export\r\nBuilt: ${when.toISOString()}\r\n\r\n` +
  `tables/*.csv  one file per table (${tables}); open in Excel or any spreadsheet. UTF-8.\r\n` +
  `files/        patient files and expense receipts, by patient file number.\r\n` +
  `Money is in fils (1 JD = 1000 fils). Times are UTC.\r\n`;

async function tableRows(tx: Parameters<Parameters<typeof runAsTenant>[2]>[0], table: string) {
  const res = (await tx.execute(sql.raw(`select * from "${table}" order by 1`))) as unknown as Record<
    string,
    unknown
  >[];
  return res;
}

async function columnsOf(
  tx: Parameters<Parameters<typeof runAsTenant>[2]>[0],
  table: string,
): Promise<string[]> {
  const res = (await tx.execute(
    sql`select column_name from information_schema.columns where table_schema = 'public' and table_name = ${table} order by ordinal_position`,
  )) as unknown as { column_name: string }[];
  return res.map((r) => r.column_name);
}

/**
 * Builds the export: one ZIP part with every table as CSV, then the files streamed in, starting a new part before the
 * size limit. Runs as the clinic (row-level security), so it can only ever see this clinic's rows. Failures are stored
 * as an error code only.
 */
export async function buildExport(
  db: Db,
  clinicId: string,
  exportId: string,
  io: ExportIo = defaultIo,
  now = new Date(),
) {
  const limit = io.partLimit ?? PART_LIMIT_BYTES;
  const dir = await mkdtemp(join(tmpdir(), "tebbak-export-"));
  const parts: { key: string; sizeBytes: number }[] = [];
  const setStatus = (
    status: "running" | "ready" | "failed",
    extra: Partial<typeof dataExports.$inferInsert> = {},
  ) =>
    runAsTenant(db, clinicId, (tx) =>
      tx
        .update(dataExports)
        .set({ status, ...extra })
        .where(eq(dataExports.id, exportId)),
    );
  try {
    await setStatus("running");
    let n = 0;
    let zip: ZipWriter | null = null;
    let path = "";
    const open = () => {
      n += 1;
      path = join(dir, `part-${n}.zip`);
      zip = new ZipWriter(createWriteStream(path));
    };
    const close = async () => {
      if (!zip) return;
      await zip.finish();
      const { size } = await stat(path);
      const key = exportKey(clinicId, exportId, n);
      await io.upload(key, path, size);
      await rm(path, { force: true });
      parts.push({ key, sizeBytes: size });
      zip = null;
    };

    open();
    const out = zip as unknown as ZipWriter;
    const names: string[] = [];
    await runAsTenant(db, clinicId, async (tx) => {
      for (const table of EXPORT_TABLES) {
        const cols = (await columnsOf(tx, table)).filter((c) => !HIDDEN_COLUMNS.has(c));
        if (cols.length === 0) continue;
        await out.addBuffer(`tables/${table}.csv`, Buffer.from(toCsv(cols, await tableRows(tx, table))), now);
        names.push(table);
      }
      // Staff: names and roles, never credentials.
      const staff = (await tx.execute(
        sql`select m.id, m.role, m.is_practitioner, m.status, u.name, u.email from members m join users u on u.id = m.user_id order by m.created_at`,
      )) as unknown as Record<string, unknown>[];
      await out.addBuffer(
        "tables/members.csv",
        Buffer.from(toCsv(["id", "role", "is_practitioner", "status", "name", "email"], staff)),
        now,
      );
    });
    await out.addBuffer("README.txt", Buffer.from(README(now, names.length + 1)), now);

    // Files, streamed. A missing object is listed, not fatal.
    const rows = await runAsTenant(db, clinicId, (tx) =>
      tx
        .select({
          id: files.id,
          key: files.storageKey,
          mime: files.mime,
          size: files.sizeBytes,
          fileNo: patients.fileNo,
          uploaded: files.uploadedAt,
          deleted: files.deletedAt,
        })
        .from(files)
        .leftJoin(patients, eq(patients.id, files.patientId)),
    );
    const missing: string[] = [];
    for (const f of rows) {
      if (!f.uploaded || f.deleted) continue;
      if (zip && (zip as ZipWriter).size + f.size > limit && (zip as ZipWriter).count > 0) {
        await close();
        open();
      }
      const body = await io.stream(f.key);
      if (!body) {
        missing.push(f.id);
        continue;
      }
      const owner = f.fileNo === null ? "receipts" : String(f.fileNo);
      await (zip as unknown as ZipWriter).addStream(
        `files/${owner}/${f.id}.${EXT[f.mime] ?? "bin"}`,
        body as AsyncIterable<Uint8Array>,
        now,
      );
    }
    if (missing.length > 0)
      await (zip as unknown as ZipWriter).addBuffer(
        "files_missing.txt",
        Buffer.from(`${missing.join("\r\n")}\r\n`),
        now,
      );
    await close();

    await setStatus("ready", {
      parts,
      readyAt: new Date(),
      expiresAt: new Date(now.getTime() + EXPORT_TTL_DAYS * 86_400_000),
      error: null,
    });
    await runAsTenant(db, clinicId, (tx) =>
      tx.insert(auditLog).values({
        clinicId,
        actorUserId: null,
        actorRole: "system",
        action: "data.export_ready",
        entity: "data_export",
        entityId: exportId,
      }),
    );
  } catch {
    await setStatus("failed", { error: "build_failed" }).catch(() => {});
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
