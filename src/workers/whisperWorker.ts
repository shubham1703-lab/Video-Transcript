import { env, pipeline } from "@huggingface/transformers";

const MODEL_ID = "onnx-community/whisper-tiny.en";

// GitHub Pages cannot set COOP/COEP headers, so SharedArrayBuffer is unavailable.
// Force single-threaded WASM when not cross-origin isolated to prevent hangs.
env.allowLocalModels = false;
env.useBrowserCache = true;
if (!self.crossOriginIsolated && env.backends?.onnx?.wasm) {
  env.backends.onnx.wasm.numThreads = 1;
}

type TranscriberFn = (
  audio: Float32Array,
  options?: {
    return_timestamps?: boolean;
    chunk_length_s?: number;
    stride_length_s?: number;
  },
) => Promise<{
  text?: string;
  chunks?: Array<{
    text: string;
    timestamp: [number | null, number | null];
  }>;
}>;

interface TranscribeRequest {
  type: "transcribe-chunk";
  requestId: number;
  audio: Float32Array;
  startSec: number;
  endSec: number;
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

let transcriberPromise: Promise<TranscriberFn> | null = null;

function getTranscriber(): Promise<TranscriberFn> {
  if (!transcriberPromise) {
    transcriberPromise = (async () => {
      const pipe = await pipeline("automatic-speech-recognition", MODEL_ID, {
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
    });
  }
  return transcriberPromise;
}

self.addEventListener("message", async (event: MessageEvent<TranscribeRequest>) => {
  const data = event.data;
  if (!data || data.type !== "transcribe-chunk") return;

  const { requestId, audio, startSec, endSec } = data;
  try {
    const transcriber = await getTranscriber();
    const output = await transcriber(audio, {
      return_timestamps: true,
      chunk_length_s: 30,
      stride_length_s: 5,
    });

    const segments: Array<{ startSec: number; endSec: number; text: string }> = [];
    if (Array.isArray(output.chunks) && output.chunks.length > 0) {
      let bufferText = "";
      let bufferStart = startSec;
      let bufferEnd = startSec;

      for (const chunk of output.chunks) {
        const piece = (chunk.text ?? "").trim();
        if (!piece) continue;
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
          bufferText = piece;
          bufferEnd = Math.max(bufferStart + 1, Math.min(endSec, cEnd));
        } else {
          bufferText = `${bufferText} ${piece}`;
          bufferEnd = Math.max(bufferStart + 1, Math.min(endSec, cEnd));
        }

        if (bufferText.length >= 220 && /[.!?]$/.test(piece)) {
          segments.push({
            startSec: Math.round(bufferStart * 100) / 100,
            endSec: Math.round(bufferEnd * 100) / 100,
            text: bufferText,
          });
          bufferText = "";
        }
      }

      if (bufferText) {
        segments.push({
          startSec: Math.round(bufferStart * 100) / 100,
          endSec: Math.round(Math.max(bufferStart + 1, bufferEnd) * 100) / 100,
          text: bufferText,
        });
      }
    } else if (output.text && output.text.trim()) {
      segments.push({
        startSec: Math.round(startSec * 100) / 100,
        endSec: Math.round(endSec * 100) / 100,
        text: output.text.trim(),
      });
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
