import { spawn } from 'node:child_process';
import { existsSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

export async function extractKeyFrame(
  videoPath: string,
  timestamp: number,
  outputPath: string
): Promise<string> {
  const dir = dirname(outputPath);
  if (!existsSync(dir)) {
    mkdirSync(dir, { recursive: true });
  }

  return new Promise<string>((resolve, reject) => {
    const args = [
      '-ss', timestamp.toFixed(3),
      '-i', videoPath,
      '-frames:v', '1',
      '-q:v', '2',
      '-y',
      outputPath,
    ];

    const proc = spawn('ffmpeg', args, { stdio: ['ignore', 'pipe', 'pipe'] });

    let stderr = '';
    proc.stderr.on('data', (data: Buffer) => {
      stderr += data.toString();
    });

    proc.on('close', (code) => {
      if (code === 0 && existsSync(outputPath)) {
        resolve(outputPath);
      } else {
        reject(new Error(`ffmpeg key frame extraction failed (code ${code}): ${stderr.slice(-500)}`));
      }
    });

    proc.on('error', (err) => {
      reject(new Error(`ffmpeg not found or failed to start: ${err.message}`));
    });
  });
}

export async function extractKeyFrames(
  videoPath: string,
  timestamps: number[],
  outputDir: string,
  assetId: number
): Promise<string[]> {
  if (!existsSync(outputDir)) {
    mkdirSync(outputDir, { recursive: true });
  }

  const paths: string[] = [];

  for (const ts of timestamps) {
    const filename = `${assetId}_${ts.toFixed(2).replace('.', 's')}.jpg`;
    const outputPath = `${outputDir}/${filename}`;

    try {
      await extractKeyFrame(videoPath, ts, outputPath);
      paths.push(outputPath);
    } catch {
      // Skip frames that fail to extract
      paths.push('');
    }
  }

  return paths;
}

export async function getVideoDuration(videoPath: string): Promise<number> {
  return new Promise<number>((resolve, reject) => {
    const args = [
      '-v', 'error',
      '-show_entries', 'format=duration',
      '-of', 'default=noprint_wrappers=1:nokey=1',
      videoPath,
    ];

    const proc = spawn('ffprobe', args, { stdio: ['ignore', 'pipe', 'pipe'] });

    let stdout = '';
    let stderr = '';
    proc.stdout.on('data', (data: Buffer) => { stdout += data.toString(); });
    proc.stderr.on('data', (data: Buffer) => { stderr += data.toString(); });

    proc.on('close', (code) => {
      if (code === 0) {
        const duration = parseFloat(stdout.trim());
        if (!isNaN(duration)) {
          resolve(duration);
        } else {
          reject(new Error(`Could not parse duration from ffprobe output: ${stdout}`));
        }
      } else {
        reject(new Error(`ffprobe failed (code ${code}): ${stderr.slice(-500)}`));
      }
    });

    proc.on('error', (err) => {
      reject(new Error(`ffprobe not found: ${err.message}`));
    });
  });
}
