"use client";

import { useLocale, useTranslations } from "next-intl";
import { useState, useTransition } from "react";
import { useRouter } from "@/i18n/navigation";
import {
  addMemberAction,
  inviteMemberAction,
  changeRoleAction,
  resetPasswordAction,
  setActiveAction,
  setPractitionerAction,
} from "./actions";
import { ASSIGNABLE_ROLES } from "./roles";

export type Row = {
  memberId: string;
  userId: string;
  name: string;
  email: string;
  role: string;
  customRoleId: string | null;
  isPractitioner: boolean;
  status: string;
  managed: boolean;
  twoFactorEnabled: boolean;
};

const field = "w-full rounded-button border border-line-strong bg-surface px-3 py-2 focus:border-brand";
const primary =
  "rounded-button bg-brand px-4 py-2 font-medium text-white hover:bg-brand-hover disabled:opacity-50";

function OneTime({ email, password }: { email: string; password: string }) {
  const t = useTranslations("Team.otp");
  return (
    <div className="rounded-card border border-amber-line bg-amber-bg p-4">
      <p className="font-medium">{t("title")}</p>
      <p className="mt-1 text-[14px] text-muted">{t("body")}</p>
      <dl className="mt-3 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-[15px]">
        <dt className="text-muted">{t("email")}</dt>
        <dd dir="ltr" className="text-start">
          {email}
        </dd>
        <dt className="text-muted">{t("password")}</dt>
        <dd dir="ltr" className="num select-all text-start font-mono text-[17px] font-semibold">
          {password}
        </dd>
      </dl>
    </div>
  );
}

function useAction() {
  const t = useTranslations("Team.errors");
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  function run<R extends { ok: boolean }>(
    fn: () => Promise<R | { ok: false; error: string }>,
    onOk?: (r: R) => void,
  ) {
    setError(null);
    start(async () => {
      const res = await fn();
      if (res.ok) {
        onOk?.(res as R);
        router.refresh();
      } else {
        const code = "error" in res ? res.error : "unknown";
        setError(t.has(code) ? t(code) : t("unknown"));
      }
    });
  }
  return { run, pending, error };
}

export function AddMemberForm({
  seatsFull,
  emailInvites = false,
  viewerIsOwner = false,
}: {
  seatsFull: boolean;
  emailInvites?: boolean;
  /** Only the owner may make someone a co-owner (the server checks it too). */
  viewerIsOwner?: boolean;
}) {
  const t = useTranslations("Team");
  const tr = useTranslations("Roles");
  const locale = useLocale();
  const { run, pending, error } = useAction();
  const [open, setOpen] = useState(false);
  const [f, setF] = useState({ name: "", email: "", role: "receptionist", isPractitioner: false });
  const [created, setCreated] = useState<{
    email: string;
    password: string | null;
    emailSent?: boolean;
  } | null>(null);
  if (created)
    return (
      <div className="flex flex-col gap-3 rounded-card border border-line bg-surface p-5">
        {created.password === null ? (
          <p role="status" className={created.emailSent ? "" : "text-amber-text"}>
            {t(created.emailSent ? "invited" : "inviteNotSent", { email: created.email })}
          </p>
        ) : (
          <OneTime email={created.email} password={created.password} />
        )}
        <div>
          <button
            type="button"
            className={primary}
            onClick={() => {
              setCreated(null);
              setOpen(false);
              setF({ name: "", email: "", role: "receptionist", isPractitioner: false });
            }}
          >
            {t("done")}
          </button>
        </div>
      </div>
    );
  if (!open)
    return (
      <div className="flex justify-end">
        <button type="button" className={primary} onClick={() => setOpen(true)}>
          {t("add")}
        </button>
      </div>
    );
  return (
    <form
      className="grid gap-4 rounded-card border border-line bg-surface p-5 sm:grid-cols-2"
      onSubmit={(e) => {
        e.preventDefault();
        if (emailInvites) {
          run(
            () => inviteMemberAction({ ...f, locale }),
            (r) => {
              const x = r as unknown as { email: string; emailSent: boolean };
              setCreated({ email: x.email, password: null, emailSent: x.emailSent });
            },
          );
          return;
        }
        run(
          () => addMemberAction(f),
          (r) => {
            const x = r as unknown as { email: string; oneTimePassword: string };
            setCreated({ email: x.email, password: x.oneTimePassword });
          },
        );
      }}
    >
      <label className="flex flex-col gap-1">
        <span className="text-[14px] font-medium">{t("name")}</span>
        <input
          required
          value={f.name}
          onChange={(e) => setF({ ...f, name: e.target.value })}
          className={field}
        />
      </label>
      <label className="flex flex-col gap-1">
        <span className="text-[14px] font-medium">{t("email")}</span>
        <input
          required
          type="email"
          dir="ltr"
          value={f.email}
          onChange={(e) => setF({ ...f, email: e.target.value })}
          className={field}
        />
      </label>
      <label className="flex flex-col gap-1">
        <span className="text-[14px] font-medium">{t("role")}</span>
        <select value={f.role} onChange={(e) => setF({ ...f, role: e.target.value })} className={field}>
          {ASSIGNABLE_ROLES.filter((r) => viewerIsOwner || r !== "co_owner").map((r) => (
            <option key={r} value={r}>
              {tr(r)}
            </option>
          ))}
        </select>
      </label>
      <label className="flex items-center gap-2 self-end pb-2">
        <input
          type="checkbox"
          checked={f.isPractitioner}
          onChange={(e) => setF({ ...f, isPractitioner: e.target.checked })}
        />
        <span>{t("practitioner")}</span>
      </label>
      {f.isPractitioner && seatsFull && (
        <p className="text-[14px] text-amber-text sm:col-span-2">{t("seatsFull")}</p>
      )}
      {error && (
        <p role="alert" className="text-[14px] text-red-text-2 sm:col-span-2">
          {error}
        </p>
      )}
      <div className="flex gap-2 sm:col-span-2">
        <button type="submit" disabled={pending} className={primary}>
          {t(emailInvites ? "invite" : "create")}
        </button>
        <button
          type="button"
          onClick={() => setOpen(false)}
          className="rounded-button border border-line-strong px-4 py-2 font-medium hover:bg-surface-2"
        >
          {t("cancel")}
        </button>
      </div>
    </form>
  );
}

