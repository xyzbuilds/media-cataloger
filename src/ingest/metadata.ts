import { ExifTool } from 'exiftool-vendored';
import { extname } from 'node:path';

let exiftoolInstance: ExifTool | null = null;

function getExifTool(): ExifTool {
  if (!exiftoolInstance) {
    exiftoolInstance = new ExifTool({ maxProcs: 4 });
  }
  return exiftoolInstance;
}

export async function shutdownExifTool(): Promise<void> {
  if (exiftoolInstance) {
    await exiftoolInstance.end();
    exiftoolInstance = null;
  }
}

export interface AssetMetadata {
  width?: number;
  height?: number;
  durationSeconds?: number;
  createdAt?: string;
  latitude?: number;
  longitude?: number;
  cameraMake?: string;
  cameraModel?: string;
  mimeType?: string;
  exifJson?: string;
}

const MIME_MAP: Record<string, string> = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.heic': 'image/heic',
  '.webp': 'image/webp',
  '.mp4': 'video/mp4',
  '.mov': 'video/quicktime',
  '.mkv': 'video/x-matroska',
};

export async function extractMetadata(filePath: string): Promise<AssetMetadata> {
  const ext = extname(filePath).toLowerCase();
  const exiftool = getExifTool();

  try {
    const tags = await exiftool.read(filePath);

    // Parse creation date
    let createdAt: string | undefined;
    const dateTag = tags.DateTimeOriginal ?? tags.CreateDate ?? tags.MediaCreateDate;
    if (dateTag) {
      try {
        if (typeof dateTag === 'object' && dateTag !== null && 'toISOString' in dateTag) {
          createdAt = (dateTag as { toISOString(): string }).toISOString();
        } else {
          const raw = String(dateTag);
          const cleaned = raw.replace(/^(\d{4}):(\d{2}):(\d{2})/, '$1-$2-$3');
          const d = new Date(cleaned);
          if (!isNaN(d.getTime())) {
            createdAt = d.toISOString();
          }
        }
      } catch {
        // Skip unparseable dates
      }
    }

    // GPS coordinates
    const latitude = typeof tags.GPSLatitude === 'number' ? tags.GPSLatitude : undefined;
    const longitude = typeof tags.GPSLongitude === 'number' ? tags.GPSLongitude : undefined;

    // Dimensions
    const width = (tags.ImageWidth as number | undefined) ?? (tags.ExifImageWidth as number | undefined);
    const height = (tags.ImageHeight as number | undefined) ?? (tags.ExifImageHeight as number | undefined);

    // Duration for videos
    let durationSeconds: number | undefined;
    if (tags.Duration !== undefined && tags.Duration !== null) {
      const dur = tags.Duration;
      if (typeof dur === 'number') {
        durationSeconds = dur;
      } else {
        const durStr = String(dur);
        const parts = durStr.split(':');
        if (parts.length === 3) {
          durationSeconds = parseInt(parts[0]) * 3600 + parseInt(parts[1]) * 60 + parseFloat(parts[2]);
        } else {
          const parsed = parseFloat(durStr);
          if (!isNaN(parsed)) durationSeconds = parsed;
        }
      }
    }

    // Camera info
    const cameraMake = tags.Make as string | undefined;
    const cameraModel = tags.Model as string | undefined;

    // Build a filtered EXIF JSON (key tags only)
    const exifSubset: Record<string, unknown> = {};
    const keysToKeep = [
      'Make', 'Model', 'LensModel', 'FocalLength', 'FNumber', 'ExposureTime',
      'ISO', 'WhiteBalance', 'Flash', 'Orientation', 'Software',
    ];
    for (const key of keysToKeep) {
      if ((tags as Record<string, unknown>)[key] !== undefined) {
        exifSubset[key] = (tags as Record<string, unknown>)[key];
      }
    }

    return {
      width: width as number | undefined,
      height: height as number | undefined,
      durationSeconds,
      createdAt,
      latitude,
      longitude,
      cameraMake,
      cameraModel,
      mimeType: MIME_MAP[ext],
      exifJson: Object.keys(exifSubset).length > 0 ? JSON.stringify(exifSubset) : undefined,
    };
  } catch (error) {
    // Return minimal metadata on error
    return {
      mimeType: MIME_MAP[ext],
    };
  }
}
