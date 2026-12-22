import readExcelFile from "read-excel-file/node";
import {
  geminiApiKey,
  generateGeminiText,
  isModelQuotaError,
  throwIfModelFailed,
} from "./model-provider";
import {
  ensurePdfDomPolyfills,
  friendlyPdfError,
} from "./pdf-dom-polyfill";
import { extractPdfTextFallback } from "./pdf-text-fallback";
import { ensurePdfWorker } from "./pdf-worker";
import { withTimeout } from "./with-timeout";

const IMAGE_TYPES = new Set([
  "image/jpeg",
  "image/jpg",
  "image/png",
  "image/webp",
  "image/heic",
  "image/heif",
]);

export function classifyUpload(
  fileName: string,
  mimeType: string,
): "csv" | "excel" | "pdf" | "image" | "text" | "docx" | "unknown" {
  const lower = fileName.toLowerCase();
  if (lower.endsWith(".csv") || mimeType === "text/csv") return "csv";
  if (
    lower.endsWith(".xlsx") ||
    lower.endsWith(".xls") ||
    lower.endsWith(".ods") ||
    mimeType.includes("spreadsheet") ||
    mimeType.includes("excel")
  ) {
    return "excel";
  }
  if (lower.endsWith(".pdf") || mimeType === "application/pdf") return "pdf";
  if (
    IMAGE_TYPES.has(mimeType) ||
    /\.(jpe?g|png|webp|heic|heif)$/i.test(lower)
  ) {
    return "image";
  }
  if (
    lower.endsWith(".docx") ||
    mimeType ===
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
  ) {
    return "docx";
  }
  if (lower.endsWith(".txt") || mimeType.startsWith("text/")) return "text";
  return "unknown";
}

async function docxToText(buffer: Buffer): Promise<string> {
  const mammoth = await import("mammoth");
  const result = await mammoth.extractRawText({ buffer });
  return result.value ?? "";
}

