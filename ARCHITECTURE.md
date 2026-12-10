# PactSieve — System Architecture

## System Data Flow & Architecture Diagram

PactSieve runs as a **Modular Monolith**. One Express server handles auth, file ingestion, Hybrid RAG, Guardrails, an in-process MCP Server, and the Agent Harness.

```mermaid
flowchart TD
    UI["React UI: Upload PDF / Screenshot"] -->|"1. POST /api/ingestion/upload + JWT"| MULTER["Multer Memory Buffer"]
    MULTER -->|"2. pdf-parse OR gpt-4o-mini Vision OCR"| SANITIZE["Early PII Masking: sanitizeIds(rawText)<br/>Masks PAN, Aadhaar, Bank Acct -> [REDACTED_ID]<br/>Keeps Name & Salary intact"]
    SANITIZE -->|"3. gpt-4o-mini: Extract Clauses via Zod"| DB[("MongoDB Atlas")]

    UI -->|"4. POST /api/audit/:id/start & GET /stream SSE"| GUARD_IN["Guardrail L1 & L2: Regex + Tool-less Intent Router"]
    GUARD_IN -->|"Blocked / Off-topic"| REJECT["400 / Safe Refusal + Trace Log"]
    GUARD_IN -->|"Allowed"| HARNESS["Express Agent Harness Loop"]

    subgraph HARNESS ["Agent Harness: Checkpointed State Machine"]
        S1["STATE: PARSING"] --> S2["STATE: AUDITING"]
        S2 --> S3["STATE: BENCHMARKING"]
        S3 --> S4["STATE: AWAITING_APPROVAL"]
    end

    S2 -->|"L3: Wrap clause in XML tags"| RAG["Hybrid RAG: Pinecone Vector + MiniSearch BM25"]
    RAG -->|"RRF Fusion -> Top 10"| RERANK["Pinecone Inference: bge-reranker-v2-m3 -> Top 4"]
    RERANK -->|"Grounded Context + gpt-4o"| S2

    S3 -->|"MCP In-Memory Client"| MCP["Local MCP Server: Resources, Prompts, Tools"]
    MCP -->|"Bond Math & Notice Benchmarks"| S3

    HARNESS -->|"Save Checkpoint after every state"| DB
    HARNESS -->|"Emit Live Progress Events"| SSE["SSE Stream -> React Workspace"]
    HARNESS -->|"Step Logs"| GUARD_OUT

    S4 -->|"Pause & Show Risk Cards"| UI
    UI -->|"5. POST /api/audit/:id/approve + User Edits"| HITL["HITL Service: Draft Final Negotiation Email"]

    HITL -->|"6a. Save COMPLETED & Return Unredacted<br/>Copy-Paste-Ready Email"| UI
    HITL -->|"6b. Trace Payload"| GUARD_OUT["Guardrail L4: Output Redactor<br/>Masks Salary + Personal Identifiers"]
    GUARD_OUT -->|"7. Store Redacted Logs Only"| OBS["ExecutionTrace (MongoDB) + Langfuse"]

```

### How a request moves end-to-end:

1. **Ingestion & Sanitization**
   * User uploads an offer letter (PDF or screenshot).
   * Ingestion pulls out raw text (`pdf-parse` or `gpt-4o-mini` Vision), immediately runs `sanitizeIds(rawText)` to mask PAN, Aadhaar, and Bank Account numbers (`[REDACTED_ID]`) while keeping Name and Salary intact, and structures individual clauses using `gpt-4o-mini` + Zod.

2. **Audit Initialization**
   * User starts the audit and opens an SSE connection for live updates.

3. **Input Guardrails**
   * Input Guardrails check for prompt injection and confirm the document is actually a tech offer letter or internship bond.

4. **Agent Harness Execution**
   * The Agent Harness runs step by step (`PARSING` -> `AUDITING` -> `BENCHMARKING` -> `AWAITING_APPROVAL`), saving a checkpoint to MongoDB after each stage.

5. **Clause Auditing**
   * During `AUDITING`, each clause is wrapped in `<contract_clause>` XML tags, matched against Indian labor law chunks using Hybrid RAG + Pinecone Rerank, and audited by `gpt-4o`.

6. **Benchmarking**
   * During `BENCHMARKING`, the harness calls the local MCP server tools to calculate bond fairness and notice-period norms.

7. **Human-in-the-Loop (HITL) Pause**
   * The harness pauses at `AWAITING_APPROVAL`. The user reviews flagged clauses, picks which ones to negotiate, and clicks Approve.

8. **Negotiation Generation & Trace Redaction**
   * The HITL endpoint generates the negotiation email, marks the task `COMPLETED`, returns the unredacted copy-paste-ready email to the user, and runs Output PII/Salary redaction strictly on the trace payload saved to `ExecutionTrace` (MongoDB) and Langfuse.git



