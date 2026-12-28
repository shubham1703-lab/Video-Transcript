import "dotenv/config";
import express, { type Request, type Response } from "express";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { GoogleGenAI } from "@google/genai";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const isProduction = process.env.NODE_ENV === "production";

// Audio transcription requires v1beta (SDK 3.0+ defaults to v1).
const audioAi = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  apiVersion: "v1beta",
  httpOptions: {
    headers: {
      "User-Agent": "aistudio-build",
    },
  },
});

const ALLOWED_MIME_TYPES = new Set([
  "audio/wav",
  "audio/x-wav",
  "audio/wave",
  "audio/mp3",
  "audio/mpeg",
  "audio/webm",
  "audio/ogg",
  "audio/mp4",
  "audio/m4a",
  "audio/x-m4a",
  "audio/aac",
  "audio/flac",
  "video/mp4",
  "video/webm",
  "video/quicktime",
]);

function normalizeMimeType(raw: string): string {
  const cleaned = raw.split(";")[0]?.trim().toLowerCase() ?? "";
  if (cleaned === "audio/x-wav" || cleaned === "audio/wave") return "audio/wav";
  if (cleaned === "audio/x-m4a") return "audio/mp4";
  if (cleaned === "audio/m4a") return "audio/mp4";
  if (cleaned === "audio/mp3") return "audio/mpeg";
  return cleaned;
}

function splitIntoParagraphSegments(
  text: string,
  chunkStartSec: number,
  chunkEndSec: number,
): Array<{ startSec: number; endSec: number; text: string }> {
  const cleaned = text.trim();
  if (!cleaned) return [];

  const duration = Math.max(1, chunkEndSec - chunkStartSec);

  // Split by explicit paragraph breaks first, or group sentences cleanly for readability
  const rawParagraphs = cleaned
    .split(/\n{2,}/)
    .map((p) => p.replace(/\s+/g, " ").trim())
    .filter(Boolean);

  let blocks: string[] = [];
  if (rawParagraphs.length > 1) {
    blocks = rawParagraphs;
  } else {
    const sentences = cleaned
      .replace(/\s+/g, " ")
      .match(/[^.!?]+[.!?]+(?:\s|$)|[^.!?]+$/g);
    if (!sentences || sentences.length <= 3) {
      blocks = [cleaned.replace(/\s+/g, " ")];
    } else {
      let current = "";
      for (const s of sentences) {
        const next = current ? `${current} ${s.trim()}` : s.trim();
        if (current && next.length > 280) {
          blocks.push(current);
          current = s.trim();
        } else {
          current = next;
        }
      }
      if (current) blocks.push(current);
    }
  }

  const totalChars = Math.max(
    1,
    blocks.reduce((sum, b) => sum + b.length, 0),
  );
  let cursor = chunkStartSec;

  return blocks.map((block, idx) => {
    const share = (block.length / totalChars) * duration;
    const startSec = idx === 0 ? chunkStartSec : cursor;
    const endSec =
      idx === blocks.length - 1
        ? chunkEndSec
        : Math.min(chunkEndSec, startSec + Math.max(1, share));
    cursor = endSec;
    return {
      startSec: Math.round(startSec * 100) / 100,
      endSec: Math.round(endSec * 100) / 100,
      text: block,
    };
  });
}

