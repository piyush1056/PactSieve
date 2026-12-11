import mongoose from "mongoose";

const clauseSubSchema = new mongoose.Schema(
  {
    clauseId: { type: String, required: true },
    category: {
      type: String,
      enum: [
        "BOND_PENALTY",
        "NON_COMPETE",
        "NOTICE_PERIOD",
        "IP_ASSIGNMENT",
        "COMPENSATION_CTC",
        "PROBATION_TERMINATION",
        "OTHER",
      ],
      required: true,
    },
    rawText: { type: String, required: true },
    riskLevel: { type: String, enum: ["HIGH", "MEDIUM", "LOW", "SAFE"], default: "LOW" },
    legalBasis: { type: String, default: "" },       // e.g. "Indian Contract Act, Section 27"
    explanation: { type: String, default: "" },
    benchmarkNote: { type: String, default: "" },    // Added during BENCHMARKING state
    negotiationPoint: { type: String, default: "" },
    userSelectedForNegotiation: { type: Boolean, default: false },
    extractedNumbers: {
      bondDurationMonths: { type: Number, default: null },
      penaltyAmountINR: { type: Number, default: null },
      noticePeriodDays: { type: Number, default: null },
    },
  },
  { _id: false }
);

const auditTaskSchema = new mongoose.Schema(
  {
    userId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, index: true },
    fileName: { type: String, required: true },
    fileType: { type: String, enum: ["pdf", "image"], required: true },
    documentType: { type: String, enum: ["OFFER_LETTER", "INTERNSHIP_BOND", "UNKNOWN"], default: "UNKNOWN" },
    rawExtractedText: { type: String, required: true },

    // Harness State Machine
    status: {
      type: String,
      enum: ["PARSING", "AUDITING", "BENCHMARKING", "AWAITING_APPROVAL", "COMPLETED", "FAILED", "BLOCKED"],
      default: "PARSING",
      index: true,
    },

    // Extracted & Audited Clauses
    clauses: { type: [clauseSubSchema], default: [] },

    // DB Checkpoints for Crash Recovery & Resuming
    checkpoints: {
      lastCompletedStep: {
        type: String,
        enum: ["NONE", "PARSING", "AUDITING", "BENCHMARKING", "AWAITING_APPROVAL", "COMPLETED"],
        default: "NONE",
      },
      compactedContext: { type: String, default: "" }, // Short rolling summary to keep token usage small
      retryCount: { type: Number, default: 0 },
      errorMessage: { type: String, default: null },
      updatedAt: { type: Date, default: Date.now },
    },

    // HITL Approval Output
    hitl: {
      approvedAt: { type: Date, default: null },
      userNotes: { type: String, default: "" },
      finalNegotiationEmail: { type: String, default: "" },
    },
  },
  { timestamps: true }
);

const retrievedChunkSchema = new mongoose.Schema(
  {
    chunkId: { type: String, required: true },
    sourceTitle: { type: String, required: true },
    text: { type: String, required: true },
    vectorScore: { type: Number, default: 0 },
    bm25Score: { type: Number, default: 0 },
    rrfScore: { type: Number, default: 0 },
    rerankScore: { type: Number, default: 0 },
  },
  { _id: false }
);

const toolUsageSchema = new mongoose.Schema(
  {
    toolName: { type: String, required: true },
    inputArgs: { type: mongoose.Schema.Types.Mixed },
    outputSummary: { type: String },
    latencyMs: { type: Number, default: 0 },
  },
  { _id: false }
);

const executionTraceSchema = new mongoose.Schema(
  {
    taskId: { type: mongoose.Schema.Types.ObjectId, ref: "AuditTask", required: true, index: true },
    userId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
    stepName: {
      type: String,
      enum: ["INGESTION", "GUARDRAIL_IN", "AUDITING", "BENCHMARKING", "HITL_DRAFT"],
      required: true,
    },
    modelUsed: { type: String, required: true },
    langfuseTraceId: { type: String, default: "" },
    retrievedChunks: { type: [retrievedChunkSchema], default: [] },
    toolsUsed: { type: [toolUsageSchema], default: [] },
    guardrailFlags: { type: [String], default: [] }, // e.g. ["PII_REDACTED_PHONE", "SALARY_MASKED"]
    inputTokens: { type: Number, default: 0 },
    outputTokens: { type: Number, default: 0 },
    latencyMs: { type: Number, default: 0 },
  },
  { timestamps: true }
);
executionTraceSchema.index({ taskId: 1, createdAt: 1 });

export const AuditTask = mongoose.model("AuditTask", auditTaskSchema);
export const ExecutionTrace = mongoose.model("ExecutionTrace", executionTraceSchema);