import { env, pipeline } from "@huggingface/transformers";

// GitHub Pages cannot set COOP/COEP headers, so SharedArrayBuffer is unavailable.
// Force single-threaded WASM when not cross-origin isolated to prevent hangs.
env.allowLocalModels = false;
env.useBrowserCache = true;
if (!self.crossOriginIsolated && env.backends?.onnx?.wasm) {
  env.backends.onnx.wasm.numThreads = 1;
}

interface WhisperOptions {
  return_timestamps?: boolean;
  chunk_length_s?: number;
  stride_length_s?: number;
  language?: string;
  task?: "transcribe" | "translate";
  no_repeat_ngram_size?: number;
  repetition_penalty?: number;
  temperature?: number;
  num_beams?: number;
}

type TranscriberFn = {
  (
    audio: Float32Array,
    options?: WhisperOptions,
  ): Promise<{
    text?: string;
    chunks?: Array<{
      text: string;
      timestamp: [number | null, number | null];
    }>;
  }>;
  dispose?: () => Promise<void>;
};

interface TranscribeRequest {
  type: "transcribe-chunk";
  requestId: number;
  modelId: string;
  audio: Float32Array;
  startSec: number;
  endSec: number;
  language?: string;
  task?: "transcribe" | "translate";
}

interface WorkerProgressMessage {
  type: "model-progress";
  status: string;
  file?: string;
  progress?: number;
}

interface WorkerResultMessage {
  type: "chunk-result";
  requestId: number;
  segments: Array<{ startSec: number; endSec: number; text: string }>;
}

interface WorkerErrorMessage {
  type: "chunk-error";
  requestId: number;
  error: string;
}

let activeModelId: string | null = null;
let transcriberPromise: Promise<TranscriberFn> | null = null;

function computeRms(audio: Float32Array): number {
  if (audio.length === 0) return 0;
  let sumSq = 0;
  const step = Math.max(1, Math.floor(audio.length / 8000));
  let count = 0;
  for (let i = 0; i < audio.length; i += step) {
    const v = audio[i] ?? 0;
    sumSq += v * v;
    count++;
  }
  return Math.sqrt(sumSq / Math.max(1, count));
}

/**
 * Collapses runaway n-gram repetition loops that small Whisper models sometimes
 * produce on accented/noisy speech or pauses (e.g. "of the topic of the topic...").
 */
function collapseRepetitions(input: string): string {
  let text = input.replace(/\s+/g, " ").trim();
  if (!text) return "";

  // First collapse exact repeated character/comma phrases (1 to 10 words repeated 3+ times)
  const words = text.split(" ");
  const out: string[] = [];
  let i = 0;

  while (i < words.length) {
    let collapsed = false;
    const maxN = Math.min(10, Math.floor((words.length - i) / 3));

    for (let n = maxN; n >= 1; n--) {
      const pattern = words
        .slice(i, i + n)
        .join(" ")
        .toLowerCase()
        .replace(/[,.;:!?]+$/g, "");
      if (!pattern) continue;

      let repeats = 1;
      while (i + (repeats + 1) * n <= words.length) {
        const candidate = words
          .slice(i + repeats * n, i + (repeats + 1) * n)
          .join(" ")
          .toLowerCase()
          .replace(/[,.;:!?]+$/g, "");
        if (candidate === pattern) {
          repeats++;
        } else {
          break;
        }
      }

      if (repeats >= 3) {
        out.push(...words.slice(i, i + n));
        i += repeats * n;
        collapsed = true;
        break;
      }
    }

    if (!collapsed) {
      out.push(words[i]);
      i++;
    }
  }

  // Collapse repeated identical sentences in a row
  text = out.join(" ");
  const sentences = text.match(/[^.!?]+[.!?]+(?:\s|$)|[^.!?]+$/g);
  if (sentences && sentences.length > 1) {
    const deduped: string[] = [];
    let lastNorm = "";
    let repeatCount = 0;
    for (const s of sentences) {
      const trimmed = s.trim();
      if (!trimmed) continue;
      const norm = trimmed.toLowerCase().replace(/[^a-z0-9\u0900-\u097f]+/g, " ").trim();
      if (norm && norm === lastNorm) {
        repeatCount++;
        if (repeatCount >= 1) continue;
      } else {
        lastNorm = norm;
        repeatCount = 0;
      }
      deduped.push(trimmed);
    }
    text = deduped.join(" ");
  }

  return text.trim();
}

function isSilenceHallucination(text: string): boolean {
  const norm = text.toLowerCase().replace(/[^a-z\s]/g, "").trim();
  const known = new Set([
    "thank you",
    "thank you very much",
    "thanks for watching",
    "thank you for watching",
    "you",
    "bye",
    "subtitles by the amaraorg community",
  ]);
  return known.has(norm);
}

