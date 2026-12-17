"use client";

import { useEffect } from "react";

/** The server checks every request. Also clear an idle tab when the grant runs out. */
export function SupportExpiry({ expiresAt, serverTime }: { expiresAt: number; serverTime: number }) {
  useEffect(() => {
    const deadline = Date.now() + Math.max(0, expiresAt - serverTime);
    let closed = false;
    const check = () => {
      if (closed || Date.now() < deadline) return;
      closed = true;
      document.documentElement.style.visibility = "hidden";
      window.location.replace(document.documentElement.lang === "en" ? "/en" : "/");
    };
    const timer = window.setTimeout(check, Math.max(0, deadline - Date.now()) + 50);
    window.addEventListener("pageshow", check);
    document.addEventListener("visibilitychange", check);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("pageshow", check);
      document.removeEventListener("visibilitychange", check);
    };
  }, [expiresAt, serverTime]);
  return null;
}
