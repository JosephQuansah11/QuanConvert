import express from 'express';
import type { Request, Response } from 'express';
import { createServer as createViteServer } from 'vite';
import multer from 'multer';
import sharp from 'sharp';
import * as archiverModule from 'archiver';
import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';

const PORT = Number(process.env.PORT) || 3000;
const TEMP_ROOT = path.join(os.tmpdir(), 'sonikframe-studio');
const UPLOAD_DIR = path.join(TEMP_ROOT, 'uploads');
const OUTPUT_DIR = path.join(TEMP_ROOT, 'outputs');

await fs.mkdir(UPLOAD_DIR, { recursive: true });
await fs.mkdir(OUTPUT_DIR, { recursive: true });

interface StoredOutput {
  id: string;
  fileName: string;
  filePath: string;
  mimeType: string;
  size: number;
  createdAt: number;
}

const outputRegistry = new Map<string, StoredOutput>();

// Periodically clean up old temporary outputs (older than 45 minutes)
setInterval(async () => {
  const cutoff = Date.now() - 45 * 60 * 1000;
  for (const [id, entry] of outputRegistry.entries()) {
    if (entry.createdAt < cutoff) {
      outputRegistry.delete(id);
      await fs.unlink(entry.filePath).catch(() => {});
    }
  }
}, 10 * 60 * 1000).unref();

const upload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => cb(null, UPLOAD_DIR),
    filename: (_req, file, cb) => {
      const ext = path.extname(file.originalname).replace(/[^a-zA-Z0-9.]/g, '');
      cb(null, `${crypto.randomUUID()}${ext}`);
    },
  }),
  limits: {
    fileSize: 200 * 1024 * 1024, // 200 MB max per uploaded media file
  },
});

function sanitizeBaseName(originalName: string): string {
  const base = path.basename(originalName, path.extname(originalName));
  const clean = base.replace(/[^a-zA-Z0-9._ -]/g, '_').trim();
  return clean || 'converted';
}

function buildContentDisposition(fileName: string): string {
  const asciiFallback = fileName.replace(/[^\x20-\x7E]|["\\]/g, '_');
  const encoded = encodeURIComponent(fileName);
  return `attachment; filename="${asciiFallback}"; filename*=UTF-8''${encoded}`;
}

function runCommand(cmd: string, args: string[]): Promise<{ stdout: Buffer; stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    const stdoutChunks: Buffer[] = [];
    const stderrChunks: Buffer[] = [];

    child.stdout.on('data', (chunk: Buffer) => stdoutChunks.push(chunk));
    child.stderr.on('data', (chunk: Buffer) => stderrChunks.push(chunk));

    child.on('error', (err) => reject(err));
    child.on('close', (code) => {
      const stderr = Buffer.concat(stderrChunks).toString('utf8');
      if (code !== 0) {
        reject(new Error(`${cmd} exited with code ${code}: ${stderr.slice(-500)}`));
        return;
      }
      resolve({ stdout: Buffer.concat(stdoutChunks), stderr });
    });
  });
}

function safeUnlink(filePath?: string) {
  if (!filePath) return;
  fs.unlink(filePath).catch(() => {});
}

