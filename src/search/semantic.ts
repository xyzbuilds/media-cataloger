import { Catalog } from '../db/catalog.js';
import type { Asset, SearchResult } from '../types.js';

/**
 * Full-text search using SQLite FTS5.
 * Falls back to LIKE-based search if FTS query syntax is invalid.
 */
export function fullTextSearch(catalog: Catalog, query: string, limit: number = 50): SearchResult[] {
  // Prepare FTS5 query: quote terms and join with AND
  const ftsQuery = prepareFtsQuery(query);

  try {
    const assets = catalog.fullTextSearch(ftsQuery, limit);
    return assets.map((asset, index) => ({
      asset,
      score: assets.length - index, // Higher score = better rank (FTS returns by rank)
      matchReason: 'full-text match',
    }));
  } catch {
    // FTS query might fail with special characters; fall back to LIKE search
    return likeFallbackSearch(catalog, query, limit);
  }
}

function prepareFtsQuery(query: string): string {
  // Split into words, remove very short words, quote each term
  const terms = query
    .split(/\s+/)
    .filter(t => t.length > 1)
    .map(t => {
      // Remove special FTS5 characters
      const cleaned = t.replace(/['"*(){}[\]:^~!@#$%&]/g, '');
      return cleaned.length > 0 ? `"${cleaned}"` : '';
    })
    .filter(Boolean);

  if (terms.length === 0) return `"${query}"`;

  // Use OR for more permissive matching
  return terms.join(' OR ');
}

function likeFallbackSearch(catalog: Catalog, query: string, limit: number): SearchResult[] {
  const words = query.split(/\s+/).filter(w => w.length > 1);
  const assets = catalog.findAssets({
    tags: words,
    limit,
  });

  return assets.map(asset => ({
    asset,
    score: computeRelevanceScore(asset, words),
    matchReason: 'keyword match',
  }));
}

function computeRelevanceScore(asset: Asset, queryWords: string[]): number {
  let score = 0;
  const description = (asset.description || '').toLowerCase();
  const tags = (asset.tagsJson || '').toLowerCase();

  for (const word of queryWords) {
    const lower = word.toLowerCase();

    // Exact match in description is worth more
    if (description.includes(lower)) score += 3;
    if (tags.includes(lower)) score += 2;
    if (asset.locationName?.toLowerCase().includes(lower)) score += 2;
  }

  return score;
}

/**
 * Combined search: tries FTS first, then supplements with filter-based results.
 */
export function combinedSearch(
  catalog: Catalog,
  query: string,
  limit: number = 50
): SearchResult[] {
  const ftsResults = fullTextSearch(catalog, query, limit);

  // If FTS found enough results, return them
  if (ftsResults.length >= limit) {
    return ftsResults;
  }

  // Supplement with LIKE-based search for terms not covered by FTS
  const ftsIds = new Set(ftsResults.map(r => r.asset.id));
  const words = query.split(/\s+/).filter(w => w.length > 1);
  const likeResults = catalog.findAssets({ tags: words, limit: limit * 2 });

  for (const asset of likeResults) {
    if (!ftsIds.has(asset.id) && ftsResults.length < limit) {
      ftsResults.push({
        asset,
        score: computeRelevanceScore(asset, words),
        matchReason: 'keyword match',
      });
    }
  }

  // Sort by score descending
  ftsResults.sort((a, b) => (b.score || 0) - (a.score || 0));

  return ftsResults.slice(0, limit);
}
