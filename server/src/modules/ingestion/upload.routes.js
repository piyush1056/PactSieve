import { Router } from "express";
import multer from "multer";
import { requireAuth } from "../auth/auth.routes.js";
import { ingestDocument } from "./extract.service.js";

const router = Router();

const ALLOWED_IMAGE_TYPES = new Set(["image/png", "image/jpeg", "image/jpg", "image/webp"]);

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024 },
});

router.post("/upload", requireAuth, upload.single("file"), async (req, res, next) => {
  try {
    if (!req.file) {
      return res.status(400).json({ error: "File is required (field name: 'file')" });
    }

    let fileType;
    if (req.file.mimetype === "application/pdf") {
      fileType = "pdf";
    } else if (ALLOWED_IMAGE_TYPES.has(req.file.mimetype)) {
      fileType = "image";
    } else {
      return res.status(400).json({
        error: "Unsupported file type. Upload a PDF or PNG/JPEG/WEBP image.",
      });
    }

    const result = await ingestDocument({
      userId: req.user.id,
      file: req.file,
      fileType,
    });

    return res.status(201).json(result);
  } catch (err) {
    next(err);
  }
});

export default router;
