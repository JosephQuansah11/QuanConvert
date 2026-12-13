export type AudioTargetFormat = 'mp3' | 'wav' | 'flac';

export interface AudioMetadata {
  title: string;
  artist: string;
  album: string;
  track: string;
  year: string;
  genre: string;
  comment: string;
  preserveOriginalArt: boolean;
}

export interface AudioEncodingOptions {
  format: AudioTargetFormat;
  bitrate: number; // kbps for MP3 (64 - 320)
  sampleRate: 'original' | '44100' | '48000' | '96000';
  channels: 'original' | '2' | '1';
  wavBitDepth: '16' | '24';
  flacLevel: number; // 0 - 8
}

export interface AudioConversionResult {
  id: string;
  fileName: string;
  format: AudioTargetFormat;
  size: number;
  originalSize: number;
  downloadUrl: string;
}

export interface AudioQueueItem {
  uid: string;
  file: File;
  objectUrl: string;
  probing: boolean;
  duration: number;
  sourceCodec: string;
  sourceBitrate: number;
  sourceSampleRate: number;
  sourceChannels: number;
  originalCoverUrl: string | null;
  customCoverFile: File | null;
  customCoverPreviewUrl: string | null;
  metadata: AudioMetadata;
  encoding: AudioEncodingOptions;
  status: 'ready' | 'converting' | 'done' | 'error';
  error?: string;
  result?: AudioConversionResult;
}

export type ImageTargetFormat = 'webp' | 'avif' | 'png' | 'jpeg';

export interface CropRect {
  x: number;
  y: number;
  width: number;
  height: number;
  rotate: number; // 0, 90, 180, 270
  flipH: boolean;
  flipV: boolean;
}

export interface BgRemovalSettings {
  enabled: boolean;
  mode: 'perimeter' | 'global';
  tolerance: number; // 5 - 80
  feather: number; // 0 - 12
  decontaminate: number; // 0 - 100
  fillMode: 'transparent' | 'white' | 'custom';
  fillColor: string;
  sampledColors: Array<[number, number, number]>;
}

export interface ImageOptimizationSettings {
  format: ImageTargetFormat;
  sizeMode: 'quality' | 'targetKb';
  quality: number; // 1 - 100
  targetSizeKb: number; // e.g. 150
  effort: number; // 0 - 6
  lossless: boolean;
  stripMetadata: boolean;
  resizeMode: 'original' | 'max' | 'custom';
  maxDimension: number;
  customWidth: number;
  customHeight: number;
}

export interface ImageConversionResult {
  id: string;
  fileName: string;
  format: ImageTargetFormat;
  originalSize: number;
  outputSize: number;
  savingsPercent: number;
  achievedQuality: number;
  width: number;
  height: number;
  downloadUrl: string;
  previewDataUrl: string;
}

export interface ImageQueueItem {
  uid: string;
  file: File;
  objectUrl: string;
  naturalWidth: number;
  naturalHeight: number;
  crop: CropRect | null;
  bgRemoval: BgRemovalSettings;
  processedBlob: Blob | null;
  processedPreviewUrl: string | null;
  settings: ImageOptimizationSettings;
  status: 'ready' | 'converting' | 'done' | 'error';
  error?: string;
  result?: ImageConversionResult;
}
