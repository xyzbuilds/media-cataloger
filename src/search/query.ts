import { Catalog } from '../db/catalog.js';
import type { Asset, SearchFilter, SearchResult } from '../types.js';

export function searchByFilter(catalog: Catalog, filter: SearchFilter): SearchResult[] {
  const assets = catalog.findAssets(filter);
  return assets.map(asset => ({
    asset,
    matchReason: buildMatchReason(asset, filter),
  }));
}

export function searchByTags(catalog: Catalog, tags: string[]): SearchResult[] {
  return searchByFilter(catalog, { tags });
}

function buildMatchReason(asset: Asset, filter: SearchFilter): string {
  const reasons: string[] = [];

  if (filter.tags && filter.tags.length > 0) {
    const matched: string[] = [];
    for (const tag of filter.tags) {
      const lower = tag.toLowerCase();
      if (asset.tagsJson?.toLowerCase().includes(lower) || asset.description?.toLowerCase().includes(lower)) {
        matched.push(tag);
      }
    }
    if (matched.length > 0) reasons.push(`tags: ${matched.join(', ')}`);
  }

  if (filter.location && asset.locationName) {
    reasons.push(`location: ${asset.locationName}`);
  }

  if (filter.dateFrom || filter.dateTo) {
    reasons.push(`date: ${asset.createdAt || 'unknown'}`);
  }

  return reasons.join('; ') || 'matched';
}

export function parseSearchQuery(query: string): SearchFilter {
  const filter: SearchFilter = {};
  const parts: string[] = [];

  // Parse structured parts like --tags, --date, --location from the query string
  const tokens = query.split(/\s+/);
  let i = 0;

  while (i < tokens.length) {
    const token = tokens[i];

    if (token === '--tags' && i + 1 < tokens.length) {
      filter.tags = tokens[i + 1].split(',').map(t => t.trim());
      i += 2;
    } else if (token === '--date' && i + 1 < tokens.length) {
      const dateStr = tokens[i + 1];
      // Support ranges like 2026-03 or 2026-03-01:2026-03-31
      if (dateStr.includes(':')) {
        const [from, to] = dateStr.split(':');
        filter.dateFrom = from;
        filter.dateTo = to;
      } else {
        // Treat as prefix: 2026-03 matches everything in March 2026
        filter.dateFrom = dateStr;
        filter.dateTo = dateStr + '\uffff'; // Sort after any date with this prefix
      }
      i += 2;
    } else if (token === '--location' && i + 1 < tokens.length) {
      filter.location = tokens[i + 1];
      i += 2;
    } else if (token === '--type' && i + 1 < tokens.length) {
      const val = tokens[i + 1];
      if (val === 'photo' || val === 'video') {
        filter.mediaType = val;
      }
      i += 2;
    } else {
      parts.push(token);
      i++;
    }
  }

  // Remaining tokens become a text query
  if (parts.length > 0) {
    filter.query = parts.join(' ');
    // Also use as tags for the filter-based search
    if (!filter.tags) {
      filter.tags = parts.filter(p => p.length > 2);
    }
  }

  return filter;
}
