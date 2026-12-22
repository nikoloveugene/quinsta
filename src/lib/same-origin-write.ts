export const SAME_ORIGIN_WRITE_HEADER = "x-quinsta-request";
export const SAME_ORIGIN_WRITE_VALUE = "1";

export function sameOriginWriteHeaders(headers?: HeadersInit): Headers {
  const next = new Headers(headers);
  next.set(SAME_ORIGIN_WRITE_HEADER, SAME_ORIGIN_WRITE_VALUE);
  return next;
}
