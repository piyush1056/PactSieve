import { z } from "zod";

// 1. Extracted Clause Contract (used by gpt-4o-mini during Ingestion)
export const ExtractedClauseSchema = z.object({
  clauseId: z.string().describe("Short unique ID like CL-01, CL-02"),
  category: z.enum([
    "BOND_PENALTY",
    "NON_COMPETE",
    "NOTICE_PERIOD",
    "IP_ASSIGNMENT",
    "COMPENSATION_CTC",
    "PROBATION_TERMINATION",
    "OTHER",
  ]),
  rawText: z.string().describe("Exact wording copied from the offer letter or bond"),
  extractedNumbers: z.object({
    bondDurationMonths: z.number().nullable(),
    penaltyAmountINR: z.number().nullable(),
    noticePeriodDays: z.number().nullable(),
  }),
});

export const DocumentExtractionSchema = z.object({
  documentType: z.enum(["OFFER_LETTER", "INTERNSHIP_BOND", "UNKNOWN"]),
  roleTitle: z.string().nullable(),
  clauses: z.array(ExtractedClauseSchema),
});

// 2. Risk Audit Output Contract (used by gpt-4o during AUDITING)
export const RiskAuditOutputSchema = z.object({
  clauseId: z.string(),
  riskLevel: z.enum(["HIGH", "MEDIUM", "LOW", "SAFE"]),
  legalBasis: z.string().describe("Specific Indian law or norm from retrieved context, or 'General Tech Industry Norm'"),
  explanation: z.string().describe("Plain English explanation of why this clause is risky or safe"),
  negotiationPoint: z.string().describe("Concrete, polite counter-proposal for HR"),
  citedChunkIds: z.array(z.string()).describe("Chunk IDs from RAG context used to support this finding"),
});

// 3. Tool-less Intent Router Contract (used by gpt-4o-mini in Guardrail Layer 2)
export const IntentRouterSchema = z.object({
  isAllowed: z.boolean(),
  intent: z.enum([
    "TECH_OFFER_AUDIT",
    "INTERNSHIP_BOND_AUDIT",
    "NEGOTIATION_HELP",
    "OUT_OF_SCOPE_DOCUMENT",
    "PROMPT_INJECTION_ATTEMPT",
  ]),
  reason: z.string().describe("One-sentence reason for allowing or blocking"),
});

// 4. Evaluator LLM-as-a-Judge Contract (used by gpt-4o in node --test Evals)
export const EvaluatorJudgeSchema = z.object({
  groundednessScore: z.number().int().min(1).max(5).describe("Does the audit only cite facts present in the retrieved law chunks?"),
  accuracyScore: z.number().int().min(1).max(5).describe("Does the risk level match Indian labor/contract norms?"),
  actionabilityScore: z.number().int().min(1).max(5).describe("Is the negotiation advice polite, realistic, and specific?"),
  hallucinationDetected: z.boolean(),
  verdict: z.enum(["PASS", "FAIL"]),
  critique: z.string().describe("Short explanation of strengths or mistakes"),
});