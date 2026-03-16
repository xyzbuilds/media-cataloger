import { spawn } from 'node:child_process';
import { existsSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { Catalog } from '../db/catalog.js';
import { extractKeyFrame, getVideoDuration } from './frames.js';
import type { Asset, SegmentInput, SegmentOptions } from '../types.js';

interface SceneTimestamp {
  time: number;
}

async function detectSceneChanges(videoPath: string, threshold: number): Promise<SceneTimestamp[]> {
  return new Promise<SceneTimestamp[]>((resolve, reject) => {
    const args = [
      '-i', videoPath,
      '-vf', `select='gt(scene,${threshold})',showinfo`,
      '-vsync', 'vfr',
      '-f', 'null',
      '-',
    ];

    const proc = spawn('ffmpeg', args, { stdio: ['ignore', 'pipe', 'pipe'] });

    let stderr = '';
    proc.stderr.on('data', (data: Buffer) => {
      stderr += data.toString();
    });

    proc.on('close', (code) => {
      // ffmpeg returns 0 even for "null" output
      const timestamps: SceneTimestamp[] = [];

      // Parse showinfo lines for pts_time
      const lines = stderr.split('\n');
      for (const line of lines) {
        const match = line.match(/pts_time:\s*([\d.]+)/);
        if (match) {
          const time = parseFloat(match[1]);
          if (!isNaN(time)) {
            timestamps.push({ time });
          }
        }
      }

      // Sort by time
      timestamps.sort((a, b) => a.time - b.time);
      resolve(timestamps);
    });

    proc.on('error', (err) => {
      reject(new Error(`ffmpeg not found or failed: ${err.message}`));
    });
  });
}

function buildSegments(
  sceneChanges: SceneTimestamp[],
  totalDuration: number,
  minDuration: number,
  maxDuration: number
): Array<{ startTime: number; endTime: number }> {
  // Build initial cut points: 0 + scene changes + end
  const cutPoints = [0];
  for (const sc of sceneChanges) {
    if (sc.time > 0 && sc.time < totalDuration) {
      cutPoints.push(sc.time);
    }
  }
  cutPoints.push(totalDuration);

  // Build raw segments
  const rawSegments: Array<{ startTime: number; endTime: number }> = [];
  for (let i = 0; i < cutPoints.length - 1; i++) {
    rawSegments.push({
      startTime: cutPoints[i],
      endTime: cutPoints[i + 1],
    });
  }

  // Merge short segments
  const merged: Array<{ startTime: number; endTime: number }> = [];
  let current: { startTime: number; endTime: number } | null = null;

  for (const seg of rawSegments) {
    if (!current) {
      current = { ...seg };
      continue;
    }

    const currentDuration = current.endTime - current.startTime;
    const segDuration = seg.endTime - seg.startTime;

    if (currentDuration < minDuration || segDuration < minDuration) {
      // Merge with current
      current.endTime = seg.endTime;
    } else {
      merged.push(current);
      current = { ...seg };
    }
  }
  if (current) merged.push(current);

  // Split segments that exceed maxDuration
  const final: Array<{ startTime: number; endTime: number }> = [];
  for (const seg of merged) {
    const duration = seg.endTime - seg.startTime;
    if (duration > maxDuration) {
      const numParts = Math.ceil(duration / maxDuration);
      const partDuration = duration / numParts;
      for (let i = 0; i < numParts; i++) {
        final.push({
          startTime: seg.startTime + i * partDuration,
          endTime: seg.startTime + (i + 1) * partDuration,
        });
      }
    } else {
      final.push(seg);
    }
  }

  // Filter out tiny segments
  return final.filter(s => (s.endTime - s.startTime) >= Math.min(minDuration, 1));
}

async function extractSegmentFile(
  videoPath: string,
  startTime: number,
  endTime: number,
  outputPath: string
): Promise<void> {
  const dir = dirname(outputPath);
  if (!existsSync(dir)) {
    mkdirSync(dir, { recursive: true });
  }

  return new Promise<void>((resolve, reject) => {
    const args = [
      '-ss', startTime.toFixed(3),
      '-i', videoPath,
      '-t', (endTime - startTime).toFixed(3),
      '-c', 'copy',
      '-y',
      outputPath,
    ];

    const proc = spawn('ffmpeg', args, { stdio: ['ignore', 'pipe', 'pipe'] });

    let stderr = '';
    proc.stderr.on('data', (data: Buffer) => { stderr += data.toString(); });

    proc.on('close', (code) => {
      if (code === 0) resolve();
      else reject(new Error(`ffmpeg segment extraction failed (code ${code}): ${stderr.slice(-500)}`));
    });

    proc.on('error', (err) => {
      reject(new Error(`ffmpeg not found: ${err.message}`));
    });
  });
}

export interface SegmentSummary {
  totalVideos: number;
  totalSegments: number;
  errors: Array<{ path: string; error: string }>;
}

export async function segmentVideos(
  catalog: Catalog,
  options: SegmentOptions
): Promise<SegmentSummary> {
  const summary: SegmentSummary = { totalVideos: 0, totalSegments: 0, errors: [] };

  const videos = catalog.getUnsegmentedVideos();
  summary.totalVideos = videos.length;

  if (videos.length === 0) return summary;

  // Determine frames directory
  const framesDir = options.outputDir
    ? join(options.outputDir, '.media-cataloger', 'frames')
    : join(dirname(catalog['db'].name), '.media-cataloger', 'frames');

  let processed = 0;

  for (const video of videos) {
    try {
      await segmentSingleVideo(video, catalog, options, framesDir, summary);
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      summary.errors.push({ path: video.path, error: msg });
    }

    processed++;
    options.onProgress?.(processed, videos.length);
  }

  return summary;
}

async function segmentSingleVideo(
  video: Asset,
  catalog: Catalog,
  options: SegmentOptions,
  framesDir: string,
  summary: SegmentSummary
): Promise<void> {
  // Get video duration
  let duration = video.durationSeconds;
  if (!duration) {
    duration = await getVideoDuration(video.path);
  }

  if (!duration || duration <= 0) {
    throw new Error('Could not determine video duration');
  }

  // Detect scene changes
  const sceneChanges = await detectSceneChanges(video.path, options.threshold);

  // Build segments with min/max duration constraints
  const segments = buildSegments(sceneChanges, duration, options.minDuration, options.maxDuration);

  if (segments.length === 0) {
    // No segments found - treat entire video as one segment
    segments.push({ startTime: 0, endTime: duration });
  }

  // Remove existing segments for this video (in case of re-run)
  catalog.deleteSegmentsForAsset(video.id);

  // Insert segments and extract key frames
  const segmentInputs: SegmentInput[] = [];

  for (const seg of segments) {
    const segDuration = seg.endTime - seg.startTime;

    // Extract a key frame at 30% of the segment
    const keyframeTime = seg.startTime + segDuration * 0.3;
    const keyframePath = join(
      framesDir,
      `${video.id}_${seg.startTime.toFixed(2).replace('.', 's')}.jpg`
    );

    let actualKeyframePath: string | undefined;
    try {
      await extractKeyFrame(video.path, keyframeTime, keyframePath);
      actualKeyframePath = keyframePath;
    } catch {
      // Key frame extraction failed; continue without it
    }

    segmentInputs.push({
      assetId: video.id,
      startTime: seg.startTime,
      endTime: seg.endTime,
      duration: segDuration,
      keyframePath: actualKeyframePath,
    });

    // Optionally extract segment files
    if (options.extract) {
      const outputDir = options.outputDir || dirname(video.path);
      const segFile = join(
        outputDir,
        'segments',
        `${video.filename}_seg${segmentInputs.length.toString().padStart(3, '0')}.mp4`
      );
      try {
        await extractSegmentFile(video.path, seg.startTime, seg.endTime, segFile);
      } catch {
        // Non-fatal: segment file extraction failed
      }
    }
  }

  const ids = catalog.insertSegmentsBatch(segmentInputs);
  summary.totalSegments += ids.length;
}
