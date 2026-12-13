import type { AudioEncodingOptions } from '../types/media';

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  const idx = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
  const val = bytes / Math.pow(1024, idx);
  return `${val >= 100 || idx === 0 ? val.toFixed(0) : val.toFixed(1)} ${units[idx]}`;
}

export function formatDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return '0:00';
  const total = Math.round(seconds);
  const hrs = Math.floor(total / 3600);
  const mins = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

export function estimateAudioOutputBytes(
  durationSec: number,
  sourceSampleRate: number,
  sourceChannels: number,
  encoding: AudioEncodingOptions
): number {
  if (!durationSec || durationSec <= 0) return 0;
  const sr = encoding.sampleRate === 'original' ? sourceSampleRate || 44100 : Number(encoding.sampleRate);
  const ch = encoding.channels === 'original' ? sourceChannels || 2 : Number(encoding.channels);

  if (encoding.format === 'mp3') {
    return Math.round(((encoding.bitrate * 1000) / 8) * durationSec);
  }
  if (encoding.format === 'wav') {
    const bytesPerSample = encoding.wavBitDepth === '24' ? 3 : 2;
    return Math.round(sr * ch * bytesPerSample * durationSec + 44);
  }
  // FLAC lossless typically compresses ~52-62% of uncompressed PCM depending on compression level
  const bytesPerSample = encoding.wavBitDepth === '24' ? 3 : 2;
  const rawPcm = sr * ch * bytesPerSample * durationSec;
  const ratio = 0.62 - encoding.flacLevel * 0.012;
  return Math.round(rawPcm * ratio);
}

export async function downloadBatchZip(ids: string[], archiveName: string): Promise<void> {
  const res = await fetch('/api/batch-zip', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ids, archiveName }),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({ error: 'ZIP export failed' }));
    throw new Error(err.error || 'ZIP export failed');
  }
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${archiveName}.zip`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

export function triggerSingleDownload(downloadUrl: string, fileName: string): void {
  const a = document.createElement('a');
  a.href = downloadUrl;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
}

export async function parseJsonResponse<T>(res: Response, fallbackError: string): Promise<T> {
  const text = await res.text();
  let data: unknown = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    throw new Error(res.ok ? 'Invalid server response.' : `${fallbackError} (HTTP ${res.status})`);
  }
  if (!res.ok) {
    const errMsg =
      data && typeof data === 'object' && 'error' in data && typeof (data as { error?: unknown }).error === 'string'
        ? (data as { error: string }).error
        : fallbackError;
    throw new Error(errMsg);
  }
  return data as T;
}
