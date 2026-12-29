import { extractMono16kWithFFmpeg } from "./ffmpegExtractor";

export const TARGET_SAMPLE_RATE = 16000;
export const SERVER_CHUNK_DURATION_SEC = 90;
export const LOCAL_CHUNK_DURATION_SEC = 25;
export const MAX_DIRECT_UPLOAD_BYTES = 18 * 1024 * 1024;
export const MAX_WEBAUDIO_FILE_BYTES = 120 * 1024 * 1024;

export interface ExtractedChunk {
  index: number;
  total: number;
  startSec: number;
  endSec: number;
  mimeType: string;
  base64: string;
  byteLength: number;
}

export interface LocalPcmChunk {
  index: number;
  total: number;
  startSec: number;
  endSec: number;
  samples: Float32Array;
}

export interface PreparedMedia {
  durationSec: number;
  strategy: "wav-chunks" | "direct-file";
  audioSummary: string;
  chunks: ExtractedChunk[];
}

export interface PreparedLocalMedia {
  durationSec: number;
  audioSummary: string;
  chunks: LocalPcmChunk[];
}

export function getMediaDuration(file: File): Promise<number> {
  return new Promise((resolve) => {
    const isVideo =
      file.type.startsWith("video/") || /\.(mp4|mkv|mov|webm|avi)$/i.test(file.name);
    const el = document.createElement(isVideo ? "video" : "audio");
    const url = URL.createObjectURL(file);
    let settled = false;

    const finish = (duration: number) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      el.removeAttribute("src");
      el.load();
      URL.revokeObjectURL(url);
      resolve(Number.isFinite(duration) && duration > 0 ? duration : 0);
    };

    const timer = window.setTimeout(() => finish(0), 6000);
    el.preload = "metadata";
    el.onloadedmetadata = () => finish(el.duration);
    el.onerror = () => finish(0);
    el.src = url;
  });
}

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  const chunkSize = 0x8000;
  let binary = "";
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const sub = bytes.subarray(i, Math.min(i + chunkSize, bytes.length));
    binary += String.fromCharCode(...sub);
  }
  return btoa(binary);
}

