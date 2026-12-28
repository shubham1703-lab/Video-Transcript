import { FFmpeg, FFFSType } from "@ffmpeg/ffmpeg";
import { toBlobURL } from "@ffmpeg/util";

const FFMPEG_CORE_BASE_URLS = [
  "https://cdn.jsdelivr.net/npm/@ffmpeg/core@0.13.0/dist/esm",
  "https://unpkg.com/@ffmpeg/core@0.13.0/dist/esm",
];

let ffmpegInstance: FFmpeg | null = null;
let ffmpegLoadingPromise: Promise<FFmpeg> | null = null;

async function getFFmpeg(onStage?: (msg: string) => void): Promise<FFmpeg> {
  if (ffmpegInstance?.loaded) return ffmpegInstance;
  if (ffmpegLoadingPromise) return ffmpegLoadingPromise;

  ffmpegLoadingPromise = (async () => {
    const ffmpeg = new FFmpeg();
    onStage?.("Loading local ffmpeg.wasm audio decoder (~31 MB, cached once)…");

    let lastErr: unknown = null;
    for (const baseURL of FFMPEG_CORE_BASE_URLS) {
      try {
        const coreURL = await toBlobURL(`${baseURL}/ffmpeg-core.js`, "text/javascript");
        const wasmURL = await toBlobURL(`${baseURL}/ffmpeg-core.wasm`, "application/wasm");
        await ffmpeg.load({ coreURL, wasmURL });
        ffmpegInstance = ffmpeg;
        return ffmpeg;
      } catch (err) {
        lastErr = err;
      }
    }

    throw new Error(
      `Could not load local ffmpeg.wasm decoder (${lastErr instanceof Error ? lastErr.message : String(lastErr)}).`,
    );
  })();

  try {
    return await ffmpegLoadingPromise;
  } catch (err) {
    ffmpegLoadingPromise = null;
    throw err;
  }
}

function int16BytesToFloat32(bytes: Uint8Array): Float32Array {
  const sampleCount = Math.floor(bytes.byteLength / 2);
  const view = new DataView(bytes.buffer, bytes.byteOffset, sampleCount * 2);
  const float32 = new Float32Array(sampleCount);
  for (let i = 0; i < sampleCount; i++) {
    float32[i] = view.getInt16(i * 2, true) / 32768;
  }
  return float32;
}

/**
 * Extracts a 16 kHz mono Float32 PCM stream from any video/audio file (including
 * MKV, AC3, HE-AAC, AVI, MOV, and 300–400 MB MP4 files) directly inside the browser
 * using single-threaded ffmpeg.wasm (works on GitHub Pages without COOP/COEP headers).
 */
export async function extractMono16kWithFFmpeg(
  file: File,
  sampleRate: number,
  onStage?: (msg: string) => void,
): Promise<{ mono: Float32Array; durationSec: number }> {
  const ffmpeg = await getFFmpeg(onStage);

  const safeLogs: string[] = [];
  const onLog = ({ message }: { message: string }) => {
    if (safeLogs.length > 40) safeLogs.shift();
    safeLogs.push(message);
  };
  const onProgress = ({ progress }: { progress: number }) => {
    if (Number.isFinite(progress) && progress > 0) {
      const pct = Math.min(99, Math.round(progress * 100));
      onStage?.(`Extracting audio track locally with ffmpeg.wasm… ${pct}%`);
    }
  };

  ffmpeg.on("log", onLog);
  ffmpeg.on("progress", onProgress);

  const mountDir = `/work_${Date.now()}`;
  const outputPath = `out_${Date.now()}.pcm`;
  const tempInputPath = `in_${Date.now()}_${file.name.replace(/[^a-zA-Z0-9._-]/g, "_")}`;
  let mounted = false;
  let inputPath = "";

  try {
    onStage?.("Extracting audio track locally with ffmpeg.wasm…");
    try {
      await ffmpeg.createDir(mountDir);
      await ffmpeg.mount(FFFSType.WORKERFS, { files: [file] }, mountDir);
      mounted = true;
      inputPath = `${mountDir}/${file.name}`;
    } catch {
      // Fallback to in-memory write if WORKERFS mount is unavailable
      if (file.size > 200 * 1024 * 1024) {
        throw new Error(
          "This file is too large for in-memory extraction in this browser. Try a shorter clip or MP4/MP3/WAV.",
        );
      }
      const data = new Uint8Array(await file.arrayBuffer());
      await ffmpeg.writeFile(tempInputPath, data);
      inputPath = tempInputPath;
    }

    const exitCode = await ffmpeg.exec([
      "-i",
      inputPath,
      "-vn",
      "-ac",
      "1",
      "-ar",
      String(sampleRate),
      "-f",
      "s16le",
      outputPath,
    ]);

    if (exitCode !== 0) {
      const combined = safeLogs.join("\n");
      if (/does not contain any stream|output file.*does not contain|stream map.*matches no streams/i.test(combined)) {
        throw new Error("No audio track was found inside this video file.");
      }
      const lastLine =
        safeLogs.filter((l) => l.trim().length > 0).slice(-2).join(" ") ||
        `ffmpeg exited with code ${exitCode}`;
      throw new Error(`ffmpeg.wasm could not extract audio: ${lastLine}`);
    }

    const rawOutput = await ffmpeg.readFile(outputPath);
    if (!(rawOutput instanceof Uint8Array) || rawOutput.byteLength < 2) {
      throw new Error("Extracted audio stream was empty. Verify the file contains audible speech.");
    }

    const mono = int16BytesToFloat32(rawOutput);
    const durationSec = mono.length / sampleRate;
    return { mono, durationSec };
  } finally {
    ffmpeg.off("log", onLog);
    ffmpeg.off("progress", onProgress);
    try {
      await ffmpeg.deleteFile(outputPath);
    } catch {
      // ignore
    }
    if (mounted) {
      try {
        await ffmpeg.unmount(mountDir);
      } catch {
        // ignore
      }
      try {
        await ffmpeg.deleteDir(mountDir);
      } catch {
        // ignore
      }
    } else if (inputPath === tempInputPath) {
      try {
        await ffmpeg.deleteFile(tempInputPath);
      } catch {
        // ignore
      }
    }
  }
}
