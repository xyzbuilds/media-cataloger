import { readdirSync, statSync } from 'node:fs';
import { resolve, basename, extname, join } from 'node:path';
import { Catalog } from '../db/catalog.js';
import { detectFaces, detectSingleFace, initFaceApi } from './detect.js';
import type { BootstrapResult, FaceEmbeddingInput, FaceMatch } from '../types.js';

const IMAGE_EXTENSIONS = new Set(['.jpg', '.jpeg', '.png', '.webp']);

/**
 * Euclidean distance between two embedding vectors.
 */
export function euclideanDistance(a: Float32Array, b: Float32Array): number {
  let sum = 0;
  for (let i = 0; i < a.length; i++) {
    const diff = a[i] - b[i];
    sum += diff * diff;
  }
  return Math.sqrt(sum);
}

/**
 * Bootstrap face recognition from a labeled folder structure.
 * Expected: folder/personName/*.jpg
 */
export async function bootstrapFaces(
  folder: string,
  catalog: Catalog,
  onProgress?: (current: number, total: number) => void,
): Promise<BootstrapResult> {
  const absFolder = resolve(folder);
  const result: BootstrapResult = {
    totalImages: 0,
    totalFaces: 0,
    people: [],
    errors: [],
  };

  // Discover person folders
  const entries = readdirSync(absFolder, { withFileTypes: true });
  const personDirs = entries.filter(e => e.isDirectory());

  if (personDirs.length === 0) {
    throw new Error(`No person folders found in ${absFolder}. Expected structure: folder/personName/*.jpg`);
  }

  // Collect all image paths grouped by person
  const tasks: Array<{ personName: string; imagePath: string }> = [];
  for (const dir of personDirs) {
    const personName = dir.name;
    const personPath = join(absFolder, personName);
    const files = readdirSync(personPath)
      .filter(f => IMAGE_EXTENSIONS.has(extname(f).toLowerCase()))
      .map(f => join(personPath, f));
    for (const imagePath of files) {
      tasks.push({ personName, imagePath });
    }
  }

  result.totalImages = tasks.length;

  await initFaceApi();

  const embeddings: FaceEmbeddingInput[] = [];
  const peopleCounts = new Map<string, number>();

  for (let i = 0; i < tasks.length; i++) {
    const { personName, imagePath } = tasks[i];
    onProgress?.(i + 1, tasks.length);

    try {
      const face = await detectSingleFace(imagePath);
      if (!face) {
        result.errors.push({ path: imagePath, error: 'No face detected' });
        continue;
      }

      embeddings.push({
        personName,
        embedding: face.embedding,
        sourcePath: imagePath,
      });

      peopleCounts.set(personName, (peopleCounts.get(personName) ?? 0) + 1);
      result.totalFaces++;
    } catch (error) {
      result.errors.push({
        path: imagePath,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  // Store embeddings in DB
  if (embeddings.length > 0) {
    catalog.insertFaceEmbeddingsBatch(embeddings);
  }

  result.people = Array.from(peopleCounts.entries()).map(([name, count]) => ({
    name,
    faceCount: count,
  }));

  return result;
}

/**
 * Match a face embedding against known faces in the catalog.
 * Returns the best match if within threshold, or null.
 */
export function matchFace(
  embedding: Float32Array,
  knownFaces: Array<{ personName: string; embedding: Float32Array }>,
  threshold: number = 0.6,
): FaceMatch | null {
  let bestMatch: FaceMatch | null = null;

  for (const known of knownFaces) {
    const distance = euclideanDistance(embedding, known.embedding);
    if (distance < threshold) {
      if (!bestMatch || distance < bestMatch.distance) {
        bestMatch = {
          personName: known.personName,
          distance,
          confidence: 1 - distance,
        };
      }
    }
  }

  return bestMatch;
}

/**
 * Auto-tag recognized people in all tagged assets.
 * Detects faces in each asset image and matches against known embeddings.
 */
export async function recognizeFacesInAssets(
  catalog: Catalog,
  threshold: number = 0.6,
  onProgress?: (current: number, total: number) => void,
): Promise<{ tagged: number; totalFaces: number; errors: number }> {
  const knownFaces = catalog.getAllFaceEmbeddings();
  if (knownFaces.length === 0) {
    throw new Error('No known faces in catalog. Run "faces bootstrap" first.');
  }

  // Aggregate embeddings per person (average for better matching)
  const personEmbeddings = aggregateEmbeddingsByPerson(knownFaces);

  const assets = catalog.getAssetsWithFaces();
  let tagged = 0;
  let totalFaces = 0;
  let errors = 0;

  for (let i = 0; i < assets.length; i++) {
    const asset = assets[i];
    onProgress?.(i + 1, assets.length);

    try {
      const detections = await detectFaces(asset.path);
      const people = new Set<string>();

      for (const detection of detections) {
        totalFaces++;
        const match = matchFace(detection.embedding, personEmbeddings, threshold);
        if (match) {
          people.add(match.personName);
        }
      }

      if (people.size > 0) {
        catalog.updateAssetPeople(asset.id, Array.from(people));
        tagged++;
      }
    } catch {
      errors++;
    }
  }

  return { tagged, totalFaces, errors };
}

/**
 * Aggregate multiple embeddings per person into a single representative embedding.
 * Uses the mean of all embeddings for each person.
 */
function aggregateEmbeddingsByPerson(
  faces: Array<{ personName: string; embedding: Float32Array }>,
): Array<{ personName: string; embedding: Float32Array }> {
  const groups = new Map<string, Float32Array[]>();

  for (const face of faces) {
    const group = groups.get(face.personName) ?? [];
    group.push(face.embedding);
    groups.set(face.personName, group);
  }

  const result: Array<{ personName: string; embedding: Float32Array }> = [];

  for (const [personName, embeddings] of groups) {
    if (embeddings.length === 1) {
      result.push({ personName, embedding: embeddings[0] });
      continue;
    }

    const dim = embeddings[0].length;
    const mean = new Float32Array(dim);
    for (const emb of embeddings) {
      for (let i = 0; i < dim; i++) {
        mean[i] += emb[i];
      }
    }
    for (let i = 0; i < dim; i++) {
      mean[i] /= embeddings.length;
    }
    result.push({ personName, embedding: mean });
  }

  return result;
}