export function encodeMonoWavPCM16(samples: Float32Array, sampleRate: number): ArrayBuffer {
  const dataLength = samples.length * 2;
  const buffer = new ArrayBuffer(44 + dataLength);
  const view = new DataView(buffer);

  const writeAscii = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  writeAscii(0, "RIFF");
  view.setUint32(4, 36 + dataLength, true);
  writeAscii(8, "WAVE");
  writeAscii(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeAscii(36, "data");
  view.setUint32(40, dataLength, true);

  let offset = 44;
  for (let i = 0; i < samples.length; i++) {
    const clamped = Math.max(-1, Math.min(1, samples[i] ?? 0));
    view.setInt16(offset, clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff, true);
    offset += 2;
  }
  return buffer;
}

function mixToMono(audioBuffer: AudioBuffer): Float32Array {
  const length = audioBuffer.length;
  const channels = audioBuffer.numberOfChannels;
  if (channels === 1) {
    return audioBuffer.getChannelData(0).slice();
  }
  const mixed = new Float32Array(length);
  for (let ch = 0; ch < channels; ch++) {
    const data = audioBuffer.getChannelData(ch);
    for (let i = 0; i < length; i++) {
      mixed[i] += data[i] / channels;
    }
  }
  return mixed;
}

async function downsampleTo16kMono(audioBuffer: AudioBuffer): Promise<Float32Array> {
  if (audioBuffer.sampleRate === TARGET_SAMPLE_RATE) {
    return mixToMono(audioBuffer);
  }
  const targetLength = Math.max(1, Math.ceil(audioBuffer.duration * TARGET_SAMPLE_RATE));
  const offline = new OfflineAudioContext(1, targetLength, TARGET_SAMPLE_RATE);
  const source = offline.createBufferSource();
  source.buffer = audioBuffer;
  source.connect(offline.destination);
  source.start(0);
  const rendered = await offline.startRendering();
  return rendered.getChannelData(0).slice();
}

function guessMimeType(file: File): string {
  if (file.type) return file.type;
  const ext = file.name.split(".").pop()?.toLowerCase() ?? "";
  const map: Record<string, string> = {
    mp3: "audio/mpeg",
    wav: "audio/wav",
    m4a: "audio/mp4",
    aac: "audio/aac",
    ogg: "audio/ogg",
    flac: "audio/flac",
    webm: "audio/webm",
    mp4: "video/mp4",
    mov: "video/quicktime",
  };
  return map[ext] ?? "";
}

async function decodeToMono16k(
  file: File,
  onStage?: (message: string) => void,
): Promise<{ mono: Float32Array; durationSec: number; decoder: "webaudio" | "ffmpeg" }> {
  const probedDuration = await getMediaDuration(file);
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;

  const preferFFmpeg =
    file.size > MAX_WEBAUDIO_FILE_BYTES || /\.(mkv|avi|flv|wmv|ogv|ts|m2ts)$/i.test(file.name);

  if (AudioCtx && !preferFFmpeg) {
    onStage?.("Extracting audio track locally in browser…");
    let ctx: AudioContext | null = null;
    try {
      const arrayBuffer = await file.arrayBuffer();
      ctx = new AudioCtx();
      const decoded = await ctx.decodeAudioData(arrayBuffer);
      onStage?.("Resampling audio to 16 kHz mono…");
      const mono = await downsampleTo16kMono(decoded);
      const durationSec = decoded.duration || probedDuration || mono.length / TARGET_SAMPLE_RATE;
      return { mono, durationSec, decoder: "webaudio" };
    } catch {
      onStage?.("Browser decoder skipped this format · Switching to local ffmpeg.wasm…");
    } finally {
      if (ctx) {
        try {
          await ctx.close();
        } catch {
          // ignore
        }
      }
    }
  }

  const ff = await extractMono16kWithFFmpeg(file, TARGET_SAMPLE_RATE, onStage);
  return {
    mono: ff.mono,
    durationSec: ff.durationSec || probedDuration,
    decoder: "ffmpeg",
  };
}

/**
 * Extracts raw 16 kHz mono Float32 PCM chunks for in-browser Whisper transcription
 * (zero server, zero cloud upload, works on GitHub Pages!).
 * Automatically falls back to local ffmpeg.wasm for MKV/AC3/large video files.
 */
export async function prepareMediaForLocalWhisper(
  file: File,
  onStage?: (message: string) => void,
): Promise<PreparedLocalMedia> {
  const { mono, durationSec, decoder } = await decodeToMono16k(file, onStage);
  const chunkSamples = LOCAL_CHUNK_DURATION_SEC * TARGET_SAMPLE_RATE;
  const total = Math.max(1, Math.ceil(mono.length / chunkSamples));
  const chunks: LocalPcmChunk[] = [];

  for (let i = 0; i < total; i++) {
    const startSample = i * chunkSamples;
    const endSample = Math.min(mono.length, startSample + chunkSamples);
    chunks.push({
      index: i,
      total,
      startSec: Math.round((startSample / TARGET_SAMPLE_RATE) * 100) / 100,
      endSec: Math.round((endSample / TARGET_SAMPLE_RATE) * 100) / 100,
      samples: mono.subarray(startSample, endSample).slice(),
    });
  }

  const pcmMb = (mono.byteLength / (1024 * 1024)).toFixed(1);
  return {
    durationSec,
    audioSummary: `16 kHz mono PCM · ${pcmMb} MB · ${decoder === "ffmpeg" ? "ffmpeg.wasm + " : ""}Local Whisper`,
    chunks,
  };
}

/**
 * Extracts audio locally in the browser into 16kHz mono 16-bit PCM WAV chunks
 * for the server-side Gemini transcription endpoint.
 */
export async function prepareMediaForTranscription(
  file: File,
  onStage?: (message: string) => void,
): Promise<PreparedMedia> {
  const probedDuration = await getMediaDuration(file);
  if (file.size <= 500 * 1024 * 1024) {
    try {
      const { mono, durationSec } = await decodeToMono16k(file, onStage);
      const chunkSamples = SERVER_CHUNK_DURATION_SEC * TARGET_SAMPLE_RATE;
      const total = Math.max(1, Math.ceil(mono.length / chunkSamples));
      const chunks: ExtractedChunk[] = [];
      let totalWavBytes = 0;

      for (let i = 0; i < total; i++) {
        const startSample = i * chunkSamples;
        const endSample = Math.min(mono.length, startSample + chunkSamples);
        const slice = mono.subarray(startSample, endSample);
        const wavBuffer = encodeMonoWavPCM16(slice, TARGET_SAMPLE_RATE);
        totalWavBytes += wavBuffer.byteLength;
        chunks.push({
          index: i,
          total,
          startSec: Math.round((startSample / TARGET_SAMPLE_RATE) * 100) / 100,
          endSec: Math.round((endSample / TARGET_SAMPLE_RATE) * 100) / 100,
          mimeType: "audio/wav",
          base64: arrayBufferToBase64(wavBuffer),
          byteLength: wavBuffer.byteLength,
        });
      }

      const wavMb = (totalWavBytes / (1024 * 1024)).toFixed(1);
      return {
        durationSec,
        strategy: "wav-chunks",
        audioSummary: `16 kHz mono WAV · ${wavMb} MB`,
        chunks,
      };
    } catch {
      // Fall through to direct file upload if supported
    }
  }

  const mimeType = guessMimeType(file);
  const directSupported =
    mimeType.startsWith("audio/") ||
    mimeType === "video/mp4" ||
    mimeType === "video/webm" ||
    mimeType === "video/quicktime";

  if (directSupported && file.size <= MAX_DIRECT_UPLOAD_BYTES) {
    onStage?.("Preparing media stream for transcription…");
    const buffer = await file.arrayBuffer();
    const durationSec = probedDuration || 60;
    return {
      durationSec,
      strategy: "direct-file",
      audioSummary: `${mimeType} · ${(file.size / (1024 * 1024)).toFixed(1)} MB`,
      chunks: [
        {
          index: 0,
          total: 1,
          startSec: 0,
          endSec: durationSec,
          mimeType,
          base64: arrayBufferToBase64(buffer),
          byteLength: buffer.byteLength,
        },
      ],
    };
  }

  throw new Error(
    "This browser could not decode the audio track from this file. Please try an MP4 (AAC), MOV, WebM, MP3, M4A, or WAV file.",
  );
}

function buildWavHeader(dataLength: number, sampleRate: number): ArrayBuffer {
  const header = new ArrayBuffer(44);
  const view = new DataView(header);
  const writeAscii = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };
  writeAscii(0, "RIFF");
  view.setUint32(4, 36 + dataLength, true);
  writeAscii(8, "WAVE");
  writeAscii(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // Mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true); // byte rate
  view.setUint16(32, 2, true); // block align
  view.setUint16(34, 16, true); // bits per sample
  writeAscii(36, "data");
  view.setUint32(40, dataLength, true);
  return header;
}

function base64ToBytes(base64: string): Uint8Array<ArrayBuffer> {
  const binary = atob(base64);
  const buf = new ArrayBuffer(binary.length);
  const bytes = new Uint8Array(buf);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

/**
 * Generates and downloads a single 16 kHz mono 16-bit PCM .wav file on demand
 * directly from extracted local PCM chunks or server WAV chunks (minimal RAM overhead).
 */
export function downloadExtractedAudioWav(
  sourceFilename: string,
  options: {
    localChunks?: LocalPcmChunk[];
    serverChunks?: ExtractedChunk[];
    sampleRate?: number;
  },
): string {
  const baseName = sourceFilename.replace(/\.[^.]+$/, "").trim() || "extracted_audio";
  const downloadName = `${baseName}.wav`;
  const sampleRate = options.sampleRate ?? TARGET_SAMPLE_RATE;
  const parts: BlobPart[] = [];

  if (options.localChunks && options.localChunks.length > 0) {
    const totalSamples = options.localChunks.reduce(
      (sum, chunk) => sum + chunk.samples.length,
      0,
    );
    parts.push(buildWavHeader(totalSamples * 2, sampleRate));

    for (const chunk of options.localChunks) {
      const len = chunk.samples.length;
      const buf = new ArrayBuffer(len * 2);
      const view = new DataView(buf);
      for (let i = 0; i < len; i++) {
        const clamped = Math.max(-1, Math.min(1, chunk.samples[i] ?? 0));
        view.setInt16(i * 2, clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff, true);
      }
      parts.push(buf);
    }
  } else if (options.serverChunks && options.serverChunks.length > 0) {
    const pcmSlices: Uint8Array<ArrayBuffer>[] = [];
    let totalBytes = 0;
    for (const chunk of options.serverChunks) {
      if (chunk.mimeType === "audio/wav") {
        const raw = base64ToBytes(chunk.base64);
        const pcmOnly = raw.byteLength > 44 ? raw.slice(44) : raw;
        pcmSlices.push(pcmOnly);
        totalBytes += pcmOnly.byteLength;
      }
    }
    if (pcmSlices.length === 0) {
      throw new Error("Extracted WAV audio is not available for this file format.");
    }
    parts.push(buildWavHeader(totalBytes, sampleRate), ...pcmSlices);
  } else {
    throw new Error("No extracted audio is available to download.");
  }

  const blob = new Blob(parts, { type: "audio/wav" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = downloadName;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  window.setTimeout(() => URL.revokeObjectURL(url), 2000);
  return downloadName;
}

export const MP3_SPEECH_BITRATE_KBPS = 32;

/**
 * Compresses the full-length extracted 16 kHz mono audio into a small 32 kbps MP3
 * (~0.24 MB/min — 8x smaller than WAV, ~28 MB for a 2-hour video, exact same length).
 * Yields periodically so long lectures do not freeze the browser UI.
 */
export async function downloadExtractedAudioMp3(
  sourceFilename: string,
  options: {
    localChunks?: LocalPcmChunk[];
    serverChunks?: ExtractedChunk[];
    sampleRate?: number;
    kbps?: number;
    onProgress?: (percent: number) => void;
  },
): Promise<{ filename: string; byteSize: number }> {
  const { Mp3Encoder } = await import("@breezystack/lamejs");
  const baseName = sourceFilename.replace(/\.[^.]+$/, "").trim() || "extracted_audio";
  const downloadName = `${baseName}.mp3`;
  const sampleRate = options.sampleRate ?? TARGET_SAMPLE_RATE;
  const kbps = options.kbps ?? MP3_SPEECH_BITRATE_KBPS;

  const encoder = new Mp3Encoder(1, sampleRate, kbps);
  const blockSize = 1152;
  const mp3Parts: BlobPart[] = [];
  let totalMp3Bytes = 0;

  const encodeInt16Array = async (
    samples: Int16Array,
    processedBefore: number,
    grandTotal: number,
  ) => {
    let lastYieldAt = performance.now();
    for (let i = 0; i < samples.length; i += blockSize) {
      const slice = samples.subarray(i, Math.min(i + blockSize, samples.length));
      const encoded = encoder.encodeBuffer(slice);
      if (encoded.length > 0) {
        const copy = new Uint8Array(encoded.length);
        copy.set(encoded);
        mp3Parts.push(copy);
        totalMp3Bytes += copy.byteLength;
      }

      const now = performance.now();
      if (now - lastYieldAt > 40) {
        const pct = Math.min(99, Math.round(((processedBefore + i) / Math.max(1, grandTotal)) * 100));
        options.onProgress?.(pct);
        await new Promise((r) => window.setTimeout(r, 0));
        lastYieldAt = performance.now();
      }
    }
  };

  if (options.localChunks && options.localChunks.length > 0) {
    const totalSamples = options.localChunks.reduce((sum, c) => sum + c.samples.length, 0);
    let processed = 0;

    for (const chunk of options.localChunks) {
      const len = chunk.samples.length;
      const int16 = new Int16Array(len);
      for (let i = 0; i < len; i++) {
        const clamped = Math.max(-1, Math.min(1, chunk.samples[i] ?? 0));
        int16[i] = clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff;
      }
      await encodeInt16Array(int16, processed, totalSamples);
      processed += len;
      options.onProgress?.(Math.min(99, Math.round((processed / Math.max(1, totalSamples)) * 100)));
    }
  } else if (options.serverChunks && options.serverChunks.length > 0) {
    const int16Chunks: Int16Array[] = [];
    let totalSamples = 0;
    for (const chunk of options.serverChunks) {
      if (chunk.mimeType === "audio/wav") {
        const raw = base64ToBytes(chunk.base64);
        const pcmOnly = raw.byteLength > 44 ? raw.subarray(44) : raw;
        const sampleCount = Math.floor(pcmOnly.byteLength / 2);
        const view = new DataView(pcmOnly.buffer, pcmOnly.byteOffset, sampleCount * 2);
        const int16 = new Int16Array(sampleCount);
        for (let i = 0; i < sampleCount; i++) {
          int16[i] = view.getInt16(i * 2, true);
        }
        int16Chunks.push(int16);
        totalSamples += sampleCount;
      }
    }
    if (int16Chunks.length === 0) {
      throw new Error("Extracted audio is not available for MP3 export.");
    }
    let processed = 0;
    for (const int16 of int16Chunks) {
      await encodeInt16Array(int16, processed, totalSamples);
      processed += int16.length;
      options.onProgress?.(Math.min(99, Math.round((processed / Math.max(1, totalSamples)) * 100)));
    }
  } else {
    throw new Error("No extracted audio is available to download.");
  }

  const end = encoder.flush();
  if (end.length > 0) {
    const copy = new Uint8Array(end.length);
    copy.set(end);
    mp3Parts.push(copy);
    totalMp3Bytes += copy.byteLength;
  }

  options.onProgress?.(100);
  const blob = new Blob(mp3Parts, { type: "audio/mpeg" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = downloadName;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  window.setTimeout(() => URL.revokeObjectURL(url), 2000);
  return { filename: downloadName, byteSize: totalMp3Bytes };
}
