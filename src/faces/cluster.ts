import { Catalog } from '../db/catalog.js';
import { detectFaces, initFaceApi } from './detect.js';
import { euclideanDistance } from './recognize.js';
import type { ClusterResult } from '../types.js';

interface UnknownFace {
  assetId: number;
  assetPath: string;
  embedding: Float32Array;
}

/**
 * DBSCAN clustering for grouping unknown faces.
 *
 * @param points - Array of embedding vectors
 * @param epsilon - Maximum distance for two points to be neighbors (default 0.6)
 * @param minPoints - Minimum number of points to form a cluster (default 2)
 * @returns Array of cluster assignments (-1 = noise)
 */
export function dbscan(
  points: Float32Array[],
  epsilon: number = 0.6,
  minPoints: number = 2,
): number[] {
  const n = points.length;
  const labels = new Array<number>(n).fill(-1); // -1 = unvisited/noise
  const NOISE = -1;
  let clusterId = 0;

  // Precompute distance matrix for efficiency
  const distMatrix: number[][] = [];
  for (let i = 0; i < n; i++) {
    distMatrix[i] = [];
    for (let j = i; j < n; j++) {
      const d = euclideanDistance(points[i], points[j]);
      distMatrix[i][j] = d;
      if (j !== i) {
        if (!distMatrix[j]) distMatrix[j] = [];
        distMatrix[j][i] = d;
      }
    }
  }

  function regionQuery(idx: number): number[] {
    const neighbors: number[] = [];
    for (let j = 0; j < n; j++) {
      if (distMatrix[idx][j] <= epsilon) {
        neighbors.push(j);
      }
    }
    return neighbors;
  }

  const visited = new Set<number>();

  for (let i = 0; i < n; i++) {
    if (visited.has(i)) continue;
    visited.add(i);

    const neighbors = regionQuery(i);

    if (neighbors.length < minPoints) {
      labels[i] = NOISE;
      continue;
    }

    // Start a new cluster
    labels[i] = clusterId;
    const seedSet = [...neighbors];
    const inSeed = new Set(neighbors);

    for (let si = 0; si < seedSet.length; si++) {
      const q = seedSet[si];

      if (!visited.has(q)) {
        visited.add(q);
        const qNeighbors = regionQuery(q);
        if (qNeighbors.length >= minPoints) {
          for (const nb of qNeighbors) {
            if (!inSeed.has(nb)) {
              seedSet.push(nb);
              inSeed.add(nb);
            }
          }
        }
      }

      if (labels[q] === NOISE || labels[q] === -1) {
        labels[q] = clusterId;
      }
    }

    clusterId++;
  }

  return labels;
}

/**
 * Detect faces in all tagged assets that don't already have known faces,
 * then cluster them using DBSCAN.
 *
 * Returns cluster assignments so the user can name them.
 */
export async function clusterUnknownFaces(
  catalog: Catalog,
  epsilon: number = 0.6,
  minPoints: number = 2,
  onProgress?: (current: number, total: number) => void,
): Promise<{
  clusters: Map<number, UnknownFace[]>;
  noise: UnknownFace[];
}> {
  await initFaceApi();

  const knownPeople = catalog.getKnownPeople();
  const assets = catalog.getAssetsWithFaces();
  const unknownFaces: UnknownFace[] = [];

  // Detect faces in all assets and collect those without known person tags
  for (let i = 0; i < assets.length; i++) {
    const asset = assets[i];
    onProgress?.(i + 1, assets.length);

    // Skip assets that already have people tagged
    if (asset.tagsJson) {
      try {
        const tags = JSON.parse(asset.tagsJson);
        if (tags.people && tags.people.length > 0) continue;
      } catch { /* ignore */ }
    }

    try {
      const detections = await detectFaces(asset.path);
      for (const detection of detections) {
        unknownFaces.push({
          assetId: asset.id,
          assetPath: asset.path,
          embedding: detection.embedding,
        });
      }
    } catch {
      // Skip assets that fail face detection
    }
  }

  if (unknownFaces.length === 0) {
    return { clusters: new Map(), noise: [] };
  }

  // Run DBSCAN
  const embeddings = unknownFaces.map(f => f.embedding);
  const labels = dbscan(embeddings, epsilon, minPoints);

  // Group by cluster
  const clusters = new Map<number, UnknownFace[]>();
  const noise: UnknownFace[] = [];

  for (let i = 0; i < labels.length; i++) {
    if (labels[i] === -1) {
      noise.push(unknownFaces[i]);
    } else {
      const cluster = clusters.get(labels[i]) ?? [];
      cluster.push(unknownFaces[i]);
      clusters.set(labels[i], cluster);
    }
  }

  return { clusters, noise };
}

/**
 * Save a named cluster to the faces table and auto-tag associated assets.
 */
export function saveClusterAsPerson(
  catalog: Catalog,
  faces: UnknownFace[],
  personName: string,
): void {
  const inputs = faces.map(f => ({
    personName,
    embedding: f.embedding,
    sourcePath: f.assetPath,
  }));

  catalog.insertFaceEmbeddingsBatch(inputs);

  // Auto-tag the assets
  const assetIds = new Set(faces.map(f => f.assetId));
  for (const assetId of assetIds) {
    const asset = catalog.getAssetById(assetId);
    if (!asset) continue;

    let tags: Record<string, unknown> = {};
    if (asset.tagsJson) {
      try { tags = JSON.parse(asset.tagsJson); } catch { /* ignore */ }
    }

    const existingPeople = Array.isArray(tags.people) ? tags.people as string[] : [];
    if (!existingPeople.includes(personName)) {
      existingPeople.push(personName);
      catalog.updateAssetPeople(assetId, existingPeople);
    }
  }
}
