import OpenAI from "openai";
import { Pinecone } from "@pinecone-database/pinecone";
import { env } from "../../config/env.js";
import { getChunkById, searchBm25 } from "./bm25.store.js";

const openai = new OpenAI({ apiKey: env.OPENAI_API_KEY });
const pc = new Pinecone({ apiKey: env.PINECONE_API_KEY });

const PINECONE_NAMESPACE = "indian-labor-norms";
const EMBEDDING_MODEL = "text-embedding-3-small";
const RERANK_MODEL = "bge-reranker-v2-m3";
const RRF_K = 60;
const CANDIDATE_LIMIT = 10;

async function searchVector(query, { category = null, topK = CANDIDATE_LIMIT } = {}) {
  const embeddingInput =
    category && category !== "OTHER"
      ? `[${category.replace(/_/g, " ")}] ${query}`
      : query;

  const embeddingRes = await openai.embeddings.create({
    model: EMBEDDING_MODEL,
    input: embeddingInput,
  });

  const vector = embeddingRes.data?.[0]?.embedding;
  if (!vector) {
    return [];
  }

  const index = pc.index(env.PINECONE_INDEX).namespace(PINECONE_NAMESPACE);
  // Query across all categories (no hard metadata filter) so relevant cross-category laws aren't excluded.
  const queryRes = await index.query({
    vector,
    topK,
    includeMetadata: true,
  });

  return (queryRes.matches || []).map((match) => {
    const fallbackChunk = getChunkById(match.id);
    return {
      chunkId: match.id,
      sourceTitle: match.metadata?.title || fallbackChunk?.title || "",
      text: match.metadata?.text || fallbackChunk?.text || "",
      vectorScore: match.score ?? 0,
    };
  });
}

// Combine vector and BM25 rankings using Reciprocal Rank Fusion: 1 / (60 + rank).
// Using rank positions instead of raw scores lets us fairly merge cosine similarity with BM25 scores.
function mergeWithRrf(vectorHits, bm25Hits, limit = CANDIDATE_LIMIT) {
  const merged = new Map();

  const ensureEntry = (hit) => {
    if (!merged.has(hit.chunkId)) {
      merged.set(hit.chunkId, {
        chunkId: hit.chunkId,
        sourceTitle: hit.sourceTitle,
        text: hit.text,
        vectorScore: 0,
        bm25Score: 0,
        rrfScore: 0,
        rerankScore: 0,
      });
    }
    return merged.get(hit.chunkId);
  };

  vectorHits.forEach((hit, idx) => {
    const entry = ensureEntry(hit);
    const rankVector = idx + 1;
    entry.vectorScore = hit.vectorScore ?? 0;
    entry.rrfScore += 1 / (RRF_K + rankVector);
  });

  bm25Hits.forEach((hit, idx) => {
    const entry = ensureEntry(hit);
    const rankBm25 = idx + 1;
    entry.bm25Score = hit.bm25Score ?? 0;
    entry.rrfScore += 1 / (RRF_K + rankBm25);
  });

  return Array.from(merged.values())
    .sort((a, b) => b.rrfScore - a.rrfScore)
    .slice(0, limit);
}

export async function retrieveLegalContext({ query, category = null, topK = 4 } = {}) {
  const cleanQuery = String(query || "").trim();
  if (!cleanQuery) return [];

  const [vectorHits, bm25Hits] = await Promise.all([
    searchVector(cleanQuery, { category, topK: CANDIDATE_LIMIT }),
    Promise.resolve(searchBm25(cleanQuery, { category, topK: CANDIDATE_LIMIT })),
  ]);

  const candidates = mergeWithRrf(vectorHits, bm25Hits, CANDIDATE_LIMIT);
  if (candidates.length === 0) return [];

  const finalTopN = Math.min(topK, candidates.length);

  try {
    // Include the legal title in the text sent to the reranker for better context, while returning the original text below.
    const rerankDocs = candidates.map((chunk) => ({
      id: chunk.chunkId,
      text: chunk.sourceTitle ? `${chunk.sourceTitle}: ${chunk.text}` : chunk.text,
    }));

    const rerankRes = await pc.inference.rerank({
      model: RERANK_MODEL,
      query: cleanQuery,
      documents: rerankDocs,
      topN: finalTopN,
      returnDocuments: true,
      rankFields: ["text"],
    });

    if (!rerankRes?.data || rerankRes.data.length === 0) {
      return candidates.slice(0, finalTopN);
    }

    return rerankRes.data
      .filter((item) => candidates[item.index])
      .slice(0, finalTopN)
      .map((item) => {
        const candidate = candidates[item.index];
        return {
          chunkId: candidate.chunkId,
          sourceTitle: candidate.sourceTitle,
          text: candidate.text,
          vectorScore: candidate.vectorScore,
          bm25Score: candidate.bm25Score,
          rrfScore: candidate.rrfScore,
          rerankScore: item.score ?? 0,
        };
      });
  } catch (err) {
    // Graceful fallback: if Pinecone's hosted reranker hits a transient error or rate limit, keep the RRF order instead of failing the audit.
    console.warn("Pinecone rerank failed, falling back to top RRF results:", err.message);
    return candidates.slice(0, finalTopN);
  }
}
