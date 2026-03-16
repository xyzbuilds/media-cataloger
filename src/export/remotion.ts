import { Catalog } from '../db/catalog.js';
import { searchByFilter, parseSearchQuery } from '../search/query.js';
import { combinedSearch } from '../search/semantic.js';
import type {
  Asset,
  RemotionAssetEntry,
  RemotionManifest,
  RemotionSegmentEntry,
  SearchFilter,
} from '../types.js';

/**
 * Build a Remotion-compatible JSON manifest from a search query.
 */
export function generateRemotionManifest(
  catalog: Catalog,
  query: string,
  filter?: Partial<SearchFilter>,
): RemotionManifest {
  const assets = resolveAssets(catalog, query, filter);

  // Sort chronologically by creation date
  const sorted = assets.sort((a, b) => {
    const dateA = a.createdAt ?? '';
    const dateB = b.createdAt ?? '';
    return dateA.localeCompare(dateB);
  });

  const entries = sorted.map(asset => buildAssetEntry(catalog, asset));

  return {
    version: '1.0.0',
    generatedAt: new Date().toISOString(),
    query,
    totalAssets: entries.length,
    assets: entries,
  };
}

/**
 * Generate a generic JSON export (same data, no Remotion-specific framing).
 */
export function generateJsonExport(
  catalog: Catalog,
  query: string,
  filter?: Partial<SearchFilter>,
): Record<string, unknown> {
  const manifest = generateRemotionManifest(catalog, query, filter);
  return {
    ...manifest,
    format: 'generic',
  };
}

function resolveAssets(
  catalog: Catalog,
  query: string,
  filter?: Partial<SearchFilter>,
): Asset[] {
  if (query) {
    const results = combinedSearch(catalog, query, filter?.limit ?? 500);
    return results.map(r => r.asset);
  }

  const searchFilter: SearchFilter = {
    ...filter,
    limit: filter?.limit ?? 500,
  };
  const results = searchByFilter(catalog, searchFilter);
  return results.map(r => r.asset);
}

function buildAssetEntry(catalog: Catalog, asset: Asset): RemotionAssetEntry {
  const entry: RemotionAssetEntry = {
    id: asset.id,
    filePath: asset.path,
    filename: asset.filename,
    mediaType: asset.mediaType,
    width: asset.width,
    height: asset.height,
  };

  if (asset.description) entry.description = asset.description;
  if (asset.createdAt) entry.createdAt = asset.createdAt;
  if (asset.durationSeconds) entry.durationSeconds = asset.durationSeconds;
  if (asset.locationName) entry.location = asset.locationName;

  if (asset.latitude != null && asset.longitude != null) {
    entry.gps = { latitude: asset.latitude, longitude: asset.longitude };
  }

  if (asset.tagsJson) {
    try {
      const tags = JSON.parse(asset.tagsJson);
      const { people, ...rest } = tags;
      if (Object.keys(rest).length > 0) entry.tags = rest;
      if (Array.isArray(people) && people.length > 0) entry.people = people;
    } catch { /* ignore */ }
  }

  // Include video segments if this is a video
  if (asset.mediaType === 'video') {
    const segments = catalog.getSegmentsForAsset(asset.id);
    if (segments.length > 0) {
      entry.segments = segments.map(seg => {
        const segEntry: RemotionSegmentEntry = {
          id: seg.id,
          startTime: seg.startTime,
          endTime: seg.endTime,
          duration: seg.duration,
        };
        if (seg.keyframePath) segEntry.keyframePath = seg.keyframePath;
        if (seg.description) segEntry.description = seg.description;
        if (seg.tagsJson) {
          try { segEntry.tags = JSON.parse(seg.tagsJson); } catch { /* ignore */ }
        }
        return segEntry;
      });
    }
  }

  return entry;
}
