import OpenAI from "openai";
import { zodTextFormat } from "openai/helpers/zod";
import { PDFParse } from "pdf-parse";
import { env } from "../../config/env.js";
import { DocumentExtractionSchema } from "../../shared/schemas.js";
import { AuditTask } from "../agent-harness/audit.models.js";
import { wrapClauseXml } from "../guardrails/input.guard.js";

const openai = new OpenAI({ apiKey: env.OPENAI_API_KEY });

/**
 * Masks PAN, Aadhaar, and Bank Account numbers while keeping candidate name and salary intact.
 */
export function sanitizeIds(rawText) {
  let maskedIdCount = 0;
  let text = String(rawText || "");

  const replaceAndCount = (regex, replacer) => {
    text = text.replace(regex, (...args) => {
      maskedIdCount += 1;
      return typeof replacer === "function" ? replacer(...args) : replacer;
    });
  };

  // 1. Indian PAN: 5 uppercase letters + 4 digits + 1 uppercase letter
  replaceAndCount(/\b[A-Z]{5}[0-9]{4}[A-Z]\b/g, "[REDACTED_ID]");

  // 2. Aadhaar formatted in 4-4-4 digit blocks (spaces or hyphens)
  replaceAndCount(/\b\d{4}[\s-]\d{4}[\s-]\d{4}\b/g, "[REDACTED_ID]");

  // 3. Bank Account numbers (9-18 digits) near banking keywords
  replaceAndCount(
    /\b((?:account|acct|a\/c|acc\.?|bank\s*(?:no|number|#)?|ifsc)[\s:.\-#a-z]{0,25}?)(\d{9,18})\b/gi,
    (_, prefix) => `${prefix}[REDACTED_ID]`
  );

  // 4. Phone numbers with country code (e.g. +91 9876543210, +91-98765-43210, +919876543210)
  replaceAndCount(/\+\d{1,3}[\s-]?(?:\d[\s-]?){9,11}\d\b/g, "[REDACTED_ID]");

  // 5. Isolated 11-18 digit blocks without currency symbols, commas, decimals, or date hyphens
  replaceAndCount(/(?<![₹$,.\d-])\b\d{11,18}\b(?![,.\d-])/g, "[REDACTED_ID]");

  return { sanitizedText: text, maskedIdCount };
}

async function extractTextFromPdf(buffer) {
  const parser = new PDFParse({ data: buffer });
  try {
    const result = await parser.getText();
    return (result.text || "").trim();
  } finally {
    await parser.destroy();
  }
}

async function extractTextFromImage(buffer, mimeType) {
  const base64 = buffer.toString("base64");
  const response = await openai.responses.create({
    model: env.OPENAI_INGESTION_MODEL,
    store: false,
    instructions:
      "You are an OCR assistant. Extract all visible text from the provided employment offer letter or internship bond image verbatim, preserving paragraphs, headings, and numbers.",
    input: [
      {
        role: "user",
        content: [
          {
            type: "input_text",
            text: "Extract all text from this document image verbatim.",
          },
          {
            type: "input_image",
            image_url: `data:${mimeType};base64,${base64}`,
            detail: "auto",
          },
        ],
      },
    ],
  });

  return (response.output_text || "").trim();
}

async function extractClausesWithLlm(sanitizedText) {
  const response = await openai.responses.parse({
    model: env.OPENAI_INGESTION_MODEL,
    store: false,
    instructions:
      "You are a legal document parser for Indian tech offer letters and internship bonds. Classify the documentType, extract roleTitle if present, and split the contract into distinct clauses with sequential clauseIds (CL-01, CL-02, ...), category, verbatim rawText, and extractedNumbers.",
    input: wrapClauseXml("document", sanitizedText),
    text: {
      format: zodTextFormat(DocumentExtractionSchema, "doc_extract"),
    },
  });

  const refusalItem = response.output
    ?.flatMap((item) => (item.type === "message" ? item.content || [] : []))
    .find((part) => part.type === "refusal");

  const parsed = response.output_parsed;
  if (refusalItem || !parsed) {
    throw new Error(refusalItem?.refusal || "Failed to extract structured clauses from document");
  }
  return parsed;
}

export async function ingestDocument({ userId, file, fileType }) {
  let rawText = "";

  if (fileType === "pdf") {
    rawText = await extractTextFromPdf(file.buffer);
    if (rawText.length < 80) {
      const err = new Error(
        "Extracted PDF text is under 80 characters (likely a scanned PDF). Please upload a clear screenshot instead."
      );
      err.status = 422;
      throw err;
    }
  } else {
    rawText = await extractTextFromImage(file.buffer, file.mimetype);
    if (rawText.length < 20) {
      const err = new Error("Could not extract readable text from the uploaded image.");
      err.status = 422;
      throw err;
    }
  }

  const { sanitizedText, maskedIdCount } = sanitizeIds(rawText);
  const extracted = await extractClausesWithLlm(sanitizedText);

  const task = await AuditTask.create({
    userId,
    fileName: file.originalname,
    fileType,
    documentType: extracted.documentType,
    rawExtractedText: sanitizedText,
    status: "PARSING",
    clauses: extracted.clauses,
    checkpoints: {
      lastCompletedStep: "PARSING",
      updatedAt: new Date(),
    },
  });

  return {
    taskId: task._id.toString(),
    documentType: task.documentType,
    clauseCount: task.clauses.length,
    clauses: task.clauses,
    maskedIdCount,
  };
}