// Synthesize a clean 4-second stereo 44.1kHz warm electric piano / ambient chord WAV
function createSampleWavBuffer(): Buffer {
  const sampleRate = 44100;
  const durationSec = 4;
  const numChannels = 2;
  const bitsPerSample = 16;
  const numSamples = sampleRate * durationSec;
  const dataSize = numSamples * numChannels * (bitsPerSample / 8);
  const buffer = Buffer.alloc(44 + dataSize);

  // RIFF header
  buffer.write('RIFF', 0);
  buffer.writeUInt32LE(36 + dataSize, 4);
  buffer.write('WAVE', 8);
  buffer.write('fmt ', 12);
  buffer.writeUInt32LE(16, 16); // PCM chunk size
  buffer.writeUInt16LE(1, 20); // PCM format
  buffer.writeUInt16LE(numChannels, 22);
  buffer.writeUInt32LE(sampleRate, 24);
  buffer.writeUInt32LE(sampleRate * numChannels * (bitsPerSample / 8), 28);
  buffer.writeUInt16LE(numChannels * (bitsPerSample / 8), 32);
  buffer.writeUInt16LE(bitsPerSample, 34);
  buffer.write('data', 36);
  buffer.writeUInt32LE(dataSize, 40);

  // Cmaj9 harmonic chord frequencies
  const freqs = [261.63, 329.63, 392.0, 493.88, 587.33];
  for (let i = 0; i < numSamples; i++) {
    const t = i / sampleRate;
    const attack = Math.min(1, t / 0.08);
    const release = Math.min(1, (durationSec - t) / 0.6);
    const env = attack * release * 0.25;

    let left = 0;
    let right = 0;
    for (let f = 0; f < freqs.length; f++) {
      const freq = freqs[f];
      const pan = f / (freqs.length - 1); // 0 to 1 stereo spread
      const val =
        Math.sin(2 * Math.PI * freq * t) * 0.7 +
        Math.sin(2 * Math.PI * freq * 2 * t) * 0.2 * Math.exp(-t * 1.2);
      left += val * (1 - pan * 0.45);
      right += val * (0.55 + pan * 0.45);
    }

    const sL = Math.max(-1, Math.min(1, left * env));
    const sR = Math.max(-1, Math.min(1, right * env));
    const offset = 44 + i * 4;
    buffer.writeInt16LE(Math.round(sL * 32767), offset);
    buffer.writeInt16LE(Math.round(sR * 32767), offset + 2);
  }

  return buffer;
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '10mb' }));

  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({ ok: true });
  });

  // Sample WAV endpoint for instant audio workflow testing
  app.get('/api/samples/audio', (_req: Request, res: Response) => {
    const wav = createSampleWavBuffer();
    res.setHeader('Content-Type', 'audio/wav');
    res.setHeader('Content-Disposition', 'inline; filename="warm_chord_demo.wav"');
    res.send(wav);
  });

  // Probe audio metadata and embedded cover art
  app.post('/api/audio/probe', upload.single('file'), async (req: Request, res: Response) => {
    const file = req.file;
    if (!file) {
      res.status(400).json({ error: 'No audio file uploaded.' });
      return;
    }

    try {
      const { stdout } = await runCommand('ffprobe', [
        '-v',
        'quiet',
        '-print_format',
        'json',
        '-show_format',
        '-show_streams',
        file.path,
      ]);

      const info = JSON.parse(stdout.toString('utf8'));
      const streams = Array.isArray(info.streams) ? info.streams : [];
      const audioStream = streams.find((s: { codec_type?: string }) => s.codec_type === 'audio');
      const videoStream = streams.find(
        (s: { codec_type?: string; codec_name?: string; disposition?: { attached_pic?: number } }) =>
          s.codec_type === 'video' &&
          (s.disposition?.attached_pic === 1 ||
            ['mjpeg', 'png', 'bmp', 'webp'].includes(String(s.codec_name || '').toLowerCase()))
      );
      const format = info.format || {};
      const rawTags = format.tags || audioStream?.tags || {};

      // Normalize tag keys case-insensitively
      const tagsMap: Record<string, string> = {};
      for (const [k, v] of Object.entries(rawTags)) {
        if (typeof v === 'string') {
          tagsMap[k.toLowerCase()] = v;
        }
      }

      let coverDataUrl: string | null = null;
      if (videoStream) {
        try {
          const { stdout: artBuf } = await runCommand('ffmpeg', [
            '-y',
            '-i',
            file.path,
            '-an',
            '-vcodec',
            'mjpeg',
            '-f',
            'image2pipe',
            '-',
          ]);
          if (artBuf.length > 0) {
            coverDataUrl = `data:image/jpeg;base64,${artBuf.toString('base64')}`;
          }
        } catch {
          // Ignore if cover art extraction isn't supported for this stream
        }
      }

      res.json({
        duration: Number(format.duration) || Number(audioStream?.duration) || 0,
        codec: audioStream?.codec_name || format.format_name || 'unknown',
        bitrate: Number(format.bit_rate) || Number(audioStream?.bit_rate) || 0,
        sampleRate: Number(audioStream?.sample_rate) || 44100,
        channels: Number(audioStream?.channels) || 2,
        hasOriginalArt: Boolean(coverDataUrl),
        coverDataUrl,
        tags: {
          title: tagsMap.title || sanitizeBaseName(file.originalname),
          artist: tagsMap.artist || '',
          album: tagsMap.album || '',
          track: tagsMap.track || '',
          year: tagsMap.date || tagsMap.year || '',
          genre: tagsMap.genre || '',
          comment: tagsMap.comment || '',
        },
      });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to inspect audio file.',
      });
    } finally {
      safeUnlink(file.path);
    }
  });

  // Convert audio file (MP3, WAV, FLAC) with custom bitrate & ID3/Vorbis metadata
  app.post(
    '/api/audio/convert',
    upload.fields([
      { name: 'file', maxCount: 1 },
      { name: 'coverArt', maxCount: 1 },
    ]),
    async (req: Request, res: Response) => {
      const files = req.files as Record<string, Express.Multer.File[]> | undefined;
      const audioFile = files?.file?.[0];
      const coverFile = files?.coverArt?.[0];

      if (!audioFile) {
        res.status(400).json({ error: 'No audio file uploaded.' });
        return;
      }

      let normalizedCoverPath: string | undefined;

      try {
        const format = String(req.body.format || 'mp3').toLowerCase();
        if (!['mp3', 'wav', 'flac'].includes(format)) {
          res.status(400).json({ error: 'Unsupported audio target format.' });
          return;
        }

        const bitrate = Math.min(320, Math.max(64, Number(req.body.bitrate) || 320));
        const sampleRate = String(req.body.sampleRate || 'original');
        const channels = String(req.body.channels || 'original');
        const wavBitDepth = String(req.body.wavBitDepth || '16');
        const rawFlac = Number(req.body.flacLevel);
        const flacLevel = Math.min(8, Math.max(0, Number.isFinite(rawFlac) ? rawFlac : 5));

        let metadata: {
          title?: string;
          artist?: string;
          album?: string;
          track?: string;
          year?: string;
          genre?: string;
          comment?: string;
          preserveOriginalArt?: boolean;
        } = {};
        try {
          if (req.body.metadata) {
            metadata = JSON.parse(String(req.body.metadata));
          }
        } catch {
          metadata = {};
        }

        const outId = crypto.randomUUID();
        const baseName = sanitizeBaseName(metadata.title?.trim() || audioFile.originalname);
        const outFileName = `${baseName}.${format}`;
        const outPath = path.join(OUTPUT_DIR, `${outId}.${format}`);

        const args: string[] = ['-y', '-i', audioFile.path];

        if (coverFile && format !== 'wav') {
          normalizedCoverPath = path.join(UPLOAD_DIR, `${crypto.randomUUID()}-cover.jpg`);
          await sharp(coverFile.path)
            .resize(1000, 1000, { fit: 'inside', withoutEnlargement: true })
            .jpeg({ quality: 90 })
            .toFile(normalizedCoverPath);

          args.push('-i', normalizedCoverPath);
          args.push('-map', '0:a:0', '-map', '1:v:0');
          args.push('-c:v', 'mjpeg', '-disposition:v:0', 'attached_pic');
        } else if (metadata.preserveOriginalArt === true && format !== 'wav') {
          args.push('-map', '0:a:0', '-map', '0:v?', '-c:v', 'copy');
        } else {
          args.push('-map', '0:a:0', '-vn');
        }

        if (format === 'mp3') {
          args.push('-c:a', 'libmp3lame', '-b:a', `${bitrate}k`, '-id3v2_version', '3');
        } else if (format === 'wav') {
          args.push('-c:a', wavBitDepth === '24' ? 'pcm_s24le' : 'pcm_s16le');
        } else if (format === 'flac') {
          args.push('-c:a', 'flac', '-compression_level', String(flacLevel));
          if (wavBitDepth === '24') {
            args.push('-sample_fmt', 's32', '-bits_per_raw_sample', '24');
          } else {
            args.push('-sample_fmt', 's16');
          }
        }

        if (['44100', '48000', '96000'].includes(sampleRate)) {
          args.push('-ar', sampleRate);
        }
        if (['1', '2'].includes(channels)) {
          args.push('-ac', channels);
        }

        args.push('-map_metadata', '-1');
        const tagPairs: Array<[string, string | undefined]> = [
          ['title', metadata.title],
          ['artist', metadata.artist],
          ['album', metadata.album],
          ['track', metadata.track],
          ['date', metadata.year],
          ['genre', metadata.genre],
          ['comment', metadata.comment],
        ];
        for (const [key, val] of tagPairs) {
          if (val !== undefined && val.trim() !== '') {
            args.push('-metadata', `${key}=${val.trim()}`);
          }
        }

        args.push(outPath);

        await runCommand('ffmpeg', args);

        const stats = await fs.stat(outPath);
        const mimeMap: Record<string, string> = {
          mp3: 'audio/mpeg',
          wav: 'audio/wav',
          flac: 'audio/flac',
        };

        outputRegistry.set(outId, {
          id: outId,
          fileName: outFileName,
          filePath: outPath,
          mimeType: mimeMap[format] || 'application/octet-stream',
          size: stats.size,
          createdAt: Date.now(),
        });

        res.json({
          id: outId,
          fileName: outFileName,
          format,
          size: stats.size,
          originalSize: audioFile.size,
          downloadUrl: `/api/download/${outId}`,
        });
      } catch (err) {
        res.status(500).json({
          error: err instanceof Error ? err.message : 'Audio conversion failed.',
        });
      } finally {
        safeUnlink(audioFile.path);
        safeUnlink(coverFile?.path);
        safeUnlink(normalizedCoverPath);
      }
    }
  );

  // Convert image (JPEG, PNG, JPG, etc. -> WebP or AVIF) with crop, resize, metadata strip, and size targeting
  app.post('/api/image/convert', upload.single('file'), async (req: Request, res: Response) => {
    const file = req.file;
    if (!file) {
      res.status(400).json({ error: 'No image file uploaded.' });
      return;
    }

    try {
      const format = String(req.body.format || 'webp').toLowerCase();
      if (!['webp', 'avif', 'png', 'jpeg', 'jpg'].includes(format)) {
        res.status(400).json({ error: 'Target format must be WebP, AVIF, PNG, or JPEG.' });
        return;
      }
      const normalizedFormat = format === 'jpg' ? 'jpeg' : format;

      const quality = Math.min(100, Math.max(1, Number(req.body.quality) || 82));
      const rawEffort = Number(req.body.effort);
      const effort = Math.min(6, Math.max(0, Number.isFinite(rawEffort) ? rawEffort : 4));
      const lossless = String(req.body.lossless) === 'true';
      const stripMetadata = String(req.body.stripMetadata) !== 'false';
      const targetSizeKb = Math.max(0, Number(req.body.targetSizeKb) || 0);
      const originalSize = Number(req.body.originalSize) || file.size;

      let crop: {
        x: number;
        y: number;
        width: number;
        height: number;
        rotate?: number;
        flipH?: boolean;
        flipV?: boolean;
      } | null = null;
      if (req.body.crop) {
        try {
          crop = JSON.parse(String(req.body.crop));
        } catch {
          crop = null;
        }
      }

      let resize: {
        mode?: string;
        maxDimension?: number;
        width?: number;
        height?: number;
      } | null = null;
      if (req.body.resize) {
        try {
          resize = JSON.parse(String(req.body.resize));
        } catch {
          resize = null;
        }
      }

      // Build sharp pipeline
      let basePipeline = sharp(file.path, { failOn: 'none' }).rotate();

      if (crop) {
        if (crop.rotate && crop.rotate % 360 !== 0) {
          basePipeline = basePipeline.rotate(crop.rotate);
        }
        if (crop.flipV) {
          basePipeline = basePipeline.flip();
        }
        if (crop.flipH) {
          basePipeline = basePipeline.flop();
        }
        // Materialize transform before extracting exact crop coordinates
        const transformedBuf = await basePipeline.toBuffer();
        const meta = await sharp(transformedBuf).metadata();
        const imgW = meta.width || 1;
        const imgH = meta.height || 1;

        const left = Math.max(0, Math.min(imgW - 1, Math.round(crop.x)));
        const top = Math.max(0, Math.min(imgH - 1, Math.round(crop.y)));
        const width = Math.max(1, Math.min(imgW - left, Math.round(crop.width)));
        const height = Math.max(1, Math.min(imgH - top, Math.round(crop.height)));

        basePipeline = sharp(transformedBuf).extract({ left, top, width, height });
      }

      if (resize) {
        if (resize.mode === 'max' && resize.maxDimension && resize.maxDimension > 0) {
          basePipeline = basePipeline.resize({
            width: resize.maxDimension,
            height: resize.maxDimension,
            fit: 'inside',
            withoutEnlargement: true,
          });
        } else if (resize.mode === 'custom' && (resize.width || resize.height)) {
          basePipeline = basePipeline.resize({
            width: resize.width || undefined,
            height: resize.height || undefined,
            fit: 'inside',
            withoutEnlargement: true,
          });
        }
      }

      if (!stripMetadata) {
        basePipeline = basePipeline.keepMetadata();
      }

      const preEncodedBuffer = await basePipeline.toBuffer();

      const encodeAtQuality = async (q: number): Promise<Buffer> => {
        const pipe = sharp(preEncodedBuffer);
        if (!stripMetadata) {
          pipe.keepMetadata();
        }
        if (normalizedFormat === 'webp') {
          return pipe
            .webp({
              quality: q,
              effort,
              lossless,
              alphaQuality: 90,
            })
            .toBuffer();
        }
        if (normalizedFormat === 'avif') {
          return pipe
            .avif({
              quality: q,
              effort: Math.min(9, effort + 1),
              lossless,
            })
            .toBuffer();
        }
        if (normalizedFormat === 'png') {
          return pipe
            .png({
              compressionLevel: Math.min(9, Math.max(0, Math.round((effort / 6) * 9))),
              palette: !lossless && q < 95,
              quality: q,
            })
            .toBuffer();
        }
        // JPEG has no alpha channel: flatten transparency onto white cleanly
        return pipe
          .flatten({ background: { r: 255, g: 255, b: 255 } })
          .jpeg({
            quality: lossless ? 100 : q,
            mozjpeg: true,
          })
          .toBuffer();
      };

      let finalBuffer: Buffer;
      let achievedQuality = quality;

      if (targetSizeKb > 0 && !lossless && normalizedFormat !== 'png') {
        const targetBytes = targetSizeKb * 1024;
        let low = 12;
        let high = 95;
        let bestBuf = await encodeAtQuality(low);
        let bestQ = low;

        // If even quality 95 fits under target, use 95
        const maxBuf = await encodeAtQuality(high);
        if (maxBuf.byteLength <= targetBytes) {
          bestBuf = maxBuf;
          bestQ = high;
        } else if (bestBuf.byteLength <= targetBytes) {
          // Binary search for highest quality fitting under targetBytes
          for (let step = 0; step < 6; step++) {
            const mid = Math.round((low + high) / 2);
            const candidate = await encodeAtQuality(mid);
            if (candidate.byteLength <= targetBytes) {
              bestBuf = candidate;
              bestQ = mid;
              low = mid + 1;
            } else {
              high = mid - 1;
            }
          }
        }

        finalBuffer = bestBuf;
        achievedQuality = bestQ;
      } else {
        finalBuffer = await encodeAtQuality(quality);
      }

      const outMeta = await sharp(finalBuffer).metadata();
      const outId = crypto.randomUUID();
      const baseName = sanitizeBaseName(file.originalname);
      const outExt = normalizedFormat === 'jpeg' ? 'jpg' : normalizedFormat;
      const outFileName = `${baseName}.${outExt}`;
      const outPath = path.join(OUTPUT_DIR, `${outId}.${outExt}`);

      await fs.writeFile(outPath, finalBuffer);

      const mimeType =
        normalizedFormat === 'avif'
          ? 'image/avif'
          : normalizedFormat === 'webp'
            ? 'image/webp'
            : normalizedFormat === 'png'
              ? 'image/png'
              : 'image/jpeg';
      outputRegistry.set(outId, {
        id: outId,
        fileName: outFileName,
        filePath: outPath,
        mimeType,
        size: finalBuffer.byteLength,
        createdAt: Date.now(),
      });

      const savingsPercent =
        originalSize > 0
          ? Number((((originalSize - finalBuffer.byteLength) / originalSize) * 100).toFixed(1))
          : 0;

      res.json({
        id: outId,
        fileName: outFileName,
        format: normalizedFormat,
        originalSize,
        outputSize: finalBuffer.byteLength,
        savingsPercent,
        achievedQuality,
        width: outMeta.width || 0,
        height: outMeta.height || 0,
        downloadUrl: `/api/download/${outId}`,
        previewDataUrl: `data:${mimeType};base64,${finalBuffer.toString('base64')}`,
      });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Image conversion failed.',
      });
    } finally {
      safeUnlink(file.path);
    }
  });

  // Download single converted file
  app.get('/api/download/:id', (req: Request, res: Response) => {
    const entry = outputRegistry.get(String(req.params.id));
    if (!entry || !fsSync.existsSync(entry.filePath)) {
      res.status(404).json({ error: 'Converted file expired or not found.' });
      return;
    }

    res.setHeader('Content-Type', entry.mimeType);
    res.setHeader('Content-Disposition', buildContentDisposition(entry.fileName));
    fsSync.createReadStream(entry.filePath).pipe(res);
  });

  // Stream ZIP archive of multiple converted files
  app.post('/api/batch-zip', (req: Request, res: Response) => {
    const ids: string[] = Array.isArray(req.body?.ids) ? req.body.ids : [];
    const archiveName = sanitizeBaseName(String(req.body?.archiveName || 'sonikframe-batch'));

    const validEntries: StoredOutput[] = [];
    for (const id of ids) {
      const entry = outputRegistry.get(String(id));
      if (entry && fsSync.existsSync(entry.filePath)) {
        validEntries.push(entry);
      }
    }

    if (validEntries.length === 0) {
      res.status(404).json({ error: 'No converted files available to zip.' });
      return;
    }

    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', buildContentDisposition(`${archiveName}.zip`));

    const ZipArchiveCtor = (
      archiverModule as unknown as {
        ZipArchive: new (opts: { zlib?: { level: number } }) => {
          on(event: 'error', listener: (err: Error) => void): void;
          pipe(dest: NodeJS.WritableStream): void;
          file(filePath: string, data: { name: string }): void;
          finalize(): Promise<void>;
        };
      }
    ).ZipArchive;

    const archive = new ZipArchiveCtor({ zlib: { level: 6 } });
    archive.on('error', (err: Error) => {
      if (!res.headersSent) {
        res.status(500).json({ error: err.message });
      }
    });

    archive.pipe(res);

    const usedNames = new Map<string, number>();
    for (const entry of validEntries) {
      let name = entry.fileName;
      const count = usedNames.get(name) || 0;
      if (count > 0) {
        const ext = path.extname(name);
        const stem = path.basename(name, ext);
        name = `${stem}-${count + 1}${ext}`;
      }
      usedNames.set(entry.fileName, count + 1);
      archive.file(entry.filePath, { name });
    }

    archive.finalize();
  });

  app.use((err: unknown, req: Request, res: Response, next: express.NextFunction) => {
    if (req.path.startsWith('/api/')) {
      const message = err instanceof Error ? err.message : 'Unexpected server error.';
      if (!res.headersSent) {
        res.status(400).json({ error: message });
      }
      return;
    }
    next(err);
  });

  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('/{*splat}', (_req: Request, res: Response) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`SonikFrame Studio server listening on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
