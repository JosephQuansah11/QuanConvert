import React, { useEffect, useRef, useState } from 'react';
import {
  Image as ImageIcon,
  Upload,
  Crop,
  Eraser,
  SlidersHorizontal,
  Download,
  Trash2,
  CheckCircle2,
  AlertCircle,
  Loader2,
  Archive,
  Sparkles,
  CopyCheck,
  Columns2,
} from 'lucide-react';
import type {
  BgRemovalSettings,
  CropRect,
  ImageOptimizationSettings,
  ImageQueueItem,
  ImageTargetFormat,
} from '../types/media';
import {
  downloadBatchZip,
  formatBytes,
  parseJsonResponse,
  triggerSingleDownload,
} from '../utils/formatters';
import { loadImageElement, renderProcessedImageBlob } from '../utils/backgroundRemover';
import { ImageCropper } from './ImageCropper';
import { BackgroundRemoverPanel } from './BackgroundRemoverPanel';

const SAMPLE_IMAGE_PATH = '/src/assets/images/sample_headphones_1797102997063.jpg';

interface ImageStudioProps {
  externalTriggerAddRef: React.MutableRefObject<(() => void) | null>;
}

const DEFAULT_SETTINGS: ImageOptimizationSettings = {
  format: 'webp',
  sizeMode: 'quality',
  quality: 82,
  targetSizeKb: 150,
  effort: 4,
  lossless: false,
  stripMetadata: true,
  resizeMode: 'original',
  maxDimension: 1920,
  customWidth: 1280,
  customHeight: 720,
};

const DEFAULT_BG_REMOVAL: BgRemovalSettings = {
  enabled: false,
  mode: 'perimeter',
  tolerance: 26,
  feather: 3,
  decontaminate: 45,
  fillMode: 'transparent',
  fillColor: '#ffffff',
  sampledColors: [],
};

