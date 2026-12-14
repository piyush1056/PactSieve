import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import OpenAI from "openai";
import { Pinecone } from "@pinecone-database/pinecone";
import MiniSearch from "minisearch";
import { env } from "../../config/env.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const SEED_DATA_PATH = path.join(__dirname, "seed-data", "indian-labor-norms.json");
const BM25_OUTPUT_PATH = path.join(__dirname, "seed-data", "bm25-index.json");
const PINECONE_NAMESPACE = "indian-labor-norms";
const EMBEDDING_MODEL = "text-embedding-3-small";
const BATCH_SIZE = 10;

async function buildAndSaveBm25Index(chunks) {
  const miniSearch = new MiniSearch({
    fields: ["title", "category", "text"],
    storeFields: ["id", "title", "category", "text"],
    idField: "id",
  });

  miniSearch.addAll(chunks);
  await fs.writeFile(BM25_OUTPUT_PATH, JSON.stringify(miniSearch.toJSON(), null, 2), "utf-8");
  console.log(`Saved BM25 MiniSearch index (${chunks.length} docs) to ${BM25_OUTPUT_PATH}`);
}

async function seedPinecone(chunks) {
  const openai = new OpenAI({ apiKey: env.OPENAI_API_KEY });
  const pinecone = new Pinecone({ apiKey: env.PINECONE_API_KEY });

  const { indexes = [] } = await pinecone.listIndexes();
  const indexExists = indexes.some((idx) => idx.name === env.PINECONE_INDEX);

  if (!indexExists) {
    console.log(`Creating Pinecone index "${env.PINECONE_INDEX}"...`);
    await pinecone.createIndex({
      name: env.PINECONE_INDEX,
      dimension: 1536,
      metric: "cosine",
      spec: { serverless: { cloud: "aws", region: "us-east-1" } },
      waitUntilReady: true,
    });
    console.log(`Pinecone index "${env.PINECONE_INDEX}" is ready.`);
  }

  const index = pinecone.index(env.PINECONE_INDEX).namespace(PINECONE_NAMESPACE);

  let totalUpserted = 0;

  for (let i = 0; i < chunks.length; i += BATCH_SIZE) {
    const batch = chunks.slice(i, i + BATCH_SIZE);
    const inputs = batch.map((chunk) => `${chunk.title}\n\n${chunk.text}`);

    const embeddingRes = await openai.embeddings.create({
      model: EMBEDDING_MODEL,
      input: inputs,
    });

    const records = batch.map((chunk, idx) => ({
      id: chunk.id,
      values: embeddingRes.data[idx].embedding,
      metadata: {
        title: chunk.title,
        category: chunk.category,
        text: chunk.text,
      },
    }));

    await index.upsert({ records });
    totalUpserted += records.length;
    console.log(
      `Upserted batch ${Math.floor(i / BATCH_SIZE) + 1} (${totalUpserted}/${chunks.length}) into ${env.PINECONE_INDEX}/${PINECONE_NAMESPACE}`
    );
  }
}

async function main() {
  const raw = await fs.readFile(SEED_DATA_PATH, "utf-8");
  const chunks = JSON.parse(raw);

  if (!Array.isArray(chunks) || chunks.length === 0) {
    throw new Error("Seed data must be a non-empty JSON array");
  }

  await buildAndSaveBm25Index(chunks);
  await seedPinecone(chunks);
  console.log("RAG knowledge base seeding complete.");
}

main().catch((err) => {
  console.error("Failed to seed knowledge base:", err);
  process.exit(1);
});
