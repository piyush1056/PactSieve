const CATEGORY_LABELS = {
  BOND_PENALTY: "Bond",
  NON_COMPETE: "Non-Compete",
  NOTICE_PERIOD: "Notice",
  IP_ASSIGNMENT: "IP",
  COMPENSATION_CTC: "CTC",
  PROBATION_TERMINATION: "Probation",
  OTHER: "Other",
};

const RISK_PRIORITY = {
  HIGH: 0,
  MEDIUM: 1,
  LOW: 2,
  SAFE: 3,
};

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function getErrorStatus(err) {
  const raw = err?.status ?? err?.statusCode ?? err?.cause?.status;
  const num = Number(raw);
  return Number.isFinite(num) ? num : null;
}

function isTimeoutError(err) {
  if (!err) return false;
  if (err.isTimeout === true || err.code === "ETIMEDOUT") return true;
  if (err.name === "TimeoutError" || err.name === "APIConnectionTimeoutError") return true;
  return /timed?\s*out/i.test(String(err.message || ""));
}

function isRetryableError(err) {
  if (isTimeoutError(err)) return true;

  const status = getErrorStatus(err);
  if (status === 429 || (status !== null && status >= 500 && status < 600)) {
    return true;
  }

  return err?.name === "RateLimitError" || err?.name === "InternalServerError";
}

/**
 * Runs an async operation with an AbortController signal and aborts cleanly on timeout.
 */
export async function withTimeout(fn, ms = 25000) {
  const controller = new AbortController();
  let timerId = null;
  let timedOut = false;

  const timeoutError = new Error(`Operation timed out after ${ms}ms`);
  timeoutError.name = "TimeoutError";
  timeoutError.code = "ETIMEDOUT";
  timeoutError.isTimeout = true;
  timeoutError.status = 504;

  const timeoutPromise = new Promise((_, reject) => {
    timerId = setTimeout(() => {
      timedOut = true;
      controller.abort(timeoutError);
      reject(timeoutError);
    }, ms);
  });

  try {
    return await Promise.race([Promise.resolve().then(() => fn(controller.signal)), timeoutPromise]);
  } catch (err) {
    if (timedOut) {
      throw timeoutError;
    }
    throw err;
  } finally {
    clearTimeout(timerId);
  }
}

/**
 * Retries only on 429 rate limits, 5xx errors, or timeouts with exponential backoff (1s, 2s).
 */
export async function withSmartRetry(fn, maxRetries = 2, baseDelayMs = 1000) {
  let lastError;

  for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
    try {
      return await fn(attempt);
    } catch (err) {
      lastError = err;
      if (attempt >= maxRetries || !isRetryableError(err)) {
        throw err;
      }

      const backoffMs = baseDelayMs * 2 ** attempt;
      await sleep(backoffMs);
    }
  }

  throw lastError;
}

/**
 * Compresses audited clauses into a compact <= 4 line summary for downstream context windows.
 */
export function compactContext(clauses = []) {
  if (!Array.isArray(clauses) || clauses.length === 0) {
    return "";
  }

  const ordered = [...clauses].sort(
    (a, b) => (RISK_PRIORITY[a.riskLevel] ?? 9) - (RISK_PRIORITY[b.riskLevel] ?? 9)
  );

  const items = ordered.map((clause) => {
    const id = clause.clauseId || "CL-??";
    const risk = clause.riskLevel || "LOW";
    const category = CATEGORY_LABELS[clause.category] || "Other";
    return `${id} ${risk} ${category}`;
  });

  const maxDetailed = 9;
  const shown = items.slice(0, maxDetailed);
  const lines = [];

  for (let i = 0; i < shown.length; i += 3) {
    lines.push(shown.slice(i, i + 3).join("; "));
  }

  if (items.length > maxDetailed) {
    lines.push(`+${items.length - maxDetailed} more clauses`);
  }

  return lines.join("\n");
}