function cellToCsv(value: unknown): string {
  if (value == null) return "";
  const text =
    value instanceof Date ? value.toISOString().slice(0, 10) : String(value);
  if (/[",\n]/.test(text)) return `"${text.replace(/"/g, '""')}"`;
  return text;
}

async function sheetToCsv(buffer: Buffer): Promise<string> {
  const sheets = await readExcelFile(buffer);
  const rows = sheets[0]?.data ?? [];
  return rows.map((row) => row.map(cellToCsv).join(",")).join("\n");
}

async function pdfToText(buffer: Buffer): Promise<string> {
  ensurePdfDomPolyfills();
  try {
    await ensurePdfWorker();
    const { PDFParse } = await import("pdf-parse");
    const parser = new PDFParse({ data: new Uint8Array(buffer) });
    try {
      const result = await parser.getText();
      const text = result.text ?? "";
      if (text.trim()) return text;
    } finally {
      await parser.destroy().catch(() => undefined);
    }
  } catch {
    // Published servers can miss the PDF.js worker file. Fall through.
  }

  const fallback = extractPdfTextFallback(buffer);
  if (fallback.trim()) return fallback;
  throw new Error("Could not read that PDF. Try Excel, CSV, or a clearer file.");
}

async function visionExtract(
  buffer: Buffer,
  mimeType: string,
  apiKey: string,
): Promise<string> {
  const dataUrl = `data:${mimeType};base64,${buffer.toString("base64")}`;
  const response = await fetch("https://api.openai.com/v1/chat/completions", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model: process.env.OPENAI_VISION_MODEL ?? "gpt-4o-mini",
      messages: [
        {
          role: "user",
          content: [
            {
              type: "text",
              text: "Extract price list lines from this photo (printed or handwritten). Return plain CSV with header sku,name,category,unit,price,keywords,notes. Invent simple SKUs if missing. Only include items with a price. No markdown.",
            },
            { type: "image_url", image_url: { url: dataUrl } },
          ],
        },
      ],
    }),
  });
  await throwIfModelFailed(response, "Vision");
  const data = (await response.json()) as {
    choices: { message: { content: string } }[];
  };
  return data.choices[0]?.message?.content ?? "";
}

async function imageToText(
  buffer: Buffer,
  mimeType: string,
  fileName: string,
): Promise<{ text: string; method: string; warnings: string[] }> {
  const warnings: string[] = [];
  const geminiKey = geminiApiKey();
  const openaiKey = process.env.OPENAI_API_KEY;

  if (geminiKey) {
    try {
      const text = await generateGeminiText({
        prompt:
          "Extract price list lines from this photo (printed or handwritten). Return plain CSV with header sku,name,category,unit,price,keywords,notes. Invent simple SKUs if missing. Only include items with a price. No markdown.",
        image: {
          mimeType: mimeType || "image/jpeg",
          base64: buffer.toString("base64"),
        },
      });
      if (text.trim()) {
        return { text, method: "gemini-vision", warnings };
      }
      warnings.push("Gemini vision returned no readable prices; tried OCR next.");
    } catch (err) {
      if (isModelQuotaError(err)) throw err;
      warnings.push("Gemini vision failed; tried OCR next.");
    }
  } else if (openaiKey) {
    try {
      const text = await visionExtract(buffer, mimeType || "image/jpeg", openaiKey);
      if (text.trim()) {
        return { text, method: "openai-vision", warnings };
      }
      warnings.push("Vision returned no readable prices; tried OCR next.");
    } catch (err) {
      if (isModelQuotaError(err)) throw err;
      warnings.push("Vision failed; tried OCR next.");
    }
  } else {
    warnings.push(
      "No GEMINI_API_KEY — using on-device OCR. Handwriting quality may be limited.",
    );
  }

  try {
    const { createWorker } = await import("tesseract.js");
    const worker = await withTimeout(
      createWorker("eng"),
      8000,
      "OCR worker timed out.",
    );
    const {
      data: { text },
    } = await withTimeout(
      worker.recognize(buffer),
      10000,
      "OCR timed out.",
    );
    await worker.terminate().catch(() => undefined);
    return {
      text: text ?? "",
      method: geminiKey || openaiKey ? "tesseract-fallback" : "tesseract",
      warnings,
    };
  } catch {
    warnings.push(
      `Could not read ${fileName}. Upload CSV/Excel, or set GEMINI_API_KEY for photo OCR.`,
    );
    return { text: "", method: "failed", warnings };
  }
}

function normalizeExtractedText(text: string): string {
  const trimmed = text.trim();
  if (!trimmed) return "";
  return trimmed
    .replace(/^```(?:csv|text)?\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();
}

export async function extractUploadText(opts: {
  buffer: Buffer;
  fileName: string;
  mimeType: string;
}): Promise<{ text: string; method: string; warnings: string[] }> {
  const kind = classifyUpload(opts.fileName, opts.mimeType);
  const warnings: string[] = [];
  let text = "";
  let method = String(kind);

  if (kind === "unknown") {
    warnings.push(
      "Unrecognized file type. Use Excel, Google Sheet, CSV, PDF, Google Doc, Word, or a JPG photo.",
    );
  }

  if (kind === "excel") {
    try {
      text = await sheetToCsv(opts.buffer);
    } catch (err) {
      warnings.push(
        err instanceof Error
          ? err.message
          : "Could not read that spreadsheet. Try CSV or a clearer Excel file.",
      );
    }
    method = "excel";
  } else if (kind === "pdf") {
    try {
      text = await withTimeout(
        pdfToText(opts.buffer),
        12000,
        "PDF reading timed out.",
      );
    } catch (err) {
      warnings.push(friendlyPdfError(err));
    }
    method = "pdf-text";
    if (!text.trim()) {
      warnings.push("PDF had no extractable text (maybe a scan). Try a photo upload.");
    }
  } else if (kind === "image") {
    const result = await withTimeout(
      imageToText(
        opts.buffer,
        opts.mimeType || "image/jpeg",
        opts.fileName,
      ),
      15000,
      "Photo reading timed out.",
    ).catch((err) => ({
      text: "",
      method: "timeout",
      warnings: [
        err instanceof Error ? err.message : "Photo reading timed out.",
      ],
    }));
    text = result.text;
    method = result.method;
    warnings.push(...result.warnings);
  } else if (kind === "docx") {
    try {
      text = await withTimeout(
        docxToText(opts.buffer),
        12000,
        "Document reading timed out.",
      );
    } catch (err) {
      warnings.push(
        err instanceof Error ? err.message : "Document reading timed out.",
      );
    }
    method = "docx";
  } else if (kind === "csv" || kind === "text" || kind === "unknown") {
    text = opts.buffer.toString("utf8");
    method = kind === "unknown" ? "raw-text" : kind;
  }

  return {
    text: normalizeExtractedText(text),
    method,
    warnings,
  };
}