async function getTranscriber(modelId: string): Promise<TranscriberFn> {
  if (transcriberPromise && activeModelId === modelId) {
    return transcriberPromise;
  }

  // Dispose previous model when the user switches quality
  if (transcriberPromise && activeModelId !== modelId) {
    try {
      const prev = await transcriberPromise;
      await prev.dispose?.();
    } catch {
      // ignore disposal error
    }
    transcriberPromise = null;
  }

  activeModelId = modelId;
  transcriberPromise = (async () => {
    const pipe = await pipeline("automatic-speech-recognition", modelId, {
      dtype: "q8",
      device: "wasm",
      progress_callback: (info: {
        status?: string;
        file?: string;
        progress?: number;
      }) => {
        const msg: WorkerProgressMessage = {
          type: "model-progress",
          status: info.status ?? "progress",
          file: info.file,
          progress: typeof info.progress === "number" ? info.progress : undefined,
        };
        self.postMessage(msg);
      },
    });
    return pipe as unknown as TranscriberFn;
  })();

  transcriberPromise.catch(() => {
    transcriberPromise = null;
    activeModelId = null;
  });

  return transcriberPromise;
}

self.addEventListener("message", async (event: MessageEvent<TranscribeRequest>) => {
  const data = event.data;
  if (!data || data.type !== "transcribe-chunk") return;

  const { requestId, modelId, audio, startSec, endSec, language, task } = data;
  try {
    const rms = computeRms(audio);
    if (rms < 0.0035) {
      const empty: WorkerResultMessage = {
        type: "chunk-result",
        requestId,
        segments: [],
      };
      self.postMessage(empty);
      return;
    }

    const transcriber = await getTranscriber(modelId);
    const isEnglishOnly = modelId.endsWith(".en");

    const options: WhisperOptions = {
      return_timestamps: true,
      chunk_length_s: 25,
      stride_length_s: 4,
      no_repeat_ngram_size: 4,
      repetition_penalty: 1.18,
      num_beams: 1,
      temperature: 0,
    };

    if (!isEnglishOnly) {
      if (language) options.language = language;
      if (task) options.task = task;
    }

    const output = await transcriber(audio, options);

    const segments: Array<{ startSec: number; endSec: number; text: string }> = [];
    if (Array.isArray(output.chunks) && output.chunks.length > 0) {
      let bufferText = "";
      let bufferStart = startSec;
      let bufferEnd = startSec;

      for (const chunk of output.chunks) {
        const cleaned = collapseRepetitions(chunk.text ?? "");
        if (!cleaned) continue;
        const cStart =
          typeof chunk.timestamp?.[0] === "number"
            ? startSec + chunk.timestamp[0]
            : bufferEnd;
        const cEnd =
          typeof chunk.timestamp?.[1] === "number"
            ? startSec + chunk.timestamp[1]
            : endSec;

        if (!bufferText) {
          bufferStart = Math.max(startSec, Math.min(endSec, cStart));
          bufferText = cleaned;
          bufferEnd = Math.max(bufferStart + 1, Math.min(endSec, cEnd));
        } else {
          bufferText = `${bufferText} ${cleaned}`;
          bufferEnd = Math.max(bufferStart + 1, Math.min(endSec, cEnd));
        }

        if (bufferText.length >= 220 && /[.!?।]$/.test(cleaned)) {
          const finalTxt = collapseRepetitions(bufferText);
          if (finalTxt && !(rms < 0.012 && isSilenceHallucination(finalTxt))) {
            segments.push({
              startSec: Math.round(bufferStart * 100) / 100,
              endSec: Math.round(bufferEnd * 100) / 100,
              text: finalTxt,
            });
          }
          bufferText = "";
        }
      }

      if (bufferText) {
        const finalTxt = collapseRepetitions(bufferText);
        if (finalTxt && !(rms < 0.012 && isSilenceHallucination(finalTxt))) {
          segments.push({
            startSec: Math.round(bufferStart * 100) / 100,
            endSec: Math.round(Math.max(bufferStart + 1, bufferEnd) * 100) / 100,
            text: finalTxt,
          });
        }
      }
    } else if (output.text && output.text.trim()) {
      const finalTxt = collapseRepetitions(output.text);
      if (finalTxt && !(rms < 0.012 && isSilenceHallucination(finalTxt))) {
        segments.push({
          startSec: Math.round(startSec * 100) / 100,
          endSec: Math.round(endSec * 100) / 100,
          text: finalTxt,
        });
      }
    }

    const result: WorkerResultMessage = {
      type: "chunk-result",
      requestId,
      segments,
    };
    self.postMessage(result);
  } catch (err) {
    const errorMsg: WorkerErrorMessage = {
      type: "chunk-error",
      requestId,
      error:
        err instanceof Error
          ? err.message
          : "Local Whisper transcription failed inside browser worker.",
    };
    self.postMessage(errorMsg);
  }
});