export const ImageStudio: React.FC<ImageStudioProps> = ({ externalTriggerAddRef }) => {
  const [items, setItems] = useState<ImageQueueItem[]>([]);
  const [selectedUid, setSelectedUid] = useState<string | null>(null);
  const [globalSettings, setGlobalSettings] = useState<ImageOptimizationSettings>(DEFAULT_SETTINGS);
  const [studioMode, setStudioMode] = useState<'compare' | 'crop' | 'bgremove'>('compare');
  const [compareSplit, setCompareSplit] = useState(50);
  const [isDragging, setIsDragging] = useState(false);
  const [batchConverting, setBatchConverting] = useState(false);
  const [zipping, setZipping] = useState(false);
  const [loadingSample, setLoadingSample] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    externalTriggerAddRef.current = () => {
      fileInputRef.current?.click();
    };
  }, [externalTriggerAddRef]);

  useEffect(() => {
    return () => {
      items.forEach((item) => {
        URL.revokeObjectURL(item.objectUrl);
        if (item.processedPreviewUrl) URL.revokeObjectURL(item.processedPreviewUrl);
      });
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const selectedItem = items.find((i) => i.uid === selectedUid) || items[0] || null;

  const addFiles = async (fileList: FileList | File[]) => {
    const incoming = Array.from(fileList).filter((f) => {
      const ext = f.name.split('.').pop()?.toLowerCase() || '';
      return (
        f.type.startsWith('image/') ||
        ['jpg', 'jpeg', 'png', 'webp', 'avif', 'gif', 'bmp', 'tiff', 'svg'].includes(ext)
      );
    });
    if (incoming.length === 0) return;

    const prepared: ImageQueueItem[] = await Promise.all(
      incoming.map(async (file) => {
        const objectUrl = URL.createObjectURL(file);
        let naturalWidth = 0;
        let naturalHeight = 0;
        try {
          const img = await loadImageElement(objectUrl);
          naturalWidth = img.naturalWidth;
          naturalHeight = img.naturalHeight;
        } catch {
          // fallback
        }
        return {
          uid: crypto.randomUUID(),
          file,
          objectUrl,
          naturalWidth,
          naturalHeight,
          crop: null,
          bgRemoval: { ...DEFAULT_BG_REMOVAL },
          processedBlob: null,
          processedPreviewUrl: null,
          settings: { ...globalSettings },
          status: 'ready',
        };
      })
    );

    setItems((prev) => {
      const merged = [...prev, ...prepared];
      if (!selectedUid && merged.length > 0) {
        setSelectedUid(merged[0].uid);
      }
      return merged;
    });
  };

  const loadSamplePhoto = async () => {
    setLoadingSample(true);
    try {
      const res = await fetch(SAMPLE_IMAGE_PATH);
      if (!res.ok) throw new Error('Sample not found');
      const blob = await res.blob();
      const file = new File([blob], 'studio_headphones.jpg', { type: 'image/jpeg' });
      await addFiles([file]);
    } catch {
      // Fallback: synthesize a crisp studio PNG sample via Canvas if needed
      const canvas = document.createElement('canvas');
      canvas.width = 1200;
      canvas.height = 900;
      const ctx = canvas.getContext('2d')!;
      ctx.fillStyle = '#d4d4d8';
      ctx.fillRect(0, 0, 1200, 900);
      ctx.fillStyle = '#18181b';
      ctx.beginPath();
      ctx.arc(600, 450, 220, 0, Math.PI * 2);
      ctx.fill();
      const blob = await new Promise<Blob>((r) => canvas.toBlob((b) => r(b!), 'image/jpeg', 0.92));
      const file = new File([blob], 'studio_sample.jpg', { type: 'image/jpeg' });
      await addFiles([file]);
    } finally {
      setLoadingSample(false);
    }
  };

  const removeItem = (uid: string) => {
    setItems((prev) => {
      const target = prev.find((i) => i.uid === uid);
      if (target) {
        URL.revokeObjectURL(target.objectUrl);
        if (target.processedPreviewUrl) URL.revokeObjectURL(target.processedPreviewUrl);
      }
      const next = prev.filter((i) => i.uid !== uid);
      if (selectedUid === uid) {
        setSelectedUid(next[0]?.uid || null);
      }
      return next;
    });
  };

  const updateSelectedSettings = (patch: Partial<ImageOptimizationSettings>) => {
    const nextGlobal = { ...globalSettings, ...patch };
    setGlobalSettings(nextGlobal);
    if (!selectedItem) return;
    setItems((prev) =>
      prev.map((item) =>
        item.uid === selectedItem.uid
          ? {
              ...item,
              settings: { ...item.settings, ...patch },
              status: item.status === 'done' ? 'ready' : item.status,
            }
          : item
      )
    );
  };

  const applySettingsToAll = () => {
    if (!selectedItem) return;
    const src = { ...selectedItem.settings };
    setGlobalSettings(src);
    setItems((prev) =>
      prev.map((item) => ({
        ...item,
        settings: { ...src },
        status: item.status === 'done' ? 'ready' : item.status,
      }))
    );
    setNotice('Format & compression settings applied to all images');
    setTimeout(() => setNotice(null), 2600);
  };

  const handleApplyCrop = (crop: CropRect | null) => {
    if (!selectedItem) return;
    setItems((prev) =>
      prev.map((item) =>
        item.uid === selectedItem.uid
          ? {
              ...item,
              crop,
              // Clear stale processed bg blob if crop changed so it re-renders cleanly
              processedBlob: null,
              processedPreviewUrl: item.processedPreviewUrl
                ? (URL.revokeObjectURL(item.processedPreviewUrl), null)
                : null,
              status: 'ready',
            }
          : item
      )
    );
    setStudioMode('compare');
    setNotice(crop ? 'Precision crop framing saved' : 'Crop reset to original framing');
    setTimeout(() => setNotice(null), 2400);
  };

  const handleApplyBgRemoval = (
    blob: Blob,
    previewUrl: string,
    bgSettings: BgRemovalSettings
  ) => {
    if (!selectedItem) return;
    setItems((prev) =>
      prev.map((item) => {
        if (item.uid !== selectedItem.uid) return item;
        if (item.processedPreviewUrl) URL.revokeObjectURL(item.processedPreviewUrl);
        return {
          ...item,
          bgRemoval: bgSettings,
          processedBlob: blob,
          processedPreviewUrl: previewUrl,
          status: 'ready',
        };
      })
    );
    setStudioMode('compare');
    setNotice('Background cutout applied to output');
    setTimeout(() => setNotice(null), 2400);
  };

  const convertSingleImage = async (item: ImageQueueItem) => {
    setItems((prev) =>
      prev.map((i) => (i.uid === item.uid ? { ...i, status: 'converting', error: undefined } : i))
    );

    const fd = new FormData();
    let activeBlob = item.processedBlob;
    if (!activeBlob && item.bgRemoval.enabled) {
      try {
        activeBlob = await renderProcessedImageBlob(item.objectUrl, item.crop, item.bgRemoval);
      } catch {
        activeBlob = null;
      }
    }

    if (activeBlob) {
      // activeBlob already includes crop + background removal
      const stem = item.file.name.replace(/\.[^/.]+$/, '');
      fd.append('file', new File([activeBlob], `${stem}.png`, { type: 'image/png' }));
    } else {
      fd.append('file', item.file);
      if (item.crop) {
        fd.append('crop', JSON.stringify(item.crop));
      }
    }

    fd.append('originalSize', String(item.file.size));
    fd.append('format', item.settings.format);
    fd.append('quality', String(item.settings.quality));
    fd.append('effort', String(item.settings.effort));
    fd.append('lossless', String(item.settings.lossless));
    fd.append('stripMetadata', String(item.settings.stripMetadata));
    fd.append(
      'targetSizeKb',
      item.settings.sizeMode === 'targetKb' ? String(item.settings.targetSizeKb) : '0'
    );
    fd.append(
      'resize',
      JSON.stringify({
        mode: item.settings.resizeMode,
        maxDimension: item.settings.maxDimension,
        width: item.settings.customWidth,
        height: item.settings.customHeight,
      })
    );

    try {
      const res = await fetch('/api/image/convert', { method: 'POST', body: fd });
      const data = await parseJsonResponse<NonNullable<ImageQueueItem['result']>>(
        res,
        'Image conversion failed'
      );
      setItems((prev) =>
        prev.map((i) => (i.uid === item.uid ? { ...i, status: 'done', result: data } : i))
      );
    } catch (err) {
      setItems((prev) =>
        prev.map((i) =>
          i.uid === item.uid
            ? {
                ...i,
                status: 'error',
                error: err instanceof Error ? err.message : 'Conversion failed',
              }
            : i
        )
      );
    }
  };

  const convertAllImages = async () => {
    if (items.length === 0 || batchConverting) return;
    setBatchConverting(true);
    try {
      for (const item of items) {
        await convertSingleImage(item);
      }
    } finally {
      setBatchConverting(false);
    }
  };

  const handleDownloadZip = async () => {
    const doneIds = items.filter((i) => i.status === 'done' && i.result?.id).map((i) => i.result!.id);
    if (doneIds.length === 0) return;
    setZipping(true);
    try {
      await downloadBatchZip(doneIds, 'sonikframe-images-batch');
    } finally {
      setZipping(false);
    }
  };

  const activeSettings = selectedItem?.settings || globalSettings;
  const completedItems = items.filter((i) => i.status === 'done' && i.result);
  const totalOrigBytes = items.reduce((acc, i) => acc + i.file.size, 0);
  const totalConvertedOrigBytes = completedItems.reduce((acc, i) => acc + i.file.size, 0);
  const totalOutBytes = completedItems.reduce((acc, i) => acc + (i.result?.outputSize || 0), 0);
  const totalSavingsPct =
    totalConvertedOrigBytes > 0
      ? (((totalConvertedOrigBytes - totalOutBytes) / totalConvertedOrigBytes) * 100).toFixed(1)
      : null;

  const afterPreviewSrc =
    selectedItem?.result?.previewDataUrl ||
    selectedItem?.processedPreviewUrl ||
    selectedItem?.objectUrl ||
    '';

  return (
    <div className="space-y-6">
      <input
        ref={fileInputRef}
        type="file"
        multiple
        accept="image/*,.jpg,.jpeg,.png,.webp,.avif,.gif,.bmp,.tiff,.svg"
        onChange={(e) => {
          if (e.target.files) void addFiles(e.target.files);
          e.target.value = '';
        }}
        className="hidden"
      />

      {/* Top Studio Header */}
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4 border-b border-slate-200 dark:border-slate-800 pb-5">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
            WebP, AVIF & Image Optimizer Studio
          </h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
            Convert JPEG, PNG, WebP, and AVIF images with file-size targeting, precision cropping, and background removal.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3 shrink-0">
          <button
            type="button"
            onClick={loadSamplePhoto}
            disabled={loadingSample}
            className="px-3.5 py-2 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 flex items-center gap-2"
          >
            {loadingSample ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Sparkles className="w-3.5 h-3.5" />}
            Load Sample Photo
          </button>

          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="px-4 py-2 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 flex items-center gap-2"
          >
            <Upload className="w-3.5 h-3.5" />
            Add Images
          </button>

          {completedItems.length > 0 && (
            <button
              type="button"
              onClick={handleDownloadZip}
              disabled={zipping}
              className="px-4 py-2 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 flex items-center gap-2"
            >
              {zipping ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Archive className="w-3.5 h-3.5" />}
              Download All (.zip)
            </button>
          )}

          <button
            type="button"
            onClick={convertAllImages}
            disabled={items.length === 0 || batchConverting}
            className="px-5 py-2 text-xs font-semibold rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-45 disabled:pointer-events-none text-white transition-colors whitespace-nowrap shrink-0 flex items-center gap-2"
          >
            {batchConverting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <ImageIcon className="w-3.5 h-3.5" />}
            {batchConverting ? 'Optimizing Batch...' : `Convert All (${items.length})`}
          </button>
        </div>
      </div>

      {/* Main Split Workspace */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        {/* Left/Center: Interactive Canvas Studio + Batch Queue */}
        <div className="xl:col-span-8 space-y-5">
          {selectedItem ? (
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-4">
              {/* Studio Tool Mode Bar */}
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 dark:border-slate-800 pb-3">
                <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg">
                  <button
                    type="button"
                    onClick={() => setStudioMode('compare')}
                    className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors inline-flex items-center gap-1.5 whitespace-nowrap ${
                      studioMode === 'compare'
                        ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                    }`}
                  >
                    <Columns2 className="w-3.5 h-3.5" />
                    Preview & Compare
                  </button>
                  <button
                    type="button"
                    onClick={() => setStudioMode('crop')}
                    className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors inline-flex items-center gap-1.5 whitespace-nowrap ${
                      studioMode === 'crop'
                        ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                    }`}
                  >
                    <Crop className="w-3.5 h-3.5" />
                    Crop & Frame
                  </button>
                  <button
                    type="button"
                    onClick={() => setStudioMode('bgremove')}
                    className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors inline-flex items-center gap-1.5 whitespace-nowrap ${
                      studioMode === 'bgremove'
                        ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                    }`}
                  >
                    <Eraser className="w-3.5 h-3.5" />
                    Remove Background
                  </button>
                </div>

                <div className="text-xs text-slate-500 dark:text-slate-400 flex items-center gap-2 truncate max-w-xs">
                  <span className="font-medium text-slate-800 dark:text-slate-200 truncate">
                    {selectedItem.file.name}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono tabular-nums whitespace-nowrap">
                    {selectedItem.naturalWidth} × {selectedItem.naturalHeight}
                  </span>
                </div>
              </div>

              {notice && (
                <div className="px-3 py-2 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900 text-xs text-emerald-800 dark:text-emerald-300 flex items-center gap-2">
                  <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                  <span>{notice}</span>
                </div>
              )}

              {studioMode === 'compare' && (
                <div className="space-y-3">
                  <div className="relative rounded-xl border border-slate-200 dark:border-slate-800 checkerboard-bg p-4 flex items-center justify-center min-h-[340px] max-h-[450px] overflow-hidden select-none">
                    <div className="relative max-w-full max-h-[400px] flex items-center justify-center">
                      {/* After / Converted or Cutout */}
                      <img
                        src={afterPreviewSrc}
                        alt="Optimized Preview"
                        referrerPolicy="no-referrer"
                        className="max-w-full max-h-[400px] w-auto h-auto object-contain"
                      />

                      {/* Before Original Left Clip */}
                      {(selectedItem.result || selectedItem.processedPreviewUrl) && (
                        <div
                          className="absolute inset-0 overflow-hidden pointer-events-none"
                          style={{ clipPath: `inset(0 ${100 - compareSplit}% 0 0)` }}
                        >
                          <img
                            src={selectedItem.objectUrl}
                            alt="Original Input"
                            referrerPolicy="no-referrer"
                            className="w-full h-full object-contain"
                          />
                          <div
                            className="absolute top-0 bottom-0 w-0.5 bg-blue-600"
                            style={{ left: `${compareSplit}%` }}
                          />
                        </div>
                      )}
                    </div>

                    {/* Floating Labels */}
                    <div className="absolute bottom-3 left-3 px-2.5 py-1 rounded-md bg-slate-900/80 text-white text-[11px] font-mono tabular-nums">
                      Original · {formatBytes(selectedItem.file.size)}
                    </div>
                    {selectedItem.result && (
                      <div className="absolute bottom-3 right-3 px-2.5 py-1 rounded-md bg-blue-600/90 text-white text-[11px] font-mono tabular-nums">
                        {selectedItem.result.format.toUpperCase()} · {formatBytes(selectedItem.result.outputSize)} (
                        {selectedItem.result.savingsPercent > 0
                          ? `-${selectedItem.result.savingsPercent}%`
                          : `+${Math.abs(selectedItem.result.savingsPercent)}%`}
                        )
                      </div>
                    )}
                  </div>

                  {(selectedItem.result || selectedItem.processedPreviewUrl) && (
                    <div className="flex items-center justify-between gap-4 px-1">
                      <span className="text-xs text-slate-500 dark:text-slate-400">
                        Split Compare (Original vs. Output)
                      </span>
                      <input
                        type="range"
                        min={0}
                        max={100}
                        value={compareSplit}
                        onChange={(e) => setCompareSplit(Number(e.target.value))}
                        className="w-48 accent-blue-600"
                      />
                    </div>
                  )}
                </div>
              )}

              {studioMode === 'crop' && (
                <ImageCropper
                  key={selectedItem.uid}
                  imageUrl={selectedItem.objectUrl}
                  initialCrop={selectedItem.crop}
                  naturalWidth={selectedItem.naturalWidth || 1000}
                  naturalHeight={selectedItem.naturalHeight || 1000}
                  onLiveChange={(liveCrop) => {
                    setItems((prev) =>
                      prev.map((item) =>
                        item.uid === selectedItem.uid
                          ? {
                              ...item,
                              crop: liveCrop,
                              processedBlob: null,
                              processedPreviewUrl: item.processedPreviewUrl
                                ? (URL.revokeObjectURL(item.processedPreviewUrl), null)
                                : null,
                              status: item.status === 'done' ? 'ready' : item.status,
                            }
                          : item
                      )
                    );
                  }}
                  onApplyCrop={handleApplyCrop}
                />
              )}

              {studioMode === 'bgremove' && (
                <BackgroundRemoverPanel
                  key={selectedItem.uid}
                  imageUrl={selectedItem.objectUrl}
                  crop={selectedItem.crop}
                  settings={selectedItem.bgRemoval}
                  onUpdateSettings={(nextBg) => {
                    setItems((prev) =>
                      prev.map((i) =>
                        i.uid === selectedItem.uid
                          ? {
                              ...i,
                              bgRemoval: nextBg,
                              processedBlob: null,
                              processedPreviewUrl: i.processedPreviewUrl
                                ? (URL.revokeObjectURL(i.processedPreviewUrl), null)
                                : null,
                              status: i.status === 'done' ? 'ready' : i.status,
                            }
                          : i
                      )
                    );
                  }}
                  onApplyProcessed={handleApplyBgRemoval}
                />
              )}
            </div>
          ) : (
            <div
              onDragOver={(e) => {
                e.preventDefault();
                setIsDragging(true);
              }}
              onDragLeave={() => setIsDragging(false)}
              onDrop={(e) => {
                e.preventDefault();
                setIsDragging(false);
                if (e.dataTransfer.files) void addFiles(e.dataTransfer.files);
              }}
              className={`rounded-xl border border-dashed py-16 px-6 text-center transition-colors ${
                isDragging
                  ? 'border-blue-600 bg-blue-50/70 dark:bg-blue-950/30'
                  : 'border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900'
              }`}
            >
              <ImageIcon className="w-10 h-10 text-slate-300 dark:text-slate-600 mx-auto mb-3" />
              <h2 className="text-base font-medium text-slate-900 dark:text-slate-100">
                Drop JPEG, JPG, or PNG images to begin
              </h2>
              <p className="text-sm text-slate-500 dark:text-slate-400 max-w-md mx-auto mt-1">
                Optimize batches to WebP or AVIF for smaller payloads, frame precisely with the crop tool, or strip backgrounds cleanly.
              </p>
              <div className="mt-5 flex items-center justify-center gap-3">
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="px-4 py-2 text-xs font-medium rounded-lg bg-blue-600 hover:bg-blue-700 text-white transition-colors"
                >
                  Select Images
                </button>
                <button
                  type="button"
                  onClick={loadSamplePhoto}
                  className="px-4 py-2 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
                >
                  Load Sample Photo
                </button>
              </div>
            </div>
          )}

          {/* Compact Dropzone Bar + Batch Queue Table */}
          {items.length > 0 && (
            <div className="space-y-4">
              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  setIsDragging(true);
                }}
                onDragLeave={() => setIsDragging(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setIsDragging(false);
                  if (e.dataTransfer.files) void addFiles(e.dataTransfer.files);
                }}
                onClick={() => fileInputRef.current?.click()}
                className={`cursor-pointer rounded-xl border border-dashed px-5 py-3.5 flex items-center justify-between transition-colors ${
                  isDragging
                    ? 'border-blue-600 bg-blue-50/70 dark:bg-blue-950/30'
                    : 'border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:border-slate-400'
                }`}
              >
                <span className="text-xs text-slate-600 dark:text-slate-400">
                  Drag more JPEG, JPG, or PNG images here to append to batch queue
                </span>
                <span className="text-xs font-medium text-blue-600 dark:text-blue-400 whitespace-nowrap">
                  Add More
                </span>
              </div>

              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
                <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3 text-xs text-slate-600 dark:text-slate-400">
                  <div className="flex items-center gap-3">
                    <span className="font-medium text-slate-900 dark:text-slate-100 tabular-nums">
                      {items.length} {items.length === 1 ? 'image' : 'images'} queued
                    </span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono tabular-nums">Source {formatBytes(totalOrigBytes)}</span>
                    {totalOutBytes > 0 && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono tabular-nums text-emerald-700 dark:text-emerald-400 font-medium">
                          Output {formatBytes(totalOutBytes)} ({totalSavingsPct}% saved)
                        </span>
                      </>
                    )}
                  </div>
                </div>

                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b border-slate-200 dark:border-slate-800 text-[11px] font-medium text-slate-500 dark:text-slate-400 bg-slate-50/70 dark:bg-slate-950/40">
                        <th className="py-2.5 px-4">Image</th>
                        <th className="py-2.5 px-3">Format</th>
                        <th className="py-2.5 px-3 text-right">Original</th>
                        <th className="py-2.5 px-3 text-right">Converted</th>
                        <th className="py-2.5 px-3">Status</th>
                        <th className="py-2.5 px-4 text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70 text-sm">
                      {items.map((item) => {
                        const isSelected = selectedItem?.uid === item.uid;
                        const editNotes: string[] = [];
                        if (item.crop) editNotes.push('Cropped');
                        if (item.processedBlob) editNotes.push('BG Cutout');
                        return (
                          <tr
                            key={item.uid}
                            onClick={() => setSelectedUid(item.uid)}
                            className={`cursor-pointer transition-colors ${
                              isSelected
                                ? 'bg-blue-50/60 dark:bg-blue-950/25'
                                : 'hover:bg-slate-50 dark:hover:bg-slate-800/40'
                            }`}
                          >
                            <td className="py-2.5 px-4 max-w-[260px]">
                              <div className="flex items-center gap-3">
                                <img
                                  src={item.processedPreviewUrl || item.objectUrl}
                                  alt={item.file.name}
                                  referrerPolicy="no-referrer"
                                  className="w-10 h-10 rounded-md object-cover border border-slate-200 dark:border-slate-700 checkerboard-bg shrink-0"
                                />
                                <div className="min-w-0">
                                  <div className="font-medium text-slate-900 dark:text-slate-100 truncate">
                                    {item.file.name}
                                  </div>
                                  <div className="text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums truncate">
                                    {item.result
                                      ? `${item.result.width} × ${item.result.height}`
                                      : `${item.naturalWidth} × ${item.naturalHeight}`}
                                    {editNotes.length > 0 ? ` · ${editNotes.join(' · ')}` : ''}
                                  </div>
                                </div>
                              </div>
                            </td>

                            <td className="py-2.5 px-3 whitespace-nowrap">
                              <span className="font-mono text-xs font-medium uppercase text-slate-900 dark:text-slate-100">
                                {item.settings.format}
                              </span>
                              <div className="font-mono text-[11px] text-slate-500 tabular-nums">
                                {item.settings.lossless
                                  ? 'Lossless'
                                  : item.settings.sizeMode === 'targetKb'
                                    ? `Max ${item.settings.targetSizeKb} KB`
                                    : `Q${item.settings.quality}`}
                              </div>
                            </td>

                            <td className="py-2.5 px-3 text-right font-mono text-xs text-slate-500 dark:text-slate-400 tabular-nums whitespace-nowrap">
                              {formatBytes(item.file.size)}
                            </td>

                            <td className="py-2.5 px-3 text-right font-mono text-xs tabular-nums whitespace-nowrap">
                              {item.result ? (
                                <div>
                                  <div className="font-medium text-slate-900 dark:text-slate-100">
                                    {formatBytes(item.result.outputSize)}
                                  </div>
                                  <div
                                    className={`text-[11px] ${
                                      item.result.savingsPercent > 0
                                        ? 'text-emerald-700 dark:text-emerald-400'
                                        : 'text-amber-600'
                                    }`}
                                  >
                                    {item.result.savingsPercent > 0
                                      ? `-${item.result.savingsPercent}%`
                                      : `+${Math.abs(item.result.savingsPercent)}%`}
                                  </div>
                                </div>
                              ) : (
                                <span className="text-slate-400">—</span>
                              )}
                            </td>

                            <td className="py-2.5 px-3 whitespace-nowrap text-xs">
                              {item.status === 'ready' && (
                                <span className="text-slate-600 dark:text-slate-400">Ready</span>
                              )}
                              {item.status === 'converting' && (
                                <span className="inline-flex items-center gap-1.5 text-blue-600 dark:text-blue-400 font-medium">
                                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                  Optimizing
                                </span>
                              )}
                              {item.status === 'done' && (
                                <span className="inline-flex items-center gap-1.5 text-emerald-700 dark:text-emerald-400 font-medium">
                                  <CheckCircle2 className="w-3.5 h-3.5" />
                                  Done
                                </span>
                              )}
                              {item.status === 'error' && (
                                <span
                                  title={item.error}
                                  className="inline-flex items-center gap-1.5 text-red-600 dark:text-red-400 font-medium"
                                >
                                  <AlertCircle className="w-3.5 h-3.5" />
                                  Error
                                </span>
                              )}
                            </td>

                            <td className="py-2.5 px-4 text-right whitespace-nowrap">
                              <div className="inline-flex items-center gap-1.5" onClick={(e) => e.stopPropagation()}>
                                {item.status === 'done' && item.result ? (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      triggerSingleDownload(item.result!.downloadUrl, item.result!.fileName)
                                    }
                                    className="px-2.5 py-1.5 text-xs font-medium rounded-md bg-emerald-600 hover:bg-emerald-700 text-white transition-colors inline-flex items-center gap-1"
                                  >
                                    <Download className="w-3.5 h-3.5" />
                                    Save
                                  </button>
                                ) : (
                                  <button
                                    type="button"
                                    disabled={item.status === 'converting'}
                                    onClick={() => convertSingleImage(item)}
                                    className="px-2.5 py-1.5 text-xs font-medium rounded-md border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40 transition-colors"
                                  >
                                    Optimize
                                  </button>
                                )}
                                <button
                                  type="button"
                                  aria-label="Remove image"
                                  onClick={() => removeItem(item.uid)}
                                  className="p-1.5 rounded-md text-slate-400 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-950/30 transition-colors"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Right: Size & Compression Settings Panel */}
        <aside className="xl:col-span-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-5">
          <div className="flex items-center gap-2 border-b border-slate-100 dark:border-slate-800 pb-3">
            <SlidersHorizontal className="w-4 h-4 text-slate-500" />
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Format & Size Optimization
            </h2>
          </div>

          {/* Target Format */}
          <div className="space-y-2">
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
              Target Format
            </label>
            <div className="grid grid-cols-2 gap-2">
              {(['webp', 'avif', 'png', 'jpeg'] as ImageTargetFormat[]).map((fmt) => {
                const active = activeSettings.format === fmt;
                const descMap: Record<ImageTargetFormat, string> = {
                  webp: 'Fast decode · Alpha',
                  avif: 'Smallest size · Alpha',
                  png: 'Lossless · Alpha',
                  jpeg: 'Universal · No Alpha',
                };
                return (
                  <button
                    key={fmt}
                    type="button"
                    onClick={() => updateSelectedSettings({ format: fmt })}
                    className={`py-2.5 px-3 rounded-lg border text-left transition-colors ${
                      active
                        ? 'border-blue-600 bg-blue-50 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300'
                        : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                    }`}
                  >
                    <div className="text-xs font-semibold uppercase">{fmt}</div>
                    <div className="text-[11px] opacity-75 mt-0.5">{descMap[fmt]}</div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Size Mode Toggle */}
          <div className="space-y-3">
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
              Compression Strategy
            </label>
            <div className="grid grid-cols-2 gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg">
              <button
                type="button"
                onClick={() => updateSelectedSettings({ sizeMode: 'quality' })}
                className={`py-1.5 text-xs font-medium rounded-md transition-colors ${
                  activeSettings.sizeMode === 'quality'
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                Quality Slider
              </button>
              <button
                type="button"
                onClick={() => updateSelectedSettings({ sizeMode: 'targetKb', lossless: false })}
                className={`py-1.5 text-xs font-medium rounded-md transition-colors ${
                  activeSettings.sizeMode === 'targetKb'
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                Target Size (KB)
              </button>
            </div>

            {activeSettings.sizeMode === 'quality' ? (
              <div className="space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="text-xs text-slate-600 dark:text-slate-400">Encoding Quality</span>
                  <span className="font-mono text-xs font-semibold text-blue-600 dark:text-blue-400 tabular-nums">
                    {activeSettings.lossless ? 'Lossless (100%)' : `${activeSettings.quality}%`}
                  </span>
                </div>
                <input
                  type="range"
                  min={10}
                  max={100}
                  disabled={activeSettings.lossless}
                  value={activeSettings.quality}
                  onChange={(e) => updateSelectedSettings({ quality: Number(e.target.value) })}
                  className="w-full accent-blue-600 disabled:opacity-40"
                />
                <label className="inline-flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={activeSettings.lossless}
                    onChange={(e) => updateSelectedSettings({ lossless: e.target.checked })}
                    className="rounded accent-blue-600"
                  />
                  Enable mathematical lossless encoding
                </label>
              </div>
            ) : (
              <div className="space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="text-xs text-slate-600 dark:text-slate-400">Max File Size Budget</span>
                  <span className="font-mono text-xs font-semibold text-blue-600 dark:text-blue-400 tabular-nums">
                    ≤ {activeSettings.targetSizeKb} KB
                  </span>
                </div>
                <div className="grid grid-cols-4 gap-1.5">
                  {[50, 100, 250, 500].map((kb) => (
                    <button
                      key={kb}
                      type="button"
                      onClick={() => updateSelectedSettings({ targetSizeKb: kb })}
                      className={`py-1.5 rounded-md font-mono text-xs tabular-nums border transition-colors ${
                        activeSettings.targetSizeKb === kb
                          ? 'border-blue-600 bg-blue-600 text-white'
                          : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300'
                      }`}
                    >
                      {kb}K
                    </button>
                  ))}
                </div>
                <input
                  type="number"
                  min={10}
                  max={10000}
                  value={activeSettings.targetSizeKb}
                  onChange={(e) =>
                    updateSelectedSettings({ targetSizeKb: Math.max(10, Number(e.target.value) || 50) })
                  }
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs font-mono text-slate-900 dark:text-slate-100"
                />
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  Automatically searches for the highest visual quality that stays under your KB budget.
                </p>
              </div>
            )}
          </div>

          {/* Resize Dimensions */}
          <div className="space-y-2.5">
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
              Dimensions & Scaling
            </label>
            <select
              value={
                activeSettings.resizeMode === 'original'
                  ? 'original'
                  : activeSettings.resizeMode === 'custom'
                    ? 'custom'
                    : String(activeSettings.maxDimension)
              }
              onChange={(e) => {
                const v = e.target.value;
                if (v === 'original') updateSelectedSettings({ resizeMode: 'original' });
                else if (v === 'custom') updateSelectedSettings({ resizeMode: 'custom' });
                else
                  updateSelectedSettings({
                    resizeMode: 'max',
                    maxDimension: Number(v),
                  });
              }}
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs text-slate-900 dark:text-slate-100"
            >
              <option value="original">Keep Original Dimensions</option>
              <option value="1920">Fit Within 1920 px (HD Web)</option>
              <option value="1280">Fit Within 1280 px (Standard Web)</option>
              <option value="800">Fit Within 800 px (Thumbnails)</option>
              <option value="custom">Custom Max Width × Height</option>
            </select>

            {activeSettings.resizeMode === 'custom' && (
              <div className="grid grid-cols-2 gap-2">
                <input
                  type="number"
                  min={16}
                  placeholder="Max W (px)"
                  value={activeSettings.customWidth}
                  onChange={(e) =>
                    updateSelectedSettings({ customWidth: Math.max(16, Number(e.target.value) || 0) })
                  }
                  className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-1.5 text-xs font-mono text-slate-900 dark:text-slate-100"
                />
                <input
                  type="number"
                  min={16}
                  placeholder="Max H (px)"
                  value={activeSettings.customHeight}
                  onChange={(e) =>
                    updateSelectedSettings({ customHeight: Math.max(16, Number(e.target.value) || 0) })
                  }
                  className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-1.5 text-xs font-mono text-slate-900 dark:text-slate-100"
                />
              </div>
            )}
          </div>

          {/* Compression Effort & EXIF */}
          <div className="space-y-3 pt-1">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
                Compression Effort
              </span>
              <span className="font-mono text-xs text-slate-500 tabular-nums">
                {activeSettings.effort} / 6
              </span>
            </div>
            <input
              type="range"
              min={0}
              max={6}
              value={activeSettings.effort}
              onChange={(e) => updateSelectedSettings({ effort: Number(e.target.value) })}
              className="w-full accent-blue-600"
            />
            <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer pt-1">
              <input
                type="checkbox"
                checked={activeSettings.stripMetadata}
                onChange={(e) => updateSelectedSettings({ stripMetadata: e.target.checked })}
                className="rounded accent-blue-600"
              />
              Strip EXIF/camera metadata for smaller files
            </label>
          </div>

          {items.length > 1 && selectedItem && (
            <button
              type="button"
              onClick={applySettingsToAll}
              className="w-full py-2 px-3 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors flex items-center justify-center gap-2"
            >
              <CopyCheck className="w-3.5 h-3.5" />
              Apply Optimization Settings to All ({items.length})
            </button>
          )}
        </aside>
      </div>
    </div>
  );
};
