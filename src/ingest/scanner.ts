import { readdir, stat, open } from 'node:fs/promises';
import { join, basename, extname, resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { Catalog } from '../db/catalog.js';
import { extractMetadata, shutdownExifTool } from './metadata.js';
import type { AssetInput, ScanOptions, ScanResult } from '../types.js';

const PHOTO_EXTS = new Set(['.jpg', '.jpeg', '.png', '.heic', '.webp']);
const VIDEO_EXTS = new Set(['.mp4', '.mov', '.mkv']);
const ALL_EXTS = new Set([...PHOTO_EXTS, ...VIDEO_EXTS]);

const HASH_CHUNK_SIZE = 64 * 1024; // 64KB

function getMediaType(ext: string): 'photo' | 'video' {
  return VIDEO_EXTS.has(ext) ? 'video' : 'photo';
}

async function computePartialHash(filePath: string, fileSize: number): Promise<string> {
  const hash = createHash('sha256');
  hash.update(`size:${fileSize}`);

  const fh = await open(filePath, 'r');
  try {
    // Read first chunk
    const headBuf = Buffer.alloc(Math.min(HASH_CHUNK_SIZE, fileSize));
    await fh.read(headBuf, 0, headBuf.length, 0);
    hash.update(headBuf);

    // Read last chunk if file is large enough
    if (fileSize > HASH_CHUNK_SIZE * 2) {
      const tailBuf = Buffer.alloc(HASH_CHUNK_SIZE);
      await fh.read(tailBuf, 0, tailBuf.length, fileSize - HASH_CHUNK_SIZE);
      hash.update(tailBuf);
    }
  } finally {
    await fh.close();
  }

  return hash.digest('hex');
}

async function discoverFiles(folderPath: string): Promise<string[]> {
  const files: string[] = [];

  async function walk(dir: string): Promise<void> {
    const entries = await readdir(dir, { withFileTypes: true });
    for (const entry of entries) {
      const fullPath = join(dir, entry.name);
      if (entry.isDirectory()) {
        // Skip hidden directories
        if (!entry.name.startsWith('.')) {
          await walk(fullPath);
        }
      } else if (entry.isFile()) {
        const ext = extname(entry.name).toLowerCase();
        if (ALL_EXTS.has(ext)) {
          files.push(fullPath);
        }
      }
    }
  }

  await walk(folderPath);
  return files.sort();
}

export async function scanFolder(
  folderPath: string,
  catalog: Catalog,
  options: ScanOptions
): Promise<ScanResult> {
  const absPath = resolve(folderPath);
  const result: ScanResult = { total: 0, added: 0, skipped: 0, errors: [] };

  // Discover all media files
  const files = await discoverFiles(absPath);
  result.total = files.length;

  if (files.length === 0) {
    return result;
  }

  // Process files with concurrency limit
  let processed = 0;
  const concurrency = options.concurrency || 4;

  async function processFile(filePath: string): Promise<void> {
    try {
      const fileStat = await stat(filePath);
      const fileSize = fileStat.size;
      const ext = extname(filePath).toLowerCase();
      const partialHash = await computePartialHash(filePath, fileSize);

      // Check if already ingested with same hash
      const existing = catalog.getAssetByPath(filePath);
      if (existing && existing.partialHash === partialHash) {
        result.skipped++;
        processed++;
        options.onProgress?.(processed, result.total);
        return;
      }

      // Extract metadata
      const metadata = await extractMetadata(filePath);

      const input: AssetInput = {
        path: filePath,
        filename: basename(filePath),
        mediaType: getMediaType(ext),
        fileSize,
        partialHash,
        mimeType: metadata.mimeType,
        width: metadata.width,
        height: metadata.height,
        durationSeconds: metadata.durationSeconds,
        createdAt: metadata.createdAt,
        latitude: metadata.latitude,
        longitude: metadata.longitude,
        cameraMake: metadata.cameraMake,
        cameraModel: metadata.cameraModel,
        exifJson: metadata.exifJson,
      };

      catalog.upsertAsset(input);
      result.added++;
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      result.errors.push({ path: filePath, error: msg });
    }

    processed++;
    options.onProgress?.(processed, result.total);
  }

  // Simple concurrency limiter
  const queue = [...files];
  const workers: Promise<void>[] = [];

  for (let i = 0; i < Math.min(concurrency, queue.length); i++) {
    workers.push(
      (async () => {
        while (queue.length > 0) {
          const file = queue.shift()!;
          await processFile(file);
        }
      })()
    );
  }

  await Promise.all(workers);

  // Shutdown exiftool
  await shutdownExifTool();

  return result;
}
