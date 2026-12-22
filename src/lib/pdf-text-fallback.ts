import { inflateSync } from "zlib";

const MAX_STREAMS = 80;
const MAX_STREAM_BYTES = 1_500_000;
const MAX_TOTAL_INFLATED_BYTES = 4_000_000;
const MAX_OPERATOR_CHARS = 1_500_000;

function decodePdfLiteral(value: string): string {
  return value.replace(/\\([nrtbf()\\]|[0-7]{1,3})/g, (_match, token: string) => {
    if (token === "n") return "\n";
    if (token === "r") return "\r";
    if (token === "t") return "\t";
    if (token === "b") return "\b";
    if (token === "f") return "\f";
    if (token === "(" || token === ")" || token === "\\") return token;
    return String.fromCharCode(Number.parseInt(token, 8));
  });
}

function decodePdfHex(value: string): string {
  const hex = value.replace(/\s+/g, "");
  const padded = hex.length % 2 === 0 ? hex : `${hex}0`;
  const bytes = Buffer.from(padded, "hex");
  return bytes.toString("latin1");
}

function extractStreams(buffer: Buffer): Buffer[] {
  const latin = buffer.toString("latin1");
  const streams: Buffer[] = [];
  let index = 0;

  while (index < latin.length && streams.length < MAX_STREAMS) {
    const streamAt = latin.indexOf("stream", index);
    if (streamAt < 0) break;
    if (streamAt >= 3 && latin.slice(streamAt - 3, streamAt) === "end") {
      index = streamAt + 6;
      continue;
    }

    let dataStart = streamAt + 6;
    if (latin[dataStart] === "\r") dataStart += 1;
    if (latin[dataStart] === "\n") dataStart += 1;

    const endAt = latin.indexOf("endstream", dataStart);
    if (endAt < 0) break;

    let dataEnd = endAt;
    if (latin[dataEnd - 1] === "\n") dataEnd -= 1;
    if (latin[dataEnd - 1] === "\r") dataEnd -= 1;
    streams.push(buffer.subarray(dataStart, dataEnd));
    index = endAt + 9;
  }

  return streams;
}

function inflateStream(stream: Buffer, remainingBytes: number): string | null {
  if (remainingBytes <= 0) return null;
  const maxOutputLength = Math.min(MAX_STREAM_BYTES, remainingBytes);
  try {
    return inflateSync(stream, { maxOutputLength }).toString("latin1");
  } catch (err) {
    const code =
      err && typeof err === "object" && "code" in err
        ? String((err as { code?: string }).code)
        : "";
    if (code === "ERR_BUFFER_TOO_LARGE" || /maxOutputLength|too large/i.test(String(err))) {
      return null;
    }
    if (stream.length > maxOutputLength) return null;
    return stream.toString("latin1");
  }
}

function textFromOperators(content: string): string {
  const source =
    content.length > MAX_OPERATOR_CHARS
      ? content.slice(0, MAX_OPERATOR_CHARS)
      : content;
  const lines: string[] = [];
  const tj = /\((?:\\.|[^\\)])*\)\s*Tj/g;
  const hexTj = /<([0-9A-Fa-f\s]+)>\s*Tj/g;
  const tjArray = /\[(.*?)\]\s*TJ/g;

  for (const match of source.matchAll(tj)) {
    const literal = match[0].slice(0, match[0].lastIndexOf(")"));
    lines.push(decodePdfLiteral(literal.slice(1)));
  }
  for (const match of source.matchAll(hexTj)) {
    lines.push(decodePdfHex(match[1] ?? ""));
  }
  for (const match of source.matchAll(tjArray)) {
    const parts = [...(match[1] ?? "").matchAll(/\((?:\\.|[^\\)])*\)|<([0-9A-Fa-f\s]+)>/g)];
    const text = parts
      .map((part) =>
        part[0].startsWith("<")
          ? decodePdfHex(part[1] ?? "")
          : decodePdfLiteral(part[0].slice(1, -1)),
      )
      .join("");
    if (text.trim()) lines.push(text);
  }

  return lines.join("\n");
}

/** Read text from a normal text PDF when the PDF.js worker is unavailable. */
export function extractPdfTextFallback(buffer: Buffer): string {
  if (buffer.subarray(0, 5).toString("latin1") !== "%PDF-") return "";
  const texts: string[] = [];
  let inflatedBytes = 0;
  for (const stream of extractStreams(buffer)) {
    const remaining = MAX_TOTAL_INFLATED_BYTES - inflatedBytes;
    if (remaining <= 0) break;
    const inflated = inflateStream(stream, remaining);
    if (inflated == null) continue;
    inflatedBytes += inflated.length;
    const text = textFromOperators(inflated);
    if (text.trim()) texts.push(text);
  }
  return texts.join("\n").trim();
}
