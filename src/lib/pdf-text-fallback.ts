import { inflateSync } from "zlib";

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

  while (index < latin.length) {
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

function inflateStream(stream: Buffer): string {
  try {
    return inflateSync(stream).toString("latin1");
  } catch {
    return stream.toString("latin1");
  }
}

function textFromOperators(content: string): string {
  const lines: string[] = [];
  const tj = /\((?:\\.|[^\\)])*\)\s*Tj/g;
  const hexTj = /<([0-9A-Fa-f\s]+)>\s*Tj/g;
  const tjArray = /\[(.*?)\]\s*TJ/g;

  for (const match of content.matchAll(tj)) {
    const literal = match[0].slice(0, match[0].lastIndexOf(")"));
    lines.push(decodePdfLiteral(literal.slice(1)));
  }
  for (const match of content.matchAll(hexTj)) {
    lines.push(decodePdfHex(match[1] ?? ""));
  }
  for (const match of content.matchAll(tjArray)) {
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
  return extractStreams(buffer)
    .map((stream) => textFromOperators(inflateStream(stream)))
    .filter((text) => text.trim())
    .join("\n")
    .trim();
}
