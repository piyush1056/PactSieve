function escapeRegExp(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function redactString(input, { candidateName, flagSet }) {
  let text = input;

  const replaceWithFlag = (regex, replacement, flag) => {
    text = text.replace(regex, (...args) => {
      flagSet.add(flag);
      return typeof replacement === "function" ? replacement(...args) : replacement;
    });
  };

  // 1. Email addresses
  replaceWithFlag(
    /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g,
    "[REDACTED_EMAIL]",
    "LOG_REDACTED_EMAIL"
  );

  // 2. PAN numbers (e.g. ABCDE1234F)
  replaceWithFlag(/\b[A-Z]{5}[0-9]{4}[A-Z]\b/g, "[REDACTED_PAN]", "LOG_REDACTED_PAN");

  // 3. Aadhaar numbers (4-4-4 formatted or contiguous 12-digit blocks starting 2-9)
  replaceWithFlag(/\b\d{4}[\s-]\d{4}[\s-]\d{4}\b/g, "[REDACTED_AADHAAR]", "LOG_REDACTED_AADHAAR");
  replaceWithFlag(
    /(?<![₹$,.\d-])\b[2-9]\d{11}\b(?![,.\d-])/g,
    "[REDACTED_AADHAAR]",
    "LOG_REDACTED_AADHAAR"
  );

  // 4. Phone numbers (country-code prefixed or 10-digit Indian mobile numbers)
  replaceWithFlag(
    /\+\d{1,3}[\s-]?(?:\d[\s-]?){9,11}\d\b/g,
    "[REDACTED_PHONE]",
    "LOG_REDACTED_PHONE"
  );
  replaceWithFlag(
    /(?<!\d)\b[6-9]\d{4}[\s-]?\d{5}\b(?!\d)/g,
    "[REDACTED_PHONE]",
    "LOG_REDACTED_PHONE"
  );

  // 5. Candidate Name (only when explicitly supplied so normal words aren't over-redacted)
  if (candidateName && String(candidateName).trim().length >= 2) {
    const tokens = String(candidateName).trim().split(/\s+/).map(escapeRegExp);
    const nameRegex = new RegExp(`\\b${tokens.join("\\s+")}\\b`, "gi");
    replaceWithFlag(nameRegex, "[REDACTED_NAME]", "LOG_REDACTED_NAME");
  }

  // 6. Salary / CTC figures (currency-prefixed, LPA/Lakhs/Crores, or salary-keyword adjacent numbers)
  replaceWithFlag(
    /(?:₹|Rs\.?|INR)\s*\d+(?:,\d+)*(?:\.\d+)?(?:\s*\/-)?(?:\s*(?:LPA|lacs?|lakhs?|crores?|cr|per\s+(?:annum|month)|p\.?a\.?|p\.?m\.?))?/gi,
    "[REDACTED_SALARY]",
    "LOG_REDACTED_SALARY"
  );
  replaceWithFlag(
    /\b\d+(?:\.\d+)?\s*(?:LPA|lacs?|lakhs?|crores?)(?:\s*(?:per\s+annum|p\.?a\.?))?\b/gi,
    "[REDACTED_SALARY]",
    "LOG_REDACTED_SALARY"
  );
  replaceWithFlag(
    /\b((?:CTC|salary|stipend|compensation|package|remuneration|basic\s+pay|fixed\s+pay|variable\s+pay)(?:\s*(?::|=|-|\bis\b|\bof\b)\s*|\s+))(\d+(?:,\d+)*(?:\.\d+)?(?:\s*(?:per\s+(?:annum|month)|p\.?a\.?|p\.?m\.?))?)\b/gi,
    (_, prefix) => `${prefix}[REDACTED_SALARY]`,
    "LOG_REDACTED_SALARY"
  );

  return text;
}

function scrubValue(value, options) {
  if (typeof value === "string") {
    return redactString(value, options);
  }
  if (Array.isArray(value)) {
    return value.map((item) => scrubValue(item, options));
  }
  if (value && typeof value === "object" && !(value instanceof Date)) {
    // Handle Mongoose documents or custom objects with toObject() cleanly without mutating them
    const plain = typeof value.toObject === "function" ? value.toObject() : value;
    const result = {};
    for (const [key, val] of Object.entries(plain)) {
      result[key] = scrubValue(val, options);
    }
    return result;
  }
  return value;
}

/**
 * Layer 4: Telemetry / log redaction only (never used for user-facing responses).
 * Scrubs PII (Email, Phone, PAN, Aadhaar, optional Candidate Name) and Salary/CTC figures.
 */
export function redactForTelemetry(payload, { candidateName = null } = {}) {
  const flagSet = new Set();
  const cleanPayload = scrubValue(payload, { candidateName, flagSet });
  return {
    cleanPayload,
    flags: Array.from(flagSet),
  };
}
