import { formatQuoteBody } from "./email";
import type { BusinessSettings, Quote } from "./types";

function escapePdfText(value: string): string {
  return value.replace(/\\/g, "\\\\").replace(/\(/g, "\\(").replace(/\)/g, "\\)");
}

function wrapLine(line: string, width = 86): string[] {
  if (line.length <= width) return [line];
  const words = line.split(/\s+/);
  const rows: string[] = [];
  let current = "";
  for (const word of words) {
    const next = current ? `${current} ${word}` : word;
    if (next.length > width && current) {
      rows.push(current);
      current = word;
    } else {
      current = next;
    }
  }
  if (current) rows.push(current);
  return rows;
}

/** Build a simple text PDF for the emailed estimate. */
export function buildQuotePdf(
  quote: Quote,
  settings: BusinessSettings,
): Buffer {
  const title = quote.quoteName || "Estimate";
  const body = formatQuoteBody(quote, settings, "customer");
  const lines = [title, "", ...body.split("\n")].flatMap((line) =>
    wrapLine(line),
  );

  const contentLines = ["BT", "/F1 11 Tf", "50 760 Td", "14 TL"];
  lines.forEach((line, index) => {
    const safe = escapePdfText(line);
    contentLines.push(index === 0 ? `(${safe}) Tj` : `T* (${safe}) Tj`);
  });
  contentLines.push("ET");
  const stream = contentLines.join("\n");

  const objects = [
    "1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj",
    "2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj",
    "3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >> endobj",
    `4 0 obj << /Length ${Buffer.byteLength(stream, "utf8")} >> stream\n${stream}\nendstream endobj`,
    "5 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> endobj",
  ];

  let offset = 0;
  const chunks = ["%PDF-1.4\n"];
  offset = Buffer.byteLength(chunks[0], "utf8");
  const offsets = [0];

  for (const object of objects) {
    offsets.push(offset);
    const chunk = `${object}\n`;
    chunks.push(chunk);
    offset += Buffer.byteLength(chunk, "utf8");
  }

  const xrefStart = offset;
  const xref = [
    "xref",
    `0 ${objects.length + 1}`,
    "0000000000 65535 f ",
    ...offsets.slice(1).map((value) => `${String(value).padStart(10, "0")} 00000 n `),
    "trailer",
    `<< /Size ${objects.length + 1} /Root 1 0 R >>`,
    "startxref",
    String(xrefStart),
    "%%EOF",
  ].join("\n");

  return Buffer.from(chunks.join("") + xref, "utf8");
}
