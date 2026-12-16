import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import MiniSearch from "minisearch";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const SEED_DATA_PATH = path.join(__dirname, "seed-data", "indian-labor-norms.json");

// Strip common grammar filler so long contract clauses don't match unrelated chunks on words like "the" or "shall".
// Keep words like "not", "during", and "after" because they change legal meaning (e.g. during vs post-employment).
const STOPWORDS = new Set([
  "a",
  "an",
  "and",
  "are",
  "as",
  "at",
  "be",
  "been",
  "being",
  "by",
  "for",
  "from",
  "has",
  "have",
  "had",
  "he",
  "her",
  "his",
  "in",
  "is",
  "it",
  "its",
  "may",
  "of",
  "on",
  "or",
  "our",
  "shall",
  "she",
  "such",
  "that",
  "the",
  "their",
  "them",
  "they",
  "this",
  "these",
  "those",
  "to",
  "was",
  "we",
  "were",
  "will",
  "with",
  "you",
  "your",
]);

// Indexing 28 chunks from JSON at startup (~1 ms) avoids stale pre-built index files if norms are edited.
const rawChunks = JSON.parse(fs.readFileSync(SEED_DATA_PATH, "utf-8"));
const chunkById = new Map(rawChunks.map((chunk) => [chunk.id, chunk]));

const miniSearch = new MiniSearch({
  fields: ["title", "text", "category"],
  storeFields: ["id", "title", "category", "text"],
  idField: "id",
});

miniSearch.addAll(rawChunks);

function buildSearchQuery(rawQuery) {
  const normalized = String(rawQuery || "").trim();
  if (!normalized) return "";

  const tokens = normalized
    .replace(/[^\w\s-]/g, " ")
    .split(/\s+/)
    .filter((token) => token.length > 0 && !STOPWORDS.has(token.toLowerCase()));

  return tokens.length > 0 ? tokens.join(" ") : normalized;
}

export function getChunkById(chunkId) {
  return chunkById.get(chunkId) || null;
}

export function searchBm25(query, { category = null, topK = 10 } = {}) {
  const searchQuery = buildSearchQuery(query);
  if (!searchQuery) return [];

  const results = miniSearch.search(searchQuery, {
    boost: { title: 2, category: 1.5 },
    // Only enable fuzzy/prefix matching on longer words so short tokens like "2" don't match "2020" or "2025".
    fuzzy: (term) => (term.length >= 5 ? 0.2 : false),
    prefix: (term) => term.length >= 4,
    combineWith: "OR",
    // Gently boost the predicted category instead of hard-filtering, so cross-category laws still surface.
    ...(category && category !== "OTHER"
      ? {
          boostDocument: (_docId, _term, storedFields) =>
            storedFields?.category === category ? 1.35 : 1,
        }
      : {}),
  });

  return results.slice(0, topK).map((hit) => ({
    chunkId: hit.id,
    sourceTitle: hit.title,
    text: hit.text,
    bm25Score: hit.score,
  }));
}
