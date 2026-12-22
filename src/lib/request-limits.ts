import { NextResponse } from "next/server";

export const MAX_UPLOAD_FILES = 8;
export const MAX_UPLOAD_FILE_BYTES = 12 * 1024 * 1024;
export const MAX_UPLOAD_TOTAL_BYTES = 24 * 1024 * 1024;
export const MAX_NAME_LENGTH = 120;
export const MAX_EMAIL_LENGTH = 254;
export const MAX_PHONE_LENGTH = 40;
export const MAX_JOB_LENGTH = 4000;
export const MAX_MESSAGE_LENGTH = 4000;
export const MAX_CONVERSATION_MESSAGES = 40;
export const MAX_EMAIL_JOB_CHARS = 800;

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

type RateBucket = {
  count: number;
  resetAt: number;
};

const buckets = new Map<string, RateBucket>();

export function isValidEmail(value: string): boolean {
  const email = value.trim();
  return (
    email.length > 0 &&
    email.length <= MAX_EMAIL_LENGTH &&
    EMAIL_PATTERN.test(email)
  );
}

export function clipText(value: string, max: number): string {
  return value.trim().slice(0, max);
}

export function clipEmailJobText(value: string): string {
  const text = value.trim();
  if (text.length <= MAX_EMAIL_JOB_CHARS) return text;
  return `${text.slice(0, MAX_EMAIL_JOB_CHARS - 1).trimEnd()}…`;
}

export function textTooLong(value: string, max: number): boolean {
  return value.trim().length > max;
}

export function uploadLimitError(files: { name: string; size: number }[]): string | null {
  if (files.length > MAX_UPLOAD_FILES) {
    return `Upload at most ${MAX_UPLOAD_FILES} files at a time.`;
  }
  const oversized = files.find((file) => file.size > MAX_UPLOAD_FILE_BYTES);
  if (oversized) {
    return `${oversized.name} is too large (max 12 MB).`;
  }
  const total = files.reduce((sum, file) => sum + file.size, 0);
  if (total > MAX_UPLOAD_TOTAL_BYTES) {
    return "Those files are too large together (max 24 MB).";
  }
  return null;
}

export function contactFieldError(opts: {
  name: string;
  email: string;
  phone: string;
  jobDescription?: string;
}): string | null {
  if (!opts.name.trim() || !opts.email.trim()) {
    return "Name and email are required.";
  }
  if (textTooLong(opts.name, MAX_NAME_LENGTH)) {
    return "That name is too long.";
  }
  if (!isValidEmail(opts.email)) {
    return "Enter a valid email address.";
  }
  if (textTooLong(opts.phone, MAX_PHONE_LENGTH)) {
    return "That phone number is too long.";
  }
  if (
    opts.jobDescription != null &&
    textTooLong(opts.jobDescription, MAX_JOB_LENGTH)
  ) {
    return "That job description is too long.";
  }
  return null;
}

export const RATE_LIMIT_WINDOW_MS = 10 * 60 * 1000;

export function refuseRateLimit(
  key: string,
  limit: number,
  windowMs: number,
  message = "Too many requests. Wait a few minutes and try again.",
): NextResponse | null {
  const now = Date.now();
  const current = buckets.get(key);
  if (!current || current.resetAt <= now) {
    buckets.set(key, { count: 1, resetAt: now + windowMs });
    return null;
  }
  if (current.count >= limit) {
    const retryAfter = Math.max(1, Math.ceil((current.resetAt - now) / 1000));
    return NextResponse.json(
      { error: message },
      { status: 429, headers: { "Retry-After": String(retryAfter) } },
    );
  }
  current.count += 1;
  return null;
}

export function refuseUserRateLimit(
  viewerSub: string,
  route: string,
  limit: number,
  message?: string,
): NextResponse | null {
  return refuseRateLimit(
    `${route}:${viewerSub}`,
    limit,
    RATE_LIMIT_WINDOW_MS,
    message,
  );
}
