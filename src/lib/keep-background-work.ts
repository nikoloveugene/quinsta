import { after } from "next/server";

type WaitUntil = (promise: Promise<unknown>) => void;

function requestWaitUntil(): WaitUntil | undefined {
  const context = (
    globalThis as typeof globalThis & {
      [key: symbol]: { get?: () => { waitUntil?: WaitUntil } | undefined };
    }
  )[Symbol.for("@next/request-context")];
  return context?.get?.()?.waitUntil;
}

/** Keep a price-file read alive after the HTTP response is sent. */
export function keepBackgroundWork(work: Promise<unknown>): void {
  const guarded = work.then(() => undefined).catch(() => undefined);
  try {
    after(() => guarded);
  } catch {
    // after() throws when this host has no waitUntil. Try the request hook next.
  }
  try {
    requestWaitUntil()?.(guarded);
  } catch {
    // The published host may omit waitUntil. The in-flight job still runs
    // for as long as this process stays up.
  }
}