function getFriendlyError(err: unknown): { status: number; message: string } {
  const rawMsg =
    err instanceof Error ? err.message : String(err ?? "Unknown server error");
  const statusCandidate =
    typeof err === "object" && err !== null && "status" in err
      ? Number((err as { status: unknown }).status)
      : 0;

  if (
    rawMsg.includes("API_KEY_INVALID") ||
    rawMsg.includes("PERMISSION_DENIED") ||
    statusCandidate === 403
  ) {
    return {
      status: 403,
      message:
        "Transcription service authentication failed. Please check your Gemini API key in Settings > Secrets.",
    };
  }
  if (rawMsg.includes("RESOURCE_EXHAUSTED") || statusCandidate === 429) {
    return {
      status: 429,
      message:
        "Transcription rate limit or quota reached. Please wait a moment and try again, or verify your key in Settings > Secrets.",
    };
  }
  if (statusCandidate === 400 || rawMsg.includes("INVALID_ARGUMENT")) {
    return {
      status: 400,
      message:
        "The audio segment could not be processed. Try converting the file to MP4, MP3, or WAV.",
    };
  }
  return {
    status: statusCandidate >= 400 && statusCandidate < 600 ? statusCandidate : 500,
    message: rawMsg || "Transcription failed on the server.",
  };
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: "35mb" }));

  app.get("/api/health", (_req: Request, res: Response) => {
    res.json({
      ok: true,
      model: "gemini-3.5-transcribe",
      hasApiKey: Boolean(process.env.GEMINI_API_KEY),
    });
  });

  app.post("/api/transcribe", async (req: Request, res: Response) => {
    try {
      if (!process.env.GEMINI_API_KEY) {
        res.status(503).json({
          error:
            "GEMINI_API_KEY is not configured. Please add your API key in Settings > Secrets to transcribe uploaded files.",
        });
        return;
      }

      const body = req.body as {
        audioBase64?: unknown;
        mimeType?: unknown;
        chunkStartSec?: unknown;
        chunkEndSec?: unknown;
        previousContext?: unknown;
      };

      const audioBase64 =
        typeof body.audioBase64 === "string" ? body.audioBase64.trim() : "";
      const rawMime =
        typeof body.mimeType === "string" ? body.mimeType.trim() : "";
      const chunkStartSec =
        typeof body.chunkStartSec === "number" &&
        Number.isFinite(body.chunkStartSec) &&
        body.chunkStartSec >= 0
          ? body.chunkStartSec
          : 0;
      const chunkEndSec =
        typeof body.chunkEndSec === "number" &&
        Number.isFinite(body.chunkEndSec) &&
        body.chunkEndSec > chunkStartSec
          ? body.chunkEndSec
          : chunkStartSec + 60;
      const previousContext =
        typeof body.previousContext === "string"
          ? body.previousContext.slice(-400).trim()
          : "";

      if (!audioBase64) {
        res.status(400).json({ error: "Missing audioBase64 payload." });
        return;
      }
      if (!ALLOWED_MIME_TYPES.has(rawMime.split(";")[0]?.trim().toLowerCase() ?? "")) {
        res.status(400).json({
          error: `Unsupported media format (${rawMime || "unknown"}). Use WAV, MP3, M4A, WEBM, OGG, MP4, or MOV.`,
        });
        return;
      }

      const mimeType = normalizeMimeType(rawMime);
      const isVideo = mimeType.startsWith("video/");

      const instruction = previousContext
        ? `Transcribe this lecture audio accurately with natural punctuation and paragraph breaks. Do not summarize or add commentary. If no speech is audible, return an empty string. For continuity, the previous excerpt ended with: "${previousContext}"`
        : "Transcribe this lecture audio accurately with natural punctuation and paragraph breaks. Do not summarize or add commentary. If no speech is audible, return an empty string.";

      const interaction = await audioAi.interactions.create({
        model: "gemini-3.5-transcribe",
        input: [
          {
            type: isVideo ? "video" : "audio",
            data: audioBase64,
            mime_type: mimeType,
          },
          {
            type: "text",
            text: instruction,
          },
        ],
        store: false,
      });

      const rawText = (interaction.output_text ?? "").trim();
      const segments = splitIntoParagraphSegments(
        rawText,
        chunkStartSec,
        chunkEndSec,
      );

      res.json({
        text: rawText,
        segments,
        chunkStartSec,
        chunkEndSec,
      });
    } catch (err) {
      const friendly = getFriendlyError(err);
      console.error("[/api/transcribe] error:", err);
      res.status(friendly.status).json({ error: friendly.message });
    }
  });

  if (!isProduction) {
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, "dist");
    app.use(express.static(distDir));
    app.get("*", (_req: Request, res: Response) => {
      const indexHtml = path.join(distDir, "index.html");
      if (fs.existsSync(indexHtml)) {
        res.sendFile(indexHtml);
      } else {
        res.status(404).send("Build output not found. Run npm run build first.");
      }
    });
  }

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`SageScribe server listening on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error("Failed to start server:", err);
  process.exit(1);
});
