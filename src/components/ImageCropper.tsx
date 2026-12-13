import React, { useEffect, useRef, useState } from 'react';
import { RotateCcw, RotateCw, FlipHorizontal2, FlipVertical2, Check, X } from 'lucide-react';
import type { CropRect } from '../types/media';

interface ImageCropperProps {
  imageUrl: string;
  initialCrop: CropRect | null;
  naturalWidth: number;
  naturalHeight: number;
  onLiveChange?: (crop: CropRect | null) => void;
  onApplyCrop: (crop: CropRect | null) => void;
}

type DragHandle =
  | 'move'
  | 'nw'
  | 'ne'
  | 'sw'
  | 'se'
  | 'n'
  | 's'
  | 'e'
  | 'w'
  | null;

const ASPECT_PRESETS: Array<{ label: string; ratio: number | null }> = [
  { label: 'Free', ratio: null },
  { label: '1:1', ratio: 1 },
  { label: '16:9', ratio: 16 / 9 },
  { label: '4:3', ratio: 4 / 3 },
  { label: '3:2', ratio: 3 / 2 },
  { label: '4:5', ratio: 4 / 5 },
  { label: '9:16', ratio: 9 / 16 },
];

export const ImageCropper: React.FC<ImageCropperProps> = ({
  imageUrl,
  initialCrop,
  naturalWidth,
  naturalHeight,
  onLiveChange,
  onApplyCrop,
}) => {
  const [rotate, setRotate] = useState(initialCrop?.rotate || 0);
  const [flipH, setFlipH] = useState(initialCrop?.flipH || false);
  const [flipV, setFlipV] = useState(initialCrop?.flipV || false);
  const [aspectRatio, setAspectRatio] = useState<number | null>(null);

  const swapDims = rotate === 90 || rotate === 270;
  const effW = Math.max(1, swapDims ? naturalHeight : naturalWidth);
  const effH = Math.max(1, swapDims ? naturalWidth : naturalHeight);

  const [rect, setRect] = useState<{ x: number; y: number; width: number; height: number }>(() => {
    if (initialCrop) {
      return {
        x: initialCrop.x,
        y: initialCrop.y,
        width: initialCrop.width,
        height: initialCrop.height,
      };
    }
    return { x: 0, y: 0, width: effW, height: effH };
  });

  const stageRef = useRef<HTMLDivElement>(null);
  const previewCanvasRef = useRef<HTMLCanvasElement>(null);
  const didInteractRef = useRef(false);
  const [dragState, setDragState] = useState<{
    handle: DragHandle;
    startX: number;
    startY: number;
    startRect: { x: number; y: number; width: number; height: number };
  } | null>(null);

  useEffect(() => {
    didInteractRef.current = false;
    if (initialCrop) {
      setRotate(initialCrop.rotate);
      setFlipH(initialCrop.flipH);
      setFlipV(initialCrop.flipV);
      setRect({
        x: initialCrop.x,
        y: initialCrop.y,
        width: initialCrop.width,
        height: initialCrop.height,
      });
    } else {
      setRotate(0);
      setFlipH(false);
      setFlipV(false);
      setRect({ x: 0, y: 0, width: naturalWidth, height: naturalHeight });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [imageUrl, naturalWidth, naturalHeight]);

  // Render accurately rotated + flipped preview on canvas matching Sharp pipeline order
  useEffect(() => {
    let cancelled = false;
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      if (cancelled) return;
      const canvas = previewCanvasRef.current;
      if (!canvas) return;
      const maxDim = 960;
      const scale = Math.min(1, maxDim / Math.max(effW, effH));
      const cw = Math.max(1, Math.round(effW * scale));
      const ch = Math.max(1, Math.round(effH * scale));
      canvas.width = cw;
      canvas.height = ch;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      ctx.clearRect(0, 0, cw, ch);
      ctx.save();
      ctx.translate(cw / 2, ch / 2);
      if (flipH || flipV) {
        ctx.scale(flipH ? -1 : 1, flipV ? -1 : 1);
      }
      if (rotate) {
        ctx.rotate((rotate * Math.PI) / 180);
      }
      const drawW = img.naturalWidth * scale;
      const drawH = img.naturalHeight * scale;
      ctx.drawImage(img, -drawW / 2, -drawH / 2, drawW, drawH);
      ctx.restore();
    };
    img.src = imageUrl;
    return () => {
      cancelled = true;
    };
  }, [imageUrl, rotate, flipH, flipV, effW, effH]);

  useEffect(() => {
    if (!onLiveChange || !didInteractRef.current) return;
    const isFullUnmodified =
      rotate === 0 &&
      !flipH &&
      !flipV &&
      rect.x === 0 &&
      rect.y === 0 &&
      rect.width === naturalWidth &&
      rect.height === naturalHeight;
    onLiveChange(
      isFullUnmodified
        ? null
        : {
            x: rect.x,
            y: rect.y,
            width: rect.width,
            height: rect.height,
            rotate,
            flipH,
            flipV,
          }
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rect, rotate, flipH, flipV]);

  const applyAspectPreset = (ratio: number | null) => {
    didInteractRef.current = true;
    setAspectRatio(ratio);
    if (!ratio) return;
    let newW = rect.width;
    let newH = Math.round(newW / ratio);
    if (newH > effH) {
      newH = effH;
      newW = Math.round(newH * ratio);
    }
    if (newW > effW) {
      newW = effW;
      newH = Math.round(newW / ratio);
    }
    const cx = Math.round(Math.min(effW - newW, Math.max(0, rect.x + (rect.width - newW) / 2)));
    const cy = Math.round(Math.min(effH - newH, Math.max(0, rect.y + (rect.height - newH) / 2)));
    setRect({ x: cx, y: cy, width: Math.max(10, newW), height: Math.max(10, newH) });
  };

  const handleRotate = (delta: number) => {
    didInteractRef.current = true;
    const nextRot = (((rotate + delta) % 360) + 360) % 360;
    const nextSwap = nextRot === 90 || nextRot === 270;
    const nw = nextSwap ? naturalHeight : naturalWidth;
    const nh = nextSwap ? naturalWidth : naturalHeight;
    setRotate(nextRot);
    setRect({ x: 0, y: 0, width: nw, height: nh });
  };

  useEffect(() => {
    if (!dragState) return;
    const onPointerMove = (e: PointerEvent) => {
      const stage = stageRef.current;
      if (!stage) return;
      const box = stage.getBoundingClientRect();
      if (box.width <= 0 || box.height <= 0) return;

      const scaleX = effW / box.width;
      const scaleY = effH / box.height;
      const dx = (e.clientX - dragState.startX) * scaleX;
      const dy = (e.clientY - dragState.startY) * scaleY;
      const s = dragState.startRect;
      const minSize = 24;

      if (dragState.handle === 'move') {
        const nx = Math.max(0, Math.min(effW - s.width, Math.round(s.x + dx)));
        const ny = Math.max(0, Math.min(effH - s.height, Math.round(s.y + dy)));
        setRect({ ...s, x: nx, y: ny });
        return;
      }

      let x = s.x;
      let y = s.y;
      let w = s.width;
      let h = s.height;

      const hnd = dragState.handle!;
      if (hnd.includes('e')) {
        w = Math.max(minSize, Math.min(effW - s.x, Math.round(s.width + dx)));
      }
      if (hnd.includes('s')) {
        h = Math.max(minSize, Math.min(effH - s.y, Math.round(s.height + dy)));
      }
      if (hnd.includes('w')) {
        const clampedDx = Math.min(s.width - minSize, Math.max(-s.x, Math.round(dx)));
        x = s.x + clampedDx;
        w = s.width - clampedDx;
      }
      if (hnd.includes('n')) {
        const clampedDy = Math.min(s.height - minSize, Math.max(-s.y, Math.round(dy)));
        y = s.y + clampedDy;
        h = s.height - clampedDy;
      }

      if (aspectRatio) {
        if (hnd === 'n' || hnd === 's') {
          w = Math.round(h * aspectRatio);
          if (x + w > effW) w = effW - x;
          h = Math.round(w / aspectRatio);
        } else {
          h = Math.round(w / aspectRatio);
          if (y + h > effH) {
            h = effH - y;
            w = Math.round(h * aspectRatio);
          }
        }
      }

      setRect({
        x: Math.max(0, Math.round(x)),
        y: Math.max(0, Math.round(y)),
        width: Math.max(minSize, Math.round(w)),
        height: Math.max(minSize, Math.round(h)),
      });
    };

    const onPointerUp = () => setDragState(null);
    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    return () => {
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
    };
  }, [dragState, effW, effH, aspectRatio]);

  const startDrag = (handle: DragHandle, e: React.PointerEvent) => {
    e.preventDefault();
    e.stopPropagation();
    didInteractRef.current = true;
    setDragState({
      handle,
      startX: e.clientX,
      startY: e.clientY,
      startRect: { ...rect },
    });
  };

  const leftPct = (rect.x / effW) * 100;
  const topPct = (rect.y / effH) * 100;
  const widthPct = (rect.width / effW) * 100;
  const heightPct = (rect.height / effH) * 100;

  return (
    <div className="space-y-4">
      {/* Toolbar: Aspect Ratio + Transform */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1">
          {ASPECT_PRESETS.map((preset) => {
            const active = aspectRatio === preset.ratio;
            return (
              <button
                key={preset.label}
                type="button"
                onClick={() => applyAspectPreset(preset.ratio)}
                className={`px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  active
                    ? 'bg-blue-600 text-white'
                    : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
                }`}
              >
                {preset.label}
              </button>
            );
          })}
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            title="Rotate 90° CCW"
            onClick={() => handleRotate(-90)}
            className="p-2 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
          >
            <RotateCcw className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            title="Rotate 90° CW"
            onClick={() => handleRotate(90)}
            className="p-2 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
          >
            <RotateCw className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            title="Flip Horizontal"
            onClick={() => {
              didInteractRef.current = true;
              setFlipH((v) => !v);
            }}
            className={`p-2 rounded-lg border transition-colors ${
              flipH
                ? 'border-blue-600 bg-blue-50 dark:bg-blue-950/40 text-blue-600'
                : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
            }`}
          >
            <FlipHorizontal2 className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            title="Flip Vertical"
            onClick={() => {
              didInteractRef.current = true;
              setFlipV((v) => !v);
            }}
            className={`p-2 rounded-lg border transition-colors ${
              flipV
                ? 'border-blue-600 bg-blue-50 dark:bg-blue-950/40 text-blue-600'
                : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
            }`}
          >
            <FlipVertical2 className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Interactive Crop Viewport */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 checkerboard-bg p-4 flex items-center justify-center min-h-[340px] max-h-[460px] overflow-hidden select-none">
        <div
          ref={stageRef}
          className="relative inline-block overflow-hidden shadow-sm"
          style={{
            aspectRatio: `${effW} / ${effH}`,
            maxHeight: '410px',
            maxWidth: '100%',
            width: effW >= effH ? 'min(100%, 640px)' : 'auto',
            height: effH > effW ? '410px' : 'auto',
          }}
        >
          <canvas
            ref={previewCanvasRef}
            className="w-full h-full block pointer-events-none"
          />

          {/* Dimmed outer mask via box-shadow on the crop box */}
          <div
            onPointerDown={(e) => startDrag('move', e)}
            style={{
              left: `${leftPct}%`,
              top: `${topPct}%`,
              width: `${widthPct}%`,
              height: `${heightPct}%`,
              boxShadow: '0 0 0 9999px rgba(15, 23, 42, 0.58)',
            }}
            className="absolute border-2 border-white cursor-move"
          >
            {/* Rule of thirds guides */}
            <div className="absolute inset-0 pointer-events-none">
              <div className="absolute left-1/3 top-0 bottom-0 w-px bg-white/40" />
              <div className="absolute left-2/3 top-0 bottom-0 w-px bg-white/40" />
              <div className="absolute top-1/3 left-0 right-0 h-px bg-white/40" />
              <div className="absolute top-2/3 left-0 right-0 h-px bg-white/40" />
            </div>

            {/* Corner & Edge Handles */}
            {(['nw', 'ne', 'sw', 'se', 'n', 's', 'w', 'e'] as const).map((h) => {
              const posClass =
                h === 'nw'
                  ? '-top-1.5 -left-1.5 cursor-nwse-resize'
                  : h === 'ne'
                    ? '-top-1.5 -right-1.5 cursor-nesw-resize'
                    : h === 'sw'
                      ? '-bottom-1.5 -left-1.5 cursor-nesw-resize'
                      : h === 'se'
                        ? '-bottom-1.5 -right-1.5 cursor-nwse-resize'
                        : h === 'n'
                          ? '-top-1.5 left-1/2 -translate-x-1/2 cursor-ns-resize'
                          : h === 's'
                            ? '-bottom-1.5 left-1/2 -translate-x-1/2 cursor-ns-resize'
                            : h === 'w'
                              ? 'top-1/2 -left-1.5 -translate-y-1/2 cursor-ew-resize'
                              : 'top-1/2 -right-1.5 -translate-y-1/2 cursor-ew-resize';

              return (
                <div
                  key={h}
                  onPointerDown={(e) => startDrag(h, e)}
                  className={`absolute w-3.5 h-3.5 bg-white border-2 border-blue-600 rounded-xs ${posClass}`}
                />
              );
            })}
          </div>
        </div>
      </div>

      {/* Exact Pixel Coordinates + Apply / Reset */}
      <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
        <div className="flex flex-wrap items-center gap-2 text-xs font-mono tabular-nums">
          <label className="flex items-center gap-1.5 text-slate-500 dark:text-slate-400">
            X
            <input
              type="number"
              min={0}
              max={effW - 10}
              value={rect.x}
              onChange={(e) => {
                didInteractRef.current = true;
                const v = Math.max(0, Math.min(effW - rect.width, Number(e.target.value) || 0));
                setRect((r) => ({ ...r, x: v }));
              }}
              className="w-16 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-1 text-slate-900 dark:text-slate-100"
            />
          </label>
          <label className="flex items-center gap-1.5 text-slate-500 dark:text-slate-400">
            Y
            <input
              type="number"
              min={0}
              max={effH - 10}
              value={rect.y}
              onChange={(e) => {
                didInteractRef.current = true;
                const v = Math.max(0, Math.min(effH - rect.height, Number(e.target.value) || 0));
                setRect((r) => ({ ...r, y: v }));
              }}
              className="w-16 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-1 text-slate-900 dark:text-slate-100"
            />
          </label>
          <label className="flex items-center gap-1.5 text-slate-500 dark:text-slate-400">
            W
            <input
              type="number"
              min={10}
              max={effW - rect.x}
              value={rect.width}
              onChange={(e) => {
                didInteractRef.current = true;
                const v = Math.max(10, Math.min(effW - rect.x, Number(e.target.value) || 10));
                setRect((r) => ({ ...r, width: v }));
              }}
              className="w-18 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-1 text-slate-900 dark:text-slate-100"
            />
          </label>
          <label className="flex items-center gap-1.5 text-slate-500 dark:text-slate-400">
            H
            <input
              type="number"
              min={10}
              max={effH - rect.y}
              value={rect.height}
              onChange={(e) => {
                didInteractRef.current = true;
                const v = Math.max(10, Math.min(effH - rect.y, Number(e.target.value) || 10));
                setRect((r) => ({ ...r, height: v }));
              }}
              className="w-18 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-1 text-slate-900 dark:text-slate-100"
            />
          </label>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => {
              setRotate(0);
              setFlipH(false);
              setFlipV(false);
              setAspectRatio(null);
              setRect({ x: 0, y: 0, width: naturalWidth, height: naturalHeight });
              onApplyCrop(null);
            }}
            className="px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors inline-flex items-center gap-1.5"
          >
            <X className="w-3.5 h-3.5" />
            Reset
          </button>
          <button
            type="button"
            onClick={() =>
              onApplyCrop({
                x: rect.x,
                y: rect.y,
                width: rect.width,
                height: rect.height,
                rotate,
                flipH,
                flipV,
              })
            }
            className="px-4 py-1.5 text-xs font-semibold rounded-lg bg-blue-600 hover:bg-blue-700 text-white transition-colors inline-flex items-center gap-1.5"
          >
            <Check className="w-3.5 h-3.5" />
            Apply Crop Framing
          </button>
        </div>
      </div>
    </div>
  );
};