export function MemberRow({
  row,
  isSelf,
  customRoles = [],
  viewerIsOwner = false,
}: {
  row: Row;
  isSelf: boolean;
  /** The owner manages co-owners; anyone else sees a co-owner like the owner: fixed. */
  viewerIsOwner?: boolean;
  /** The clinic's own roles (phase 5), offered after the default ones. */
  customRoles?: { id: string; name: string }[];
}) {
  const t = useTranslations("Team");
  const tr = useTranslations("Roles");
  const { run, pending, error } = useAction();
  const [password, setPassword] = useState<string | null>(null);
  // Protected rows: the owner for everyone, a co-owner for everyone but the owner (src/features/team/service.ts).
  const isOwner = row.role === "owner" || (row.role === "co_owner" && !viewerIsOwner);
  const disabled = row.status === "disabled";
  const link = "text-[14px] text-brand hover:underline disabled:opacity-50";
  return (
    <li
      className={`flex flex-col gap-2 border-b border-line-soft px-5 py-4 last:border-0 ${disabled ? "opacity-70" : ""}`}
    >
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <span className="font-medium">{row.name}</span>
        <span dir="ltr" className="text-[14px] text-muted">
          {row.email}
        </span>
        {disabled && (
          <span className="rounded-chip bg-surface-2 px-2.5 py-0.5 text-[13px] text-muted">
            {t("disabled")}
          </span>
        )}
        {isSelf && <span className="text-[13px] text-muted">{t("you")}</span>}
      </div>
      <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
        {isOwner ? (
          <span className="text-[14px] text-muted">{tr(row.role === "co_owner" ? "co_owner" : "owner")}</span>
        ) : (
          <select
            aria-label={t("role")}
            value={row.customRoleId ? `custom:${row.customRoleId}` : row.role}
            disabled={pending}
            onChange={(e) => {
              const role = e.target.value;
              if (
                window.confirm(t("confirmRole", { name: row.name, role: e.target.selectedOptions[0].text }))
              )
                run(() => changeRoleAction({ memberId: row.memberId, role }));
            }}
            className="rounded-button border border-line-strong bg-surface px-2 py-1 text-[14px]"
          >
            {ASSIGNABLE_ROLES.filter((r) => viewerIsOwner || r !== "co_owner").map((r) => (
              <option key={r} value={r}>
                {tr(r)}
              </option>
            ))}
            {customRoles.length > 0 && (
              <optgroup label={t("customRoles")}>
                {customRoles.map((r) => (
                  <option key={r.id} value={`custom:${r.id}`}>
                    {r.name}
                  </option>
                ))}
              </optgroup>
            )}
          </select>
        )}
        <label className="flex items-center gap-2 text-[14px]">
          <input
            type="checkbox"
            checked={row.isPractitioner}
            disabled={pending}
            onChange={(e) =>
              run(() => setPractitionerAction({ memberId: row.memberId, value: e.target.checked }))
            }
          />
          {t("practitioner")}
        </label>
        {!isOwner && !isSelf && (
          <details>
            <summary className="cursor-pointer py-2">{t("manageAccount")}</summary>
            <div className="flex flex-wrap gap-3">
              {" "}
              {!isOwner && !isSelf && (
                <button
                  type="button"
                  disabled={pending}
                  className={`${link} ${disabled ? "" : "!text-red-text-2"}`}
                  onClick={() => run(() => setActiveAction({ memberId: row.memberId, active: disabled }))}
                >
                  {disabled ? t("enable") : t("disable")}
                </button>
              )}
              {!isOwner && !isSelf && row.managed && (
                <button
                  type="button"
                  disabled={pending}
                  className={link}
                  onClick={() =>
                    run(
                      () => resetPasswordAction(row.memberId),
                      (r) => setPassword((r as unknown as { oneTimePassword: string }).oneTimePassword),
                    )
                  }
                >
                  {t("newPassword")}
                </button>
              )}
            </div>
          </details>
        )}{" "}
      </div>
      {error && (
        <p role="alert" className="text-[14px] text-red-text-2">
          {error}
        </p>
      )}
      {password && <OneTime email={row.email} password={password} />}
    </li>
  );
}
