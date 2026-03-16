import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { existsSync, readFileSync } from 'node:fs';
import type { FaceDetectionResult } from '../types.js';

// face-api.js uses CJS; import the node build
let faceapi: typeof import('@vladmandic/face-api');
let tf: unknown;

let modelsLoaded = false;

function getModelPath(): string {
  // Models ship with the @vladmandic/face-api package
  const modDir = resolve(
    dirname(fileURLToPath(import.meta.url)),
    '../../node_modules/@vladmandic/face-api/model'
  );
  if (existsSync(modDir)) return modDir;
  // Fallback for installed package
  throw new Error(`Face-api models not found at ${modDir}. Ensure @vladmandic/face-api is installed.`);
}

export async function initFaceApi(): Promise<void> {
  if (modelsLoaded) return;

  // Dynamic import to avoid top-level TF init issues
  tf = await import('@tensorflow/tfjs-node');
  faceapi = await import('@vladmandic/face-api');

  const modelPath = getModelPath();

  await faceapi.nets.ssdMobilenetv1.loadFromDisk(modelPath);
  await faceapi.nets.faceLandmark68Net.loadFromDisk(modelPath);
  await faceapi.nets.faceRecognitionNet.loadFromDisk(modelPath);

  modelsLoaded = true;
}

/**
 * Load an image from disk into a tensor that face-api can process.
 * face-api.js node build expects a decoded image buffer.
 */
async function loadImage(imagePath: string): Promise<unknown> {
  const absPath = resolve(imagePath);
  if (!existsSync(absPath)) {
    throw new Error(`Image not found: ${absPath}`);
  }

  // Read image file and decode via tf-node
  const imgBuffer = readFileSync(absPath);
  const tfNode = tf as { node: { decodeImage: (buf: Buffer, channels?: number) => unknown } };
  const decoded = tfNode.node.decodeImage(imgBuffer, 3);
  return decoded;
}

/**
 * Detect all faces in an image and return their embeddings + bounding boxes.
 */
export async function detectFaces(imagePath: string): Promise<FaceDetectionResult[]> {
  await initFaceApi();

  const tensor = await loadImage(imagePath);

  try {
    const detections = await faceapi
      .detectAllFaces(tensor as never)
      .withFaceLandmarks()
      .withFaceDescriptors();

    return detections.map(d => ({
      embedding: new Float32Array(d.descriptor),
      box: {
        x: d.detection.box.x,
        y: d.detection.box.y,
        width: d.detection.box.width,
        height: d.detection.box.height,
      },
    }));
  } finally {
    // Dispose tensor to free memory
    const t = tensor as { dispose?: () => void };
    if (t.dispose) t.dispose();
  }
}

/**
 * Detect a single face (the most prominent one) and return its embedding.
 * Useful for bootstrap images where each photo should have one clear face.
 */
export async function detectSingleFace(imagePath: string): Promise<FaceDetectionResult | null> {
  await initFaceApi();

  const tensor = await loadImage(imagePath);

  try {
    const detection = await faceapi
      .detectSingleFace(tensor as never)
      .withFaceLandmarks()
      .withFaceDescriptor();

    if (!detection) return null;

    return {
      embedding: new Float32Array(detection.descriptor),
      box: {
        x: detection.detection.box.x,
        y: detection.detection.box.y,
        width: detection.detection.box.width,
        height: detection.detection.box.height,
      },
    };
  } finally {
    const t = tensor as { dispose?: () => void };
    if (t.dispose) t.dispose();
  }
}
