import { Catalog } from '../db/catalog.js';
import { GeminiProvider } from './providers/gemini.js';
import { OpenAIProvider } from './providers/openai.js';
import { OllamaProvider } from './providers/ollama.js';
import { photoTaggingPrompt, videoFrameTaggingPrompt } from './prompts.js';
import type { AppConfig, Asset, TagOptions, TagResult, VisionProvider } from '../types.js';

export function resolveProvider(name: string, config: AppConfig): VisionProvider {
  switch (name) {
    case 'gemini':
      if (!config.geminiApiKey) {
        throw new Error('Gemini API key not configured. Set GEMINI_API_KEY env var or add to ~/.media-cataloger/config.yaml');
      }
      return new GeminiProvider(config.geminiApiKey);

    case 'openai':
      if (!config.openaiApiKey) {
        throw new Error('OpenAI API key not configured. Set OPENAI_API_KEY env var or add to ~/.media-cataloger/config.yaml');
      }
      return new OpenAIProvider(config.openaiApiKey);

    case 'ollama':
    case 'local':
      return new OllamaProvider(config.ollamaUrl, config.ollamaModel);

    default:
      throw new Error(`Unknown AI provider: ${name}. Available: gemini, openai, ollama`);
  }
}

export interface TagSummary {
  total: number;
  tagged: number;
  errors: number;
  skipped: number;
}

export async function runTagging(
  catalog: Catalog,
  provider: VisionProvider,
  options: TagOptions
): Promise<TagSummary> {
  const summary: TagSummary = { total: 0, tagged: 0, errors: 0, skipped: 0 };

  // Reset stale processing entries
  const staleCount = catalog.resetStaleProcessing();
  if (staleCount > 0) {
    // These were interrupted mid-processing; they're now pending again
  }

  // Optionally reset errors for retry
  if (options.retryErrors) {
    catalog.resetErrors();
  }

  // Count total work
  summary.total = catalog.getUntaggedAssetCount();
  if (summary.total === 0) {
    return summary;
  }

  let processed = 0;

  while (true) {
    const batch = catalog.getUntaggedAssets(options.batchSize);
    if (batch.length === 0) break;

    const ids = batch.map(a => a.id);
    catalog.markProcessing(ids);

    // Process sequentially for cloud providers (rate limits)
    // Could be parallelized for local/ollama
    const concurrency = provider.name === 'ollama' ? 1 : 1;

    for (let i = 0; i < batch.length; i += concurrency) {
      const chunk = batch.slice(i, i + concurrency);

      const results = await Promise.allSettled(
        chunk.map(asset => tagSingleAsset(asset, provider))
      );

      for (let j = 0; j < results.length; j++) {
        const result = results[j];
        const asset = chunk[j];

        if (result.status === 'fulfilled') {
          catalog.saveTagResult(asset.id, result.value);
          summary.tagged++;
        } else {
          const errorMsg = result.reason instanceof Error
            ? result.reason.message
            : String(result.reason);
          catalog.saveTagError(asset.id, errorMsg);
          summary.errors++;
        }

        processed++;
        options.onProgress?.(processed, summary.total);
      }
    }
  }

  return summary;
}

async function tagSingleAsset(asset: Asset, provider: VisionProvider): Promise<TagResult> {
  const prompt = asset.mediaType === 'video'
    ? videoFrameTaggingPrompt()
    : photoTaggingPrompt();

  return provider.tagAsset(asset.path, prompt);
}

export async function tagSegments(
  catalog: Catalog,
  provider: VisionProvider,
  batchSize: number,
  onProgress?: (current: number, total: number) => void
): Promise<TagSummary> {
  const summary: TagSummary = { total: 0, tagged: 0, errors: 0, skipped: 0 };

  const segments = catalog.getUntaggedSegments(1000);
  summary.total = segments.length;
  if (summary.total === 0) return summary;

  let processed = 0;

  for (let i = 0; i < segments.length; i += batchSize) {
    const batch = segments.slice(i, i + batchSize);
    const ids = batch.map(s => s.id);
    catalog.markSegmentProcessing(ids);

    for (const segment of batch) {
      if (!segment.keyframePath) {
        summary.skipped++;
        processed++;
        onProgress?.(processed, summary.total);
        continue;
      }

      try {
        const prompt = videoFrameTaggingPrompt();
        const result = await provider.tagAsset(segment.keyframePath, prompt);
        catalog.saveSegmentTagResult(segment.id, result);
        summary.tagged++;
      } catch (error) {
        const errorMsg = error instanceof Error ? error.message : String(error);
        catalog.saveSegmentTagError(segment.id, errorMsg);
        summary.errors++;
      }

      processed++;
      onProgress?.(processed, summary.total);
    }
  }

  return summary;
}
