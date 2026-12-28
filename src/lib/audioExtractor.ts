export const TARGET_SAMPLE_RATE = 16000;
export const CHUNK_DURATION_SEC = 90;
export const MAX_DIRECT_UPLOAD_BYTES = 18 * 1024 * 1024;

export interface ExtractedChunk {
  index: number;
  total: number;
  startSec: number;
  endSec: number;
  mimeType: string;
  base64: string;
  byteLength: number;
}

export interface PreparedMedia {
  durationSec: number;
  strategy: "wav-chunks" | "direct-file";
  audioSummary: string;
  chunks: ExtractedChunk[];
}

export function getMediaDuration(file: File): Promise<number> {
  return new Promise((resolve) => {
    const isVideo = file.type.startsWith("video/") || /\.(mp4|mkv|mov|webm|avi)$/i.test(file.name);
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

function encodeMonoWavPCM16(samples: Float32Array, sampleRate: number): ArrayBuffer {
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
  view.setUint32(16, 16, true); // PCM chunk size
  view.setUint16(20, 1, true); // PCM format
  view.setUint16(22, 1, true); // Mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true); // byte rate
  view.setUint16(32, 2, true); // block align
  view.setUint16(34, 16, true); // bits per sample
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

/**
 * Extracts audio locally in the browser into 16kHz mono 16-bit PCM WAV chunks
 * (90s each, ~2.88 MB per chunk). Falls back to direct upload for small files
 * whose container cannot be decoded by Web Audio API.
 */
export async function prepareMediaForTranscription(
  file: File,
  onStage?: (message: string) => void,
): Promise<PreparedMedia> {
  const probedDuration = await getMediaDuration(file);
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;

  if (AudioCtx && file.size <= 500 * 1024 * 1024) {
    onStage?.("Extracting audio track locally in browser…");
    let ctx: AudioContext | null = null;
    try {
      const arrayBuffer = await file.arrayBuffer();
      ctx = new AudioCtx();
      const decoded = await ctx.decodeAudioData(arrayBuffer);
      onStage?.("Downsampling audio to 16 kHz mono WAV…");
      const mono = await downsampleTo16kMono(decoded);
      const durationSec = decoded.duration || probedDuration || mono.length / TARGET_SAMPLE_RATE;

      const chunkSamples = CHUNK_DURATION_SEC * TARGET_SAMPLE_RATE;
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

  if (file.size > MAX_DIRECT_UPLOAD_BYTES && !directSupported) {
    throw new Error(
      "This video container could not be decoded locally in your browser (common with MKV/AC3 files). Please convert it to MP4 (AAC), WebM, MOV, MP3, or WAV and drop it again.",
    );
  }

  throw new Error(
    "This browser could not decode the audio track from this file. Please try an MP4 (AAC), MOV, WebM, MP3, M4A, or WAV file.",
  );
}
