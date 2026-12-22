"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { PersonaAvatar } from "@/components/PersonaAvatar";
import { sameOriginWriteHeaders } from "@/lib/same-origin-write";

export function AdminViewControl({
  active = false,
  size = "sm",
  fullWidth = false,
}: {
  active?: boolean;
  size?: "sm" | "md";
  fullWidth?: boolean;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [resetting, setResetting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    function onPointerDown(event: MouseEvent) {
      if (!rootRef.current?.contains(event.target as Node)) {
        setOpen(false);
      }
    }
    document.addEventListener("mousedown", onPointerDown);
    return () => document.removeEventListener("mousedown", onPointerDown);
  }, []);

  async function resetSetup() {
    setResetting(true);
    setError(null);
    try {
      const response = await fetch("/api/price-book/setup", {
        method: "POST",
        headers: sameOriginWriteHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify({ action: "reset" }),
      });
      const data = (await response.json().catch(() => null)) as {
        error?: string;
      } | null;
      if (!response.ok) {
        throw new Error(data?.error || "Could not reset setup.");
      }
      setOpen(false);
      router.push("/admin");
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not reset setup.");
    } finally {
      setResetting(false);
    }
  }

  const btnSize = size === "md" ? "btn-md" : "btn-sm";
  const tone = active ? "btn-primary" : "btn-ghost";

  return (
    <div
      ref={rootRef}
      className={`relative ${fullWidth ? "w-full sm:w-auto" : ""}`}
    >
      <div className={`join ${fullWidth ? "flex w-full sm:inline-flex sm:w-auto" : ""}`}>
        <Link
          href="/admin"
          className={`btn join-item gap-2 ${btnSize} ${tone} ${
            fullWidth ? "flex-1 sm:flex-none" : ""
          } ${size === "sm" ? "pl-1.5" : ""}`}
          aria-current={active ? "page" : undefined}
        >
          <PersonaAvatar persona="admin" active={active} size={size} />
          Admin view
        </Link>
        <button
          type="button"
          className={`btn join-item px-2 ${btnSize} ${tone}`}
          aria-expanded={open}
          aria-haspopup="menu"
          aria-label="Admin view options"
          onClick={() => setOpen((value) => !value)}
        >
          <svg
            xmlns="http://www.w3.org/2000/svg"
            viewBox="0 0 20 20"
            fill="currentColor"
            className={`h-4 w-4 transition-transform ${open ? "rotate-180" : ""}`}
            aria-hidden="true"
          >
            <path
              fillRule="evenodd"
              d="M5.23 7.21a.75.75 0 0 1 1.06.02L10 11.17l3.71-3.94a.75.75 0 1 1 1.08 1.04l-4.25 4.5a.75.75 0 0 1-1.08 0l-4.25-4.5a.75.75 0 0 1 .02-1.06Z"
              clipRule="evenodd"
            />
          </svg>
        </button>
      </div>
      {open ? (
        <div
          role="menu"
          className="absolute left-0 top-full z-50 mt-1 w-40 rounded-box border border-base-300 bg-base-100 p-1 shadow-lg"
        >
          <button
            type="button"
            role="menuitem"
            className="btn btn-ghost btn-sm w-full justify-start"
            disabled={resetting}
            onClick={() => void resetSetup()}
          >
            {resetting ? (
              <span className="loading loading-spinner loading-xs" />
            ) : (
              "Reset setup"
            )}
          </button>
          {error ? (
            <p className="px-2 py-1 text-xs text-error">{error}</p>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
