import React, { useEffect, useRef, useState } from 'react';
import {
  Eraser,
  Pipette,
  Paintbrush,
  Undo2,
  RotateCcw,
  Check,
  Wand2,
  Loader2,
} from 'lucide-react';
import type { BgRemovalSettings, CropRect } from '../types/media';
import {
  loadImageElement,
  removeBackgroundFromImageData,
  renderProcessedImageBlob,
} from '../utils/backgroundRemover';

interface BackgroundRemoverPanelProps {
  imageUrl: string;
  crop: CropRect | null;
  settings: BgRemovalSettings;
  onUpdateSettings: (next: BgRemovalSettings) => void;
  onApplyProcessed: (blob: Blob, previewUrl: string, settings: BgRemovalSettings) => void;
}

type ToolMode = 'view' | 'eyedropper' | 'erase' | 'restore';

export const BackgroundRemoverPanel: React.FC<BackgroundRemoverPanelProps> = ({
  imageUrl,
  crop,
  settings,
  onUpdateSettings,
  onApplyProcessed,
}) => {
  const [localSettings, setLocalSettings] = useState<BgRemovalSettings>(settings);
  const [tool, setTool] = useState<ToolMode>('view');
  const [brushRadius, setBrushRadius] = useState(18);
  const [applying, setApplying] = useState(false);
  const [splitPos, setSplitPos] = useState(50);
  const [showOriginalOverlay, setShowOriginalOverlay] = useState(false);

  const previewCanvasRef = useRef<HTMLCanvasElement>(null);
  const originalCanvasRef = useRef<HTMLCanvasElement>(null);
  const baseImageDataRef = useRef<ImageData | null>(null);
  const brushMaskRef = useRef<Uint8Array | null>(null);
  const brushHistoryRef = useRef<Uint8Array[]>([]);
  const previewDimsRef = useRef<{ width: number; height: number }>({ width: 0, height: 0 });
  const isDrawingRef = useRef(false);
  const localSettingsRef = useRef(localSettings);
  localSettingsRef.current = localSettings;

  useEffect(() => {
    setLocalSettings(settings);
  }, [settings, imageUrl]);

  // Load working preview buffer (capped at 960px max dim for real-time interactive responsiveness)
  useEffect(() => {
    let cancelled = false;
    const initBuffer = async () => {
      try {
        const img = await loadImageElement(imageUrl);
        if (cancelled) return;

        const maxDim = 960;
        const scale = Math.min(1, maxDim / Math.max(img.naturalWidth, img.naturalHeight));
        const w = Math.max(1, Math.round(img.naturalWidth * scale));
        const h = Math.max(1, Math.round(img.naturalHeight * scale));

        previewDimsRef.current = { width: w, height: h };

        const origCanvas = originalCanvasRef.current;
        const prevCanvas = previewCanvasRef.current;
        if (!origCanvas || !prevCanvas) return;

        origCanvas.width = w;
        origCanvas.height = h;
        prevCanvas.width = w;
        prevCanvas.height = h;

        const oCtx = origCanvas.getContext('2d')!;
        oCtx.clearRect(0, 0, w, h);
        oCtx.drawImage(img, 0, 0, w, h);

        baseImageDataRef.current = oCtx.getImageData(0, 0, w, h);
        brushMaskRef.current = new Uint8Array(w * h);
        brushHistoryRef.current = [];

        renderPreview(localSettingsRef.current);
      } catch {
        // Ignore load race
      }
    };

    void initBuffer();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [imageUrl]);

  const renderPreview = (cfg: BgRemovalSettings) => {
    const baseData = baseImageDataRef.current;
    const canvas = previewCanvasRef.current;
    if (!baseData || !canvas) return;
    const ctx = canvas.getContext('2d')!;
    const output = removeBackgroundFromImageData(baseData, cfg, brushMaskRef.current || undefined);
    ctx.putImageData(output, 0, 0);
  };

  useEffect(() => {
    renderPreview(localSettings);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [localSettings]);

  const updateField = (patch: Partial<BgRemovalSettings>) => {
    const next = { ...localSettings, ...patch };
    setLocalSettings(next);
    onUpdateSettings(next);
  };

  const getCanvasCoords = (e: React.PointerEvent<HTMLCanvasElement>): { x: number; y: number } | null => {
    const canvas = previewCanvasRef.current;
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    const x = Math.floor(((e.clientX - rect.left) / rect.width) * canvas.width);
    const y = Math.floor(((e.clientY - rect.top) / rect.height) * canvas.height);
    return {
      x: Math.max(0, Math.min(canvas.width - 1, x)),
      y: Math.max(0, Math.min(canvas.height - 1, y)),
    };
  };

  const paintBrushAt = (cx: number, cy: number) => {
    const mask = brushMaskRef.current;
    const { width, height } = previewDimsRef.current;
    if (!mask || width === 0) return;

    const val = tool === 'erase' ? 1 : 2;
    const r = brushRadius;
    const rSq = r * r;

    for (let oy = -r; oy <= r; oy++) {
      const ny = cy + oy;
      if (ny < 0 || ny >= height) continue;
      for (let ox = -r; ox <= r; ox++) {
        if (ox * ox + oy * oy > rSq) continue;
        const nx = cx + ox;
        if (nx < 0 || nx >= width) continue;
        mask[ny * width + nx] = val;
      }
    }
    renderPreview(localSettings);
  };

  const handleCanvasPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const pt = getCanvasCoords(e);
    if (!pt) return;

    if (tool === 'eyedropper') {
      const base = baseImageDataRef.current;
      if (!base) return;
      const idx = (pt.y * base.width + pt.x) * 4;
      const rgb: [number, number, number] = [base.data[idx], base.data[idx + 1], base.data[idx + 2]];
      updateField({
        enabled: true,
        sampledColors: [...localSettings.sampledColors, rgb],
      });
      setTool('view');
      return;
    }

    if (tool === 'erase' || tool === 'restore') {
      if (brushMaskRef.current) {
        brushHistoryRef.current.push(new Uint8Array(brushMaskRef.current));
        if (brushHistoryRef.current.length > 15) brushHistoryRef.current.shift();
      }
      isDrawingRef.current = true;
      e.currentTarget.setPointerCapture(e.pointerId);
      paintBrushAt(pt.x, pt.y);
    }
  };

  const handleCanvasPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!isDrawingRef.current || (tool !== 'erase' && tool !== 'restore')) return;
    const pt = getCanvasCoords(e);
    if (pt) paintBrushAt(pt.x, pt.y);
  };

  const handleCanvasPointerUp = () => {
    isDrawingRef.current = false;
  };

  const handleUndoBrush = () => {
    const prev = brushHistoryRef.current.pop();
    if (!prev) return;
    brushMaskRef.current = prev;
    renderPreview(localSettings);
  };

  const handleResetAll = () => {
    const { width, height } = previewDimsRef.current;
    brushMaskRef.current = new Uint8Array(width * height);
    brushHistoryRef.current = [];
    const resetCfg: BgRemovalSettings = {
      enabled: false,
      mode: 'perimeter',
      tolerance: 26,
      feather: 3,
      decontaminate: 45,
      fillMode: 'transparent',
      fillColor: '#ffffff',
      sampledColors: [],
    };
    setLocalSettings(resetCfg);
    onUpdateSettings(resetCfg);
    setTool('view');
  };

  const handleApplyToOutput = async () => {
    setApplying(true);
    try {
      const blob = await renderProcessedImageBlob(
        imageUrl,
        crop,
        localSettings,
        brushMaskRef.current || undefined,
        previewDimsRef.current
      );
      const previewUrl = URL.createObjectURL(blob);
      onApplyProcessed(blob, previewUrl, localSettings);
    } finally {
      setApplying(false);
    }
  };

  return (
    <div className="space-y-4">
      {/* Action & Tool Strip */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => updateField({ enabled: true })}
            className={`px-3.5 py-1.5 text-xs font-semibold rounded-lg transition-colors inline-flex items-center gap-1.5 whitespace-nowrap ${
              localSettings.enabled
                ? 'bg-emerald-600 hover:bg-emerald-700 text-white'
                : 'bg-blue-600 hover:bg-blue-700 text-white'
            }`}
          >
            <Wand2 className="w-3.5 h-3.5" />
            {localSettings.enabled ? 'Background Removed' : 'Auto Remove Background'}
          </button>

          <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg">
            <button
              type="button"
              onClick={() => updateField({ mode: 'perimeter', enabled: true })}
              className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                localSettings.mode === 'perimeter'
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              Smart Perimeter
            </button>
            <button
              type="button"
              onClick={() => updateField({ mode: 'global', enabled: true })}
              className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                localSettings.mode === 'global'
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              Full Backdrop (Incl. Loops)
            </button>
          </div>
        </div>

        {/* Precision Tools */}
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => setTool(tool === 'eyedropper' ? 'view' : 'eyedropper')}
            className={`px-2.5 py-1.5 text-xs font-medium rounded-lg border transition-colors inline-flex items-center gap-1.5 whitespace-nowrap ${
              tool === 'eyedropper'
                ? 'border-blue-600 bg-blue-50 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300'
                : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800'
            }`}
          >
            <Pipette className="w-3.5 h-3.5" />
            Sample Color
          </button>
          <button
            type="button"
            onClick={() => setTool(tool === 'erase' ? 'view' : 'erase')}
            className={`px-2.5 py-1.5 text-xs font-medium rounded-lg border transition-colors inline-flex items-center gap-1.5 whitespace-nowrap ${
              tool === 'erase'
                ? 'border-blue-600 bg-blue-50 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300'
                : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800'
            }`}
          >
            <Eraser className="w-3.5 h-3.5" />
            Erase Brush
          </button>
          <button
            type="button"
            onClick={() => setTool(tool === 'restore' ? 'view' : 'restore')}
            className={`px-2.5 py-1.5 text-xs font-medium rounded-lg border transition-colors inline-flex items-center gap-1.5 whitespace-nowrap ${
              tool === 'restore'
                ? 'border-blue-600 bg-blue-50 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300'
                : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800'
            }`}
          >
            <Paintbrush className="w-3.5 h-3.5" />
            Restore Brush
          </button>
          <button
            type="button"
            onClick={handleUndoBrush}
            title="Undo brush stroke"
            className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
          >
            <Undo2 className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Interactive Checkerboard Viewport */}
      <div className="relative rounded-xl border border-slate-200 dark:border-slate-800 checkerboard-bg p-4 flex items-center justify-center min-h-[340px] max-h-[460px] overflow-hidden select-none">
        <div className="relative max-w-full max-h-[410px] flex items-center justify-center">
          <canvas
            ref={originalCanvasRef}
            className="hidden"
          />
          <canvas
            ref={previewCanvasRef}
            onPointerDown={handleCanvasPointerDown}
            onPointerMove={handleCanvasPointerMove}
            onPointerUp={handleCanvasPointerUp}
            onPointerCancel={handleCanvasPointerUp}
            className={`max-w-full max-h-[410px] w-auto h-auto object-contain rounded-sm ${
              tool === 'eyedropper'
                ? 'cursor-crosshair'
                : tool === 'erase' || tool === 'restore'
                  ? 'cursor-cell'
                  : 'cursor-default'
            }`}
          />

          {/* Original Split Comparison Overlay when enabled */}
          {showOriginalOverlay && (
            <div
              className="absolute inset-0 pointer-events-none overflow-hidden"
              style={{ clipPath: `inset(0 ${100 - splitPos}% 0 0)` }}
            >
              <img
                src={imageUrl}
                alt="Original Reference"
                referrerPolicy="no-referrer"
                className="w-full h-full object-contain"
              />
              <div
                className="absolute top-0 bottom-0 w-0.5 bg-blue-600"
                style={{ left: `${splitPos}%` }}
              />
            </div>
          )}
        </div>

        {tool !== 'view' && (
          <div className="absolute top-3 left-3 px-2.5 py-1 rounded-md bg-slate-900/85 text-white text-[11px] font-medium pointer-events-none">
            {tool === 'eyedropper'
              ? 'Click any background pixel to sample & remove'
              : tool === 'erase'
                ? `Drag to erase (${brushRadius}px)`
                : `Drag to restore (${brushRadius}px)`}
          </div>
        )}
      </div>

      {/* Parameter Sliders & Fill Options */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4 pt-1">
        <div className="space-y-1.5">
          <div className="flex justify-between text-xs">
            <span className="font-medium text-slate-700 dark:text-slate-300">Tolerance</span>
            <span className="font-mono tabular-nums text-slate-500">{localSettings.tolerance}</span>
          </div>
          <input
            type="range"
            min={6}
            max={75}
            value={localSettings.tolerance}
            onChange={(e) => updateField({ tolerance: Number(e.target.value), enabled: true })}
            className="w-full accent-blue-600"
          />
        </div>

        <div className="space-y-1.5">
          <div className="flex justify-between text-xs">
            <span className="font-medium text-slate-700 dark:text-slate-300">Edge Feather</span>
            <span className="font-mono tabular-nums text-slate-500">{localSettings.feather}px</span>
          </div>
          <input
            type="range"
            min={0}
            max={12}
            value={localSettings.feather}
            onChange={(e) => updateField({ feather: Number(e.target.value), enabled: true })}
            className="w-full accent-blue-600"
          />
        </div>

        <div className="space-y-1.5">
          <div className="flex justify-between text-xs">
            <span className="font-medium text-slate-700 dark:text-slate-300">Decontaminate</span>
            <span className="font-mono tabular-nums text-slate-500">{localSettings.decontaminate}%</span>
          </div>
          <input
            type="range"
            min={0}
            max={100}
            value={localSettings.decontaminate}
            onChange={(e) => updateField({ decontaminate: Number(e.target.value), enabled: true })}
            className="w-full accent-blue-600"
          />
        </div>

        <div className="space-y-1.5">
          <div className="flex justify-between text-xs">
            <span className="font-medium text-slate-700 dark:text-slate-300">
              {tool === 'erase' || tool === 'restore' ? 'Brush Size' : 'Backdrop Fill'}
            </span>
          </div>
          {tool === 'erase' || tool === 'restore' ? (
            <input
              type="range"
              min={4}
              max={64}
              value={brushRadius}
              onChange={(e) => setBrushRadius(Number(e.target.value))}
              className="w-full accent-blue-600"
            />
          ) : (
            <div className="flex items-center gap-1.5">
              {(['transparent', 'white', 'custom'] as const).map((fm) => (
                <button
                  key={fm}
                  type="button"
                  onClick={() => updateField({ fillMode: fm })}
                  className={`flex-1 py-1.5 px-2 text-[11px] font-medium rounded-md border capitalize transition-colors ${
                    localSettings.fillMode === fm
                      ? 'border-blue-600 bg-blue-50 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300'
                      : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300'
                  }`}
                >
                  {fm}
                </button>
              ))}
              {localSettings.fillMode === 'custom' && (
                <input
                  type="color"
                  value={localSettings.fillColor}
                  onChange={(e) => updateField({ fillColor: e.target.value })}
                  className="w-7 h-7 rounded cursor-pointer border border-slate-300 dark:border-slate-700"
                />
              )}
            </div>
          )}
        </div>
      </div>

      {/* Footer Controls: Split Compare + Reset + Apply */}
      <div className="flex flex-wrap items-center justify-between gap-3 pt-1 border-t border-slate-100 dark:border-slate-800">
        <div className="flex items-center gap-3">
          <label className="inline-flex items-center gap-2 text-xs text-slate-600 dark:text-slate-400 cursor-pointer">
            <input
              type="checkbox"
              checked={showOriginalOverlay}
              onChange={(e) => setShowOriginalOverlay(e.target.checked)}
              className="rounded accent-blue-600"
            />
            Compare Before / After
          </label>
          {showOriginalOverlay && (
            <input
              type="range"
              min={5}
              max={95}
              value={splitPos}
              onChange={(e) => setSplitPos(Number(e.target.value))}
              className="w-28 accent-blue-600"
            />
          )}
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={handleResetAll}
            className="px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors inline-flex items-center gap-1.5"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            Reset Mask
          </button>
          <button
            type="button"
            disabled={applying}
            onClick={handleApplyToOutput}
            className="px-4 py-1.5 text-xs font-semibold rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white transition-colors inline-flex items-center gap-1.5"
          >
            {applying ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Check className="w-3.5 h-3.5" />}
            Apply Background Cutout
          </button>
        </div>
      </div>
    </div>
  );
};
