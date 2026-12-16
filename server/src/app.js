import express from "express";
import cors from "cors";
import mongoose from "mongoose";
import fs from "node:fs/promises";
import path from "node:path";
import authRoutes from "./modules/auth/auth.routes.js";
import uploadRoutes from "./modules/ingestion/upload.routes.js";

const app = express();

app.use(cors());
app.use(express.json({ limit: "2mb" }));

app.use("/api/auth", authRoutes);
app.use("/api/ingestion", uploadRoutes);

app.get("/api/health", (req, res) => {
  const db = mongoose.connection.readyState === 1 ? "connected" : "disconnected";
  res.json({ status: "ok", db });
});

app.get("/api/evals/latest", async (req, res, next) => {
  try {
    const reportPath = path.resolve(process.cwd(), "eval-report.json");
    const raw = await fs.readFile(reportPath, "utf-8");
    res.json(JSON.parse(raw));
  } catch (err) {
    if (err.code === "ENOENT") {
      return res.json({ runs: [] });
    }
    next(err);
  }
});

app.use((err, req, res, next) => {
  const status = err.status || err.statusCode || 500;
  const message = err.message || "Internal Server Error";
  res.status(status).json({ error: message });
});

export default app;
