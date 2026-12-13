import React, { useRef, useState, useEffect } from 'react';
import {
  Music,
  Upload,
  Play,
  Pause,
  Download,
  Trash2,
  CheckCircle2,
  AlertCircle,
  Loader2,
  Disc3,
  ImagePlus,
  Archive,
  Sliders,
  Tags,
  Sparkles,
  CopyCheck,
} from 'lucide-react';
import type {
  AudioEncodingOptions,
  AudioMetadata,
  AudioQueueItem,
  AudioTargetFormat,
} from '../types/media';
import {
  downloadBatchZip,
  estimateAudioOutputBytes,
  formatBytes,
  formatDuration,
  parseJsonResponse,
  triggerSingleDownload,
} from '../utils/formatters';

interface AudioStudioProps {
  externalTriggerAddRef: React.MutableRefObject<(() => void) | null>;
}

const DEFAULT_ENCODING: AudioEncodingOptions = {
  format: 'mp3',
  bitrate: 320,
  sampleRate: 'original',
  channels: 'original',
  wavBitDepth: '16',
  flacLevel: 5,
};

const BITRATE_PRESETS = [128, 192, 256, 320];

export const AudioStudio: React.FC<AudioStudioProps> = ({ externalTriggerAddRef }) => {
  const [items, setItems] = useState<AudioQueueItem[]>([]);
  const [selectedUid, setSelectedUid] = useState<string | null>(null);
  const [globalEncoding, setGlobalEncoding] = useState<AudioEncodingOptions>(DEFAULT_ENCODING);
  const [inspectorTab, setInspectorTab] = useState<'encoding' | 'metadata'>('encoding');
  const [isDragging, setIsDragging] = useState(false);
  const [batchConverting, setBatchConverting] = useState(false);
  const [zipping, setZipping] = useState(false);
  const [playingUid, setPlayingUid] = useState<string | null>(null);
  const [audioCurrentTime, setAudioCurrentTime] = useState(0);
  const [audioDuration, setAudioDuration] = useState(0);
  const [loadingSample, setLoadingSample] = useState(false);
  const [batchAppliedNotice, setBatchAppliedNotice] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const coverInputRef = useRef<HTMLInputElement>(null);
  const audioElRef = useRef<HTMLAudioElement>(null);

  useEffect(() => {
    externalTriggerAddRef.current = () => {
      fileInputRef.current?.click();
    };
  }, [externalTriggerAddRef]);

  useEffect(() => {
    return () => {
      items.forEach((item) => {
        URL.revokeObjectURL(item.objectUrl);
        if (item.customCoverPreviewUrl) URL.revokeObjectURL(item.customCoverPreviewUrl);
      });
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const selectedItem = items.find((i) => i.uid === selectedUid) || items[0] || null;

  const probeAudioFile = async (uid: string, file: File) => {
    const fd = new FormData();
    fd.append('file', file);
    try {
      const res = await fetch('/api/audio/probe', { method: 'POST', body: fd });
      if (!res.ok) throw new Error('Probe failed');
      const data = await res.json();
      setItems((prev) =>
        prev.map((item) => {
          if (item.uid !== uid) return item;
          return {
            ...item,
            probing: false,
            duration: data.duration || 0,
            sourceCodec: data.codec || item.sourceCodec,
            sourceBitrate: data.bitrate || 0,
            sourceSampleRate: data.sampleRate || 44100,
            sourceChannels: data.channels || 2,
            originalCoverUrl: data.coverDataUrl || null,
            metadata: {
              title: data.tags?.title || item.metadata.title,
              artist: data.tags?.artist || '',
              album: data.tags?.album || '',
              track: data.tags?.track || '',
              year: data.tags?.year || '',
              genre: data.tags?.genre || '',
              comment: data.tags?.comment || '',
              preserveOriginalArt: Boolean(data.hasOriginalArt),
            },
          };
        })
      );
    } catch {
      setItems((prev) =>
        prev.map((item) => (item.uid === uid ? { ...item, probing: false } : item))
      );
    }
  };

  const addFiles = (fileList: FileList | File[]) => {
    const incoming = Array.from(fileList).filter((f) => {
      const ext = f.name.split('.').pop()?.toLowerCase() || '';
      return (
        f.type.startsWith('audio/') ||
        ['mp3', 'wav', 'flac', 'm4a', 'ogg', 'aac', 'opus', 'webm', 'mp4', 'wma', 'aiff', 'alac'].includes(ext)
      );
    });
    if (incoming.length === 0) return;

    const newItems: AudioQueueItem[] = incoming.map((file) => {
      const uid = crypto.randomUUID();
      const baseTitle = file.name.replace(/\.[^/.]+$/, '');
      const ext = file.name.split('.').pop()?.toLowerCase() || 'audio';
      return {
        uid,
        file,
        objectUrl: URL.createObjectURL(file),
        probing: true,
        duration: 0,
        sourceCodec: ext.toUpperCase(),
        sourceBitrate: 0,
        sourceSampleRate: 44100,
        sourceChannels: 2,
        originalCoverUrl: null,
        customCoverFile: null,
        customCoverPreviewUrl: null,
        metadata: {
          title: baseTitle,
          artist: '',
          album: '',
          track: '',
          year: '',
          genre: '',
          comment: '',
          preserveOriginalArt: false,
        },
        encoding: { ...globalEncoding },
        status: 'ready',
      };
    });

    setItems((prev) => {
      const merged = [...prev, ...newItems];
      if (!selectedUid && merged.length > 0) {
        setSelectedUid(merged[0].uid);
      }
      return merged;
    });

    newItems.forEach((item) => {
      void probeAudioFile(item.uid, item.file);
    });
  };

  const loadSampleAudio = async () => {
    setLoadingSample(true);
    try {
      const res = await fetch('/api/samples/audio');
      const blob = await res.blob();
      const sampleFile = new File([blob], 'warm_chord_demo.wav', { type: 'audio/wav' });
      addFiles([sampleFile]);
    } finally {
      setLoadingSample(false);
    }
  };

  const removeItem = (uid: string) => {
    if (playingUid === uid && audioElRef.current) {
      audioElRef.current.pause();
      setPlayingUid(null);
    }
    setItems((prev) => {
      const target = prev.find((i) => i.uid === uid);
      if (target) {
        URL.revokeObjectURL(target.objectUrl);
        if (target.customCoverPreviewUrl) URL.revokeObjectURL(target.customCoverPreviewUrl);
      }
      const next = prev.filter((i) => i.uid !== uid);
      if (selectedUid === uid) {
        setSelectedUid(next[0]?.uid || null);
      }
      return next;
    });
  };

  const updateSelectedEncoding = (patch: Partial<AudioEncodingOptions>) => {
    const nextGlobal = { ...globalEncoding, ...patch };
    setGlobalEncoding(nextGlobal);
    if (!selectedItem) return;
    setItems((prev) =>
      prev.map((item) =>
        item.uid === selectedItem.uid
          ? {
              ...item,
              encoding: { ...item.encoding, ...patch },
              status: item.status === 'done' ? 'ready' : item.status,
            }
          : item
      )
    );
  };

  const applyEncodingToAll = () => {
    if (!selectedItem) return;
    const sourceEnc = { ...selectedItem.encoding };
    setGlobalEncoding(sourceEnc);
    setItems((prev) =>
      prev.map((item) => ({
        ...item,
        encoding: { ...sourceEnc },
        status: item.status === 'done' ? 'ready' : item.status,
      }))
    );
    showNotice('Encoding settings applied to all tracks');
  };

  const updateSelectedMetadata = (patch: Partial<AudioMetadata>) => {
    if (!selectedItem) return;
    setItems((prev) =>
      prev.map((item) =>
        item.uid === selectedItem.uid
          ? {
              ...item,
              metadata: { ...item.metadata, ...patch },
              status: item.status === 'done' ? 'ready' : item.status,
            }
          : item
      )
    );
  };

  const applySharedTagsToAll = () => {
    if (!selectedItem) return;
    const { artist, album, year, genre, comment } = selectedItem.metadata;
    const coverFile = selectedItem.customCoverFile;
    setItems((prev) =>
      prev.map((item) => {
        const newCoverUrl = coverFile ? URL.createObjectURL(coverFile) : item.customCoverPreviewUrl;
        return {
          ...item,
          customCoverFile: coverFile || item.customCoverFile,
          customCoverPreviewUrl: newCoverUrl,
          metadata: {
            ...item.metadata,
            artist,
            album,
            year,
            genre,
            comment,
          },
          status: item.status === 'done' ? 'ready' : item.status,
        };
      })
    );
    showNotice('Album, artist, and artwork applied to all tracks');
  };

  const showNotice = (msg: string) => {
    setBatchAppliedNotice(msg);
    setTimeout(() => setBatchAppliedNotice(null), 2600);
  };

  const handleCoverArtPick = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !selectedItem) return;
    const previewUrl = URL.createObjectURL(file);
    setItems((prev) =>
      prev.map((item) => {
        if (item.uid !== selectedItem.uid) return item;
        if (item.customCoverPreviewUrl) URL.revokeObjectURL(item.customCoverPreviewUrl);
        return {
          ...item,
          customCoverFile: file,
          customCoverPreviewUrl: previewUrl,
          metadata: { ...item.metadata, preserveOriginalArt: true },
          status: item.status === 'done' ? 'ready' : item.status,
        };
      })
    );
    e.target.value = '';
  };

  const removeSelectedCoverArt = () => {
    if (!selectedItem) return;
    setItems((prev) =>
      prev.map((item) => {
        if (item.uid !== selectedItem.uid) return item;
        if (item.customCoverPreviewUrl) URL.revokeObjectURL(item.customCoverPreviewUrl);
        return {
          ...item,
          customCoverFile: null,
          customCoverPreviewUrl: null,
          originalCoverUrl: null,
          metadata: { ...item.metadata, preserveOriginalArt: false },
          status: item.status === 'done' ? 'ready' : item.status,
        };
      })
    );
  };

  const convertSingleItem = async (item: AudioQueueItem) => {
    setItems((prev) =>
      prev.map((i) => (i.uid === item.uid ? { ...i, status: 'converting', error: undefined } : i))
    );

    const fd = new FormData();
    fd.append('file', item.file);
    if (item.customCoverFile) {
      fd.append('coverArt', item.customCoverFile);
    }
    const effectiveChannels =
      item.encoding.format === 'mp3' &&
      item.encoding.channels === 'original' &&
      item.sourceChannels > 2
        ? '2'
        : item.encoding.channels;

    fd.append('format', item.encoding.format);
    fd.append('bitrate', String(item.encoding.bitrate));
    fd.append('sampleRate', item.encoding.sampleRate);
    fd.append('channels', effectiveChannels);
    fd.append('wavBitDepth', item.encoding.wavBitDepth);
    fd.append('flacLevel', String(item.encoding.flacLevel));
    fd.append('metadata', JSON.stringify(item.metadata));

    try {
      const res = await fetch('/api/audio/convert', { method: 'POST', body: fd });
      const data = await parseJsonResponse<NonNullable<AudioQueueItem['result']>>(
        res,
        'Conversion failed'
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

  const convertAll = async () => {
    if (items.length === 0 || batchConverting) return;
    setBatchConverting(true);
    try {
      for (const item of items) {
        await convertSingleItem(item);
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
      await downloadBatchZip(doneIds, 'sonikframe-audio-batch');
    } finally {
      setZipping(false);
    }
  };

  const togglePlay = (item: AudioQueueItem) => {
    const el = audioElRef.current;
    if (!el) return;
    if (playingUid === item.uid) {
      el.pause();
      setPlayingUid(null);
    } else {
      el.src = item.objectUrl;
      el.play().catch(() => {});
      setPlayingUid(item.uid);
    }
  };

  const completedCount = items.filter((i) => i.status === 'done').length;
  const totalSourceBytes = items.reduce((acc, i) => acc + i.file.size, 0);
  const totalOutputBytes = items.reduce((acc, i) => acc + (i.result?.size || 0), 0);
  const activeCoverUrl =
    selectedItem?.customCoverPreviewUrl ||
    (selectedItem?.metadata.preserveOriginalArt ? selectedItem.originalCoverUrl : null);

  return (
    <div className="space-y-6">
      <audio
        ref={audioElRef}
        onTimeUpdate={(e) => setAudioCurrentTime(e.currentTarget.currentTime)}
        onLoadedMetadata={(e) => setAudioDuration(e.currentTarget.duration)}
        onEnded={() => setPlayingUid(null)}
        className="hidden"
      />

      <input
        ref={fileInputRef}
        type="file"
        multiple
        accept="audio/*,.mp3,.wav,.flac,.m4a,.ogg,.aac,.opus,.webm,.mp4,.aiff,.wma,.alac"
        onChange={(e) => {
          if (e.target.files) addFiles(e.target.files);
          e.target.value = '';
        }}
        className="hidden"
      />

      <input
        ref={coverInputRef}
        type="file"
        accept="image/jpeg,image/png,image/webp"
        onChange={handleCoverArtPick}
        className="hidden"
      />

      {/* Top Studio Header & Quick Actions */}
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4 border-b border-slate-200 dark:border-slate-800 pb-5">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
            Batch Audio Converter & Tag Editor
          </h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
            Transcode between MP3, WAV, and FLAC with custom bitrates, sample rates, and embedded ID3/Vorbis artwork.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3 shrink-0">
          <button
            type="button"
            onClick={loadSampleAudio}
            disabled={loadingSample}
            className="px-3.5 py-2 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 flex items-center gap-2"
          >
            {loadingSample ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Sparkles className="w-3.5 h-3.5" />}
            Load Sample Track
          </button>

          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="px-4 py-2 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 flex items-center gap-2"
          >
            <Upload className="w-3.5 h-3.5" />
            Add Audio Files
          </button>

          {completedCount > 0 && (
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
            onClick={convertAll}
            disabled={items.length === 0 || batchConverting}
            className="px-5 py-2 text-xs font-semibold rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-45 disabled:pointer-events-none text-white transition-colors whitespace-nowrap shrink-0 flex items-center gap-2"
          >
            {batchConverting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Music className="w-3.5 h-3.5" />}
            {batchConverting ? 'Converting Batch...' : `Convert All (${items.length})`}
          </button>
        </div>
      </div>

      {/* Main Split Workspace */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        {/* Left: Batch Queue + Dropzone */}
        <div className="xl:col-span-8 space-y-4">
          {/* Dropzone */}
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setIsDragging(true);
            }}
            onDragLeave={() => setIsDragging(false)}
            onDrop={(e) => {
              e.preventDefault();
              setIsDragging(false);
              if (e.dataTransfer.files) addFiles(e.dataTransfer.files);
            }}
            onClick={() => fileInputRef.current?.click()}
            className={`cursor-pointer rounded-xl border border-dashed transition-colors px-6 py-6 flex flex-col sm:flex-row items-center justify-between gap-4 ${
              isDragging
                ? 'border-blue-600 bg-blue-50/70 dark:bg-blue-950/30'
                : 'border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:border-slate-400 dark:hover:border-slate-600'
            }`}
          >
            <div className="flex items-center gap-4">
              <div className="w-11 h-11 rounded-lg bg-slate-100 dark:bg-slate-800 flex items-center justify-center text-slate-600 dark:text-slate-300 shrink-0">
                <Upload className="w-5 h-5" />
              </div>
              <div>
                <p className="text-sm font-medium text-slate-900 dark:text-slate-100">
                  Drop MP3, WAV, FLAC, M4A, or OGG files here
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  Batch queue up to 200 MB per file · Click to browse local tracks
                </p>
              </div>
            </div>
            <span className="text-xs font-medium text-blue-600 dark:text-blue-400 whitespace-nowrap shrink-0">
              Browse Files
            </span>
          </div>

          {/* Batch Queue Table */}
          {items.length === 0 ? (
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 py-14 px-6 text-center">
              <Disc3 className="w-9 h-9 text-slate-300 dark:text-slate-600 mx-auto mb-3" />
              <h2 className="text-base font-medium text-slate-900 dark:text-slate-100">
                Your audio batch queue is empty
              </h2>
              <p className="text-sm text-slate-500 dark:text-slate-400 max-w-md mx-auto mt-1">
                Add one or more audio tracks to configure custom bitrates, edit album tags, and batch export to MP3, WAV, or FLAC.
              </p>
              <div className="mt-5 flex items-center justify-center gap-3">
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="px-4 py-2 text-xs font-medium rounded-lg bg-blue-600 hover:bg-blue-700 text-white transition-colors"
                >
                  Select Audio Files
                </button>
                <button
                  type="button"
                  onClick={loadSampleAudio}
                  className="px-4 py-2 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
                >
                  Try Sample WAV
                </button>
              </div>
            </div>
          ) : (
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
              {/* Summary Strip */}
              <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-4 text-xs text-slate-600 dark:text-slate-400">
                <div className="flex items-center gap-3">
                  <span className="font-medium text-slate-900 dark:text-slate-100 tabular-nums">
                    {items.length} {items.length === 1 ? 'track' : 'tracks'} queued
                  </span>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono tabular-nums">Input {formatBytes(totalSourceBytes)}</span>
                  {totalOutputBytes > 0 && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono tabular-nums text-slate-900 dark:text-slate-100">
                        Exported {formatBytes(totalOutputBytes)}
                      </span>
                    </>
                  )}
                </div>

                {playingUid && (
                  <div className="flex items-center gap-2 font-mono tabular-nums text-blue-600 dark:text-blue-400">
                    <span>Playing</span>
                    <span>
                      {formatDuration(audioCurrentTime)} / {formatDuration(audioDuration)}
                    </span>
                  </div>
                )}
              </div>

              {/* Compact Data Table */}
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-slate-800 text-[11px] font-medium text-slate-500 dark:text-slate-400 bg-slate-50/70 dark:bg-slate-950/40">
                      <th className="py-2.5 px-4 w-10"></th>
                      <th className="py-2.5 px-3">Track & Tags</th>
                      <th className="py-2.5 px-3">Target</th>
                      <th className="py-2.5 px-3 text-right">Size</th>
                      <th className="py-2.5 px-3">Status</th>
                      <th className="py-2.5 px-4 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70 text-sm">
                    {items.map((item) => {
                      const isSelected = selectedItem?.uid === item.uid;
                      const isPlaying = playingUid === item.uid;
                      const estBytes = estimateAudioOutputBytes(
                        item.duration,
                        item.sourceSampleRate,
                        item.sourceChannels,
                        item.encoding
                      );
                      const coverSrc =
                        item.customCoverPreviewUrl ||
                        (item.metadata.preserveOriginalArt ? item.originalCoverUrl : null);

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
                          <td className="py-2.5 px-4">
                            <button
                              type="button"
                              aria-label={isPlaying ? 'Pause preview' : 'Play preview'}
                              onClick={(e) => {
                                e.stopPropagation();
                                togglePlay(item);
                              }}
                              className={`w-8 h-8 rounded-lg flex items-center justify-center transition-colors ${
                                isPlaying
                                  ? 'bg-blue-600 text-white'
                                  : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-700'
                              }`}
                            >
                              {isPlaying ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5 ml-0.5" />}
                            </button>
                          </td>

                          <td className="py-2.5 px-3 max-w-[260px]">
                            <div className="flex items-center gap-3">
                              {coverSrc ? (
                                <img
                                  src={coverSrc}
                                  alt={item.metadata.title}
                                  referrerPolicy="no-referrer"
                                  className="w-9 h-9 rounded-md object-cover border border-slate-200 dark:border-slate-700 shrink-0"
                                />
                              ) : (
                                <div className="w-9 h-9 rounded-md bg-slate-100 dark:bg-slate-800 flex items-center justify-center text-slate-400 shrink-0">
                                  <Music className="w-4 h-4" />
                                </div>
                              )}
                              <div className="min-w-0">
                                <div className="font-medium text-slate-900 dark:text-slate-100 truncate">
                                  {item.metadata.title || item.file.name}
                                </div>
                                <div className="text-xs text-slate-500 dark:text-slate-400 truncate flex items-center gap-1.5">
                                  <span>{item.metadata.artist || 'Unknown Artist'}</span>
                                  <span aria-hidden="true">·</span>
                                  <span className="font-mono tabular-nums">
                                    {item.probing ? 'Reading...' : formatDuration(item.duration)}
                                  </span>
                                  <span aria-hidden="true">·</span>
                                  <span className="font-mono">{item.sourceCodec}</span>
                                </div>
                              </div>
                            </div>
                          </td>

                          <td className="py-2.5 px-3 whitespace-nowrap">
                            <div className="font-mono text-xs font-medium text-slate-900 dark:text-slate-100 uppercase">
                              {item.encoding.format}
                            </div>
                            <div className="font-mono text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                              {item.encoding.format === 'mp3'
                                ? `${item.encoding.bitrate} kbps`
                                : item.encoding.format === 'wav'
                                  ? `${item.encoding.wavBitDepth}-bit PCM`
                                  : `Lvl ${item.encoding.flacLevel} · ${item.encoding.wavBitDepth}-bit`}
                            </div>
                          </td>

                          <td className="py-2.5 px-3 text-right whitespace-nowrap font-mono text-xs tabular-nums">
                            <div className="text-slate-500 dark:text-slate-400">{formatBytes(item.file.size)}</div>
                            <div className="text-slate-900 dark:text-slate-100 font-medium">
                              {item.result
                                ? formatBytes(item.result.size)
                                : estBytes > 0
                                  ? `~${formatBytes(estBytes)}`
                                  : '—'}
                            </div>
                          </td>

                          <td className="py-2.5 px-3 whitespace-nowrap text-xs">
                            {item.status === 'ready' && (
                              <span className="text-slate-600 dark:text-slate-400">Ready</span>
                            )}
                            {item.status === 'converting' && (
                              <span className="inline-flex items-center gap-1.5 text-blue-600 dark:text-blue-400 font-medium">
                                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                Converting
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
                                  onClick={() => triggerSingleDownload(item.result!.downloadUrl, item.result!.fileName)}
                                  className="px-2.5 py-1.5 text-xs font-medium rounded-md bg-emerald-600 hover:bg-emerald-700 text-white transition-colors inline-flex items-center gap-1"
                                >
                                  <Download className="w-3.5 h-3.5" />
                                  Save
                                </button>
                              ) : (
                                <button
                                  type="button"
                                  disabled={item.status === 'converting'}
                                  onClick={() => convertSingleItem(item)}
                                  className="px-2.5 py-1.5 text-xs font-medium rounded-md border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40 transition-colors"
                                >
                                  Convert
                                </button>
                              )}
                              <button
                                type="button"
                                aria-label="Remove track"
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
          )}
        </div>

        {/* Right: Inspector Panel (Encoding Settings & Metadata Editor) */}
        <aside className="xl:col-span-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-5">
          {/* Inspector Segmented Switcher */}
          <div className="grid grid-cols-2 gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg">
            <button
              type="button"
              onClick={() => setInspectorTab('encoding')}
              className={`py-2 px-3 text-xs font-medium rounded-md transition-colors flex items-center justify-center gap-1.5 whitespace-nowrap ${
                inspectorTab === 'encoding'
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              <Sliders className="w-3.5 h-3.5" />
              Format & Bitrate
            </button>
            <button
              type="button"
              onClick={() => setInspectorTab('metadata')}
              className={`py-2 px-3 text-xs font-medium rounded-md transition-colors flex items-center justify-center gap-1.5 whitespace-nowrap ${
                inspectorTab === 'metadata'
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              <Tags className="w-3.5 h-3.5" />
              Metadata & Art
            </button>
          </div>

          {batchAppliedNotice && (
            <div className="px-3 py-2 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900 text-xs text-emerald-800 dark:text-emerald-300 flex items-center gap-2">
              <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
              <span>{batchAppliedNotice}</span>
            </div>
          )}

          {inspectorTab === 'encoding' ? (
            <div className="space-y-5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-slate-500 dark:text-slate-400 truncate">
                  {selectedItem ? `Editing: ${selectedItem.file.name}` : 'Default Batch Preset'}
                </span>
              </div>

              {/* Format Selector */}
              <div className="space-y-2">
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Target Output Format
                </label>
                <div className="grid grid-cols-3 gap-2">
                  {(['mp3', 'wav', 'flac'] as AudioTargetFormat[]).map((fmt) => {
                    const active = (selectedItem?.encoding.format || globalEncoding.format) === fmt;
                    return (
                      <button
                        key={fmt}
                        type="button"
                        onClick={() => updateSelectedEncoding({ format: fmt })}
                        className={`py-2.5 px-3 rounded-lg border text-xs font-semibold uppercase tracking-wide transition-colors ${
                          active
                            ? 'border-blue-600 bg-blue-50 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300'
                            : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                        }`}
                      >
                        {fmt}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Format-specific Bitrate / Depth Controls */}
              {(selectedItem?.encoding.format || globalEncoding.format) === 'mp3' && (
                <div className="space-y-3">
                  <div className="flex items-center justify-between">
                    <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                      Custom MP3 Bitrate
                    </label>
                    <span className="font-mono text-xs font-semibold text-blue-600 dark:text-blue-400 tabular-nums">
                      {selectedItem?.encoding.bitrate || globalEncoding.bitrate} kbps
                    </span>
                  </div>
                  <div className="grid grid-cols-4 gap-1.5">
                    {BITRATE_PRESETS.map((br) => {
                      const active = (selectedItem?.encoding.bitrate || globalEncoding.bitrate) === br;
                      return (
                        <button
                          key={br}
                          type="button"
                          onClick={() => updateSelectedEncoding({ bitrate: br })}
                          className={`py-1.5 rounded-md font-mono text-xs tabular-nums border transition-colors ${
                            active
                              ? 'border-blue-600 bg-blue-600 text-white'
                              : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                          }`}
                        >
                          {br}k
                        </button>
                      );
                    })}
                  </div>
                  <input
                    type="range"
                    min={64}
                    max={320}
                    step={8}
                    value={selectedItem?.encoding.bitrate || globalEncoding.bitrate}
                    onChange={(e) => updateSelectedEncoding({ bitrate: Number(e.target.value) })}
                    className="w-full accent-blue-600"
                  />
                  <div className="flex justify-between text-[11px] font-mono text-slate-400 tabular-nums">
                    <span>64 kbps (Compact)</span>
                    <span>320 kbps (Studio)</span>
                  </div>
                </div>
              )}

              {(selectedItem?.encoding.format || globalEncoding.format) === 'wav' && (
                <div className="space-y-2">
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                    PCM Bit Depth
                  </label>
                  <div className="grid grid-cols-2 gap-2">
                    {(['16', '24'] as const).map((depth) => {
                      const active = (selectedItem?.encoding.wavBitDepth || globalEncoding.wavBitDepth) === depth;
                      return (
                        <button
                          key={depth}
                          type="button"
                          onClick={() => updateSelectedEncoding({ wavBitDepth: depth })}
                          className={`py-2 px-3 rounded-lg border text-xs font-medium transition-colors ${
                            active
                              ? 'border-blue-600 bg-blue-50 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300'
                              : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                          }`}
                        >
                          {depth}-bit Linear PCM
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {(selectedItem?.encoding.format || globalEncoding.format) === 'flac' && (
                <div className="space-y-3">
                  <div className="flex items-center justify-between">
                    <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                      FLAC Compression Level
                    </label>
                    <span className="font-mono text-xs font-semibold text-blue-600 dark:text-blue-400 tabular-nums">
                      Level {selectedItem?.encoding.flacLevel ?? globalEncoding.flacLevel}
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={8}
                    step={1}
                    value={selectedItem?.encoding.flacLevel ?? globalEncoding.flacLevel}
                    onChange={(e) => updateSelectedEncoding({ flacLevel: Number(e.target.value) })}
                    className="w-full accent-blue-600"
                  />
                  <div className="flex justify-between text-[11px] font-mono text-slate-400 tabular-nums">
                    <span>0 (Fastest)</span>
                    <span>5 (Balanced)</span>
                    <span>8 (Smallest)</span>
                  </div>
                  <div className="grid grid-cols-2 gap-2 pt-1">
                    {(['16', '24'] as const).map((depth) => {
                      const active = (selectedItem?.encoding.wavBitDepth || globalEncoding.wavBitDepth) === depth;
                      return (
                        <button
                          key={depth}
                          type="button"
                          onClick={() => updateSelectedEncoding({ wavBitDepth: depth })}
                          className={`py-2 px-3 rounded-lg border text-xs font-medium transition-colors ${
                            active
                              ? 'border-blue-600 bg-blue-50 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300'
                              : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                          }`}
                        >
                          {depth}-bit Lossless
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Sample Rate & Channels */}
              <div className="grid grid-cols-2 gap-3 pt-1">
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                    Sample Rate
                  </label>
                  <select
                    value={selectedItem?.encoding.sampleRate || globalEncoding.sampleRate}
                    onChange={(e) =>
                      updateSelectedEncoding({
                        sampleRate: e.target.value as AudioEncodingOptions['sampleRate'],
                      })
                    }
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs text-slate-900 dark:text-slate-100"
                  >
                    <option value="original">Keep Original</option>
                    <option value="44100">44.1 kHz (CD)</option>
                    <option value="48000">48 kHz (Studio)</option>
                    <option value="96000">96 kHz (Hi-Res)</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                    Channels
                  </label>
                  <select
                    value={selectedItem?.encoding.channels || globalEncoding.channels}
                    onChange={(e) =>
                      updateSelectedEncoding({
                        channels: e.target.value as AudioEncodingOptions['channels'],
                      })
                    }
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs text-slate-900 dark:text-slate-100"
                  >
                    <option value="original">Keep Original</option>
                    <option value="2">Stereo (2 ch)</option>
                    <option value="1">Mono (1 ch)</option>
                  </select>
                </div>
              </div>

              {items.length > 1 && selectedItem && (
                <button
                  type="button"
                  onClick={applyEncodingToAll}
                  className="w-full py-2 px-3 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors flex items-center justify-center gap-2"
                >
                  <CopyCheck className="w-3.5 h-3.5" />
                  Apply Format & Bitrate to All ({items.length})
                </button>
              )}
            </div>
          ) : !selectedItem ? (
            <div className="py-10 text-center text-xs text-slate-500 dark:text-slate-400">
              Select a track in the queue to inspect and edit its ID3 / Vorbis metadata tags and cover art.
            </div>
          ) : (
            <div className="space-y-4">
              {/* Cover Art Slot */}
              <div className="flex items-center gap-4">
                <div className="w-16 h-16 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 overflow-hidden flex items-center justify-center shrink-0">
                  {activeCoverUrl ? (
                    <img
                      src={activeCoverUrl}
                      alt="Cover Art"
                      referrerPolicy="no-referrer"
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <Disc3 className="w-6 h-6 text-slate-400" />
                  )}
                </div>
                <div className="space-y-1.5 min-w-0">
                  <div className="text-xs font-medium text-slate-900 dark:text-slate-100">
                    Album Cover Artwork
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => coverInputRef.current?.click()}
                      className="px-2.5 py-1.5 text-xs font-medium rounded-md border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors inline-flex items-center gap-1.5"
                    >
                      <ImagePlus className="w-3.5 h-3.5" />
                      {activeCoverUrl ? 'Replace' : 'Upload Art'}
                    </button>
                    {activeCoverUrl && (
                      <button
                        type="button"
                        onClick={removeSelectedCoverArt}
                        className="px-2.5 py-1.5 text-xs font-medium rounded-md text-red-600 hover:bg-red-50 dark:hover:bg-red-950/30 transition-colors"
                      >
                        Remove
                      </button>
                    )}
                  </div>
                  {selectedItem.encoding.format === 'wav' && (
                    <p className="text-[11px] text-amber-600 dark:text-amber-400">
                      WAV RIFF containers omit cover images; use MP3 or FLAC to embed artwork.
                    </p>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Track Title
                  </label>
                  <input
                    type="text"
                    value={selectedItem.metadata.title}
                    onChange={(e) => updateSelectedMetadata({ title: e.target.value })}
                    placeholder="Track title"
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs text-slate-900 dark:text-slate-100"
                  />
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                      Artist
                    </label>
                    <input
                      type="text"
                      value={selectedItem.metadata.artist}
                      onChange={(e) => updateSelectedMetadata({ artist: e.target.value })}
                      placeholder="Artist name"
                      className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs text-slate-900 dark:text-slate-100"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                      Album
                    </label>
                    <input
                      type="text"
                      value={selectedItem.metadata.album}
                      onChange={(e) => updateSelectedMetadata({ album: e.target.value })}
                      placeholder="Album title"
                      className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs text-slate-900 dark:text-slate-100"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-3 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                      Track #
                    </label>
                    <input
                      type="text"
                      value={selectedItem.metadata.track}
                      onChange={(e) => updateSelectedMetadata({ track: e.target.value })}
                      placeholder="01"
                      className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs font-mono text-slate-900 dark:text-slate-100"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                      Year
                    </label>
                    <input
                      type="text"
                      value={selectedItem.metadata.year}
                      onChange={(e) => updateSelectedMetadata({ year: e.target.value })}
                      placeholder="2026"
                      className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs font-mono text-slate-900 dark:text-slate-100"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                      Genre
                    </label>
                    <input
                      type="text"
                      value={selectedItem.metadata.genre}
                      onChange={(e) => updateSelectedMetadata({ genre: e.target.value })}
                      placeholder="Electronic"
                      className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs text-slate-900 dark:text-slate-100"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Comment
                  </label>
                  <input
                    type="text"
                    value={selectedItem.metadata.comment}
                    onChange={(e) => updateSelectedMetadata({ comment: e.target.value })}
                    placeholder="Mastering notes or liner comment"
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs text-slate-900 dark:text-slate-100"
                  />
                </div>
              </div>

              {items.length > 1 && (
                <button
                  type="button"
                  onClick={applySharedTagsToAll}
                  className="w-full py-2 px-3 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors flex items-center justify-center gap-2"
                >
                  <CopyCheck className="w-3.5 h-3.5" />
                  Apply Artist, Album, Year & Art to All
                </button>
              )}
            </div>
          )}
        </aside>
      </div>
    </div>
  );
};
