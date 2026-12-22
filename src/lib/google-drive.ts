const ALLOWED_HOSTS = new Set([
  "docs.google.com",
  "drive.google.com",
  "drive.usercontent.google.com",
]);

const MAX_BYTES = 12 * 1024 * 1024;

export type DriveFetchResult = {
  buffer: Buffer;
  fileName: string;
  mimeType: string;
  sourceUrl: string;
};

function hostAllowed(url: URL): boolean {
  const host = url.hostname.toLowerCase();
  return ALLOWED_HOSTS.has(host) || host.endsWith(".googleusercontent.com");
}

export function parseGoogleSourceUrl(raw: string): {
  kind: "sheet" | "doc" | "file";
  id: string;
  sourceUrl: string;
  fetchUrl: string;
  fileName: string;
} | null {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    return null;
  }
  if (url.protocol !== "https:" || !hostAllowed(url)) return null;

  const sheet = url.pathname.match(/\/spreadsheets\/d\/([a-zA-Z0-9_-]+)/);
  if (sheet?.[1]) {
    return {
      kind: "sheet",
      id: sheet[1],
      sourceUrl: raw.trim(),
      fetchUrl: `https://docs.google.com/spreadsheets/d/${sheet[1]}/export?format=xlsx`,
      fileName: `google-sheet-${sheet[1]}.xlsx`,
    };
  }

  const doc = url.pathname.match(/\/document\/d\/([a-zA-Z0-9_-]+)/);
  if (doc?.[1]) {
    return {
      kind: "doc",
      id: doc[1],
      sourceUrl: raw.trim(),
      fetchUrl: `https://docs.google.com/document/d/${doc[1]}/export?format=txt`,
      fileName: `google-doc-${doc[1]}.txt`,
    };
  }

  const file =
    url.pathname.match(/\/file\/d\/([a-zA-Z0-9_-]+)/) ||
    (url.searchParams.get("id")
      ? [null, url.searchParams.get("id")]
      : null);
  if (file?.[1]) {
    return {
      kind: "file",
      id: file[1],
      sourceUrl: raw.trim(),
      fetchUrl: `https://drive.google.com/uc?export=download&id=${file[1]}`,
      fileName: `google-drive-${file[1]}`,
    };
  }

  return null;
}

function looksLikeLoginPage(buffer: Buffer, mimeType: string): boolean {
  if (!mimeType.includes("text/html") && !mimeType.includes("text/plain")) {
    const head = buffer.subarray(0, 200).toString("utf8").toLowerCase();
    if (!head.includes("<html") && !head.includes("<!doctype")) return false;
  }
  const text = buffer.subarray(0, 4000).toString("utf8").toLowerCase();
  return (
    text.includes("accounts.google.com") ||
    text.includes("sign in") ||
    text.includes("servicelogin") ||
    text.includes("you need access")
  );
}

export async function fetchGoogleSource(
  rawUrl: string,
): Promise<DriveFetchResult> {
  const parsed = parseGoogleSourceUrl(rawUrl);
  if (!parsed) {
    throw new Error(
      "Use a Google Doc, Google Sheet, or Google Drive link.",
    );
  }

  const response = await fetch(parsed.fetchUrl, {
    redirect: "follow",
    headers: { Accept: "*/*" },
  });
  if (!response.ok) {
    throw new Error(
      `Could not read that Google file (${response.status}). Share it as anyone with the link, or connect Google.`,
    );
  }

  const finalUrl = new URL(response.url);
  if (!hostAllowed(finalUrl)) {
    throw new Error("That link redirected away from Google Drive.");
  }

  const mimeType =
    response.headers.get("content-type")?.split(";")[0]?.trim() ||
    "application/octet-stream";
  const buffer = Buffer.from(await response.arrayBuffer());
  if (buffer.byteLength === 0) {
    throw new Error("That Google file was empty.");
  }
  if (buffer.byteLength > MAX_BYTES) {
    throw new Error("That Google file is too large (max 12 MB).");
  }
  if (looksLikeLoginPage(buffer, mimeType)) {
    throw new Error(
      "That Google file is private. Share it as anyone with the link. Watching a private Drive file needs a Google connection.",
    );
  }

  const disposition = response.headers.get("content-disposition") || "";
  const named = disposition.match(/filename\*?=(?:UTF-8''|")?([^\";]+)/i);
  const fileName = named?.[1]
    ? decodeURIComponent(named[1].replace(/"/g, ""))
    : parsed.fileName;

  return {
    buffer,
    fileName,
    mimeType,
    sourceUrl: parsed.sourceUrl,
  };
}
