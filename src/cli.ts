#!/usr/bin/env node

import { Command } from 'commander';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import chalk from 'chalk';
import ora from 'ora';
import cliProgress from 'cli-progress';
import { Catalog } from './db/catalog.js';
import { loadConfig } from './config.js';
import { scanFolder } from './ingest/scanner.js';
import { resolveProvider, runTagging, tagSegments } from './ai/tagger.js';
import { segmentVideos } from './video/segmenter.js';
import { searchByFilter, parseSearchQuery } from './search/query.js';
import { combinedSearch } from './search/semantic.js';
import type { AppConfig } from './types.js';

const program = new Command();

program
  .name('media-catalog')
  .description('CLI tool to ingest, tag, segment, and search media files')
  .version('0.1.0');

// ── Ingest Command ──────────────────────────────────────────────────────────

program
  .command('ingest <folder>')
  .description('Recursively scan a folder for photos and videos, extract metadata, and store in catalog')
  .option('--db <path>', 'Database path', './catalog.db')
  .option('--concurrency <n>', 'Parallel metadata extractions', '4')
  .action(async (folder: string, opts: { db: string; concurrency: string }) => {
    const absFolder = resolve(folder);
    if (!existsSync(absFolder)) {
      console.error(chalk.red(`Error: folder not found: ${absFolder}`));
      process.exit(1);
    }

    const catalog = new Catalog(opts.db);
    setupSigintHandler(catalog);

    const spinner = ora('Discovering media files...').start();

    try {
      const bar = new cliProgress.SingleBar({
        format: `  Ingesting │ ${chalk.cyan('{bar}')} │ {value}/{total} files │ {percentage}%`,
        barCompleteChar: '█',
        barIncompleteChar: '░',
        hideCursor: true,
      });

      let barStarted = false;

      const result = await scanFolder(absFolder, catalog, {
        concurrency: parseInt(opts.concurrency) || 4,
        onProgress: (current, total) => {
          if (!barStarted) {
            spinner.stop();
            bar.start(total, 0);
            barStarted = true;
          }
          bar.update(current);
        },
      });

      if (barStarted) bar.stop();
      else spinner.stop();

      console.log('');
      console.log(chalk.green('  Ingest complete'));
      console.log(`  Total files found:  ${result.total}`);
      console.log(`  New files added:    ${chalk.green(String(result.added))}`);
      console.log(`  Skipped (existing): ${chalk.yellow(String(result.skipped))}`);

      if (result.errors.length > 0) {
        console.log(`  Errors:             ${chalk.red(String(result.errors.length))}`);
        for (const err of result.errors.slice(0, 10)) {
          console.log(chalk.red(`    ${err.path}: ${err.error}`));
        }
        if (result.errors.length > 10) {
          console.log(chalk.red(`    ... and ${result.errors.length - 10} more`));
        }
      }
    } catch (error) {
      spinner.fail('Ingest failed');
      console.error(chalk.red(error instanceof Error ? error.message : String(error)));
      process.exit(1);
    } finally {
      catalog.close();
    }
  });

// ── Tag Command ─────────────────────────────────────────────────────────────

program
  .command('tag')
  .description('Tag untagged assets using an AI vision model')
  .option('--model <name>', 'AI provider: gemini, openai, ollama', 'gemini')
  .option('--batch-size <n>', 'Assets per batch', '20')
  .option('--db <path>', 'Database path', './catalog.db')
  .option('--retry-errors', 'Retry previously failed assets')
  .option('--segments', 'Also tag video segments')
  .action(async (opts: {
    model: string;
    batchSize: string;
    db: string;
    retryErrors?: boolean;
    segments?: boolean;
  }) => {
    const config = loadConfig({ dbPath: opts.db });
    const catalog = new Catalog(opts.db);
    setupSigintHandler(catalog);

    let provider;
    try {
      provider = resolveProvider(opts.model, config);
    } catch (error) {
      console.error(chalk.red(error instanceof Error ? error.message : String(error)));
      catalog.close();
      process.exit(1);
    }

    // Check provider availability
    const spinner = ora(`Checking ${opts.model} availability...`).start();
    const available = await provider.isAvailable();
    if (!available) {
      spinner.fail(`${opts.model} provider is not available`);
      catalog.close();
      process.exit(1);
    }
    spinner.succeed(`${opts.model} provider ready`);

    try {
      const bar = new cliProgress.SingleBar({
        format: `  Tagging │ ${chalk.cyan('{bar}')} │ {value}/{total} assets │ {percentage}%`,
        barCompleteChar: '█',
        barIncompleteChar: '░',
        hideCursor: true,
      });

      let barStarted = false;

      const result = await runTagging(catalog, provider, {
        model: opts.model,
        batchSize: parseInt(opts.batchSize) || 20,
        retryErrors: opts.retryErrors,
        onProgress: (current, total) => {
          if (!barStarted && total > 0) {
            bar.start(total, 0);
            barStarted = true;
          }
          if (barStarted) bar.update(current);
        },
      });

      if (barStarted) bar.stop();

      console.log('');
      console.log(chalk.green('  Tagging complete'));
      console.log(`  Total to process: ${result.total}`);
      console.log(`  Successfully tagged: ${chalk.green(String(result.tagged))}`);
      if (result.errors > 0) {
        console.log(`  Errors: ${chalk.red(String(result.errors))}`);
      }

      // Tag segments if requested
      if (opts.segments) {
        console.log('');
        const segSpinner = ora('Tagging video segments...').start();

        const segBar = new cliProgress.SingleBar({
          format: `  Segments │ ${chalk.cyan('{bar}')} │ {value}/{total} │ {percentage}%`,
          barCompleteChar: '█',
          barIncompleteChar: '░',
          hideCursor: true,
        });

        let segBarStarted = false;

        const segResult = await tagSegments(
          catalog,
          provider,
          parseInt(opts.batchSize) || 20,
          (current, total) => {
            if (!segBarStarted && total > 0) {
              segSpinner.stop();
              segBar.start(total, 0);
              segBarStarted = true;
            }
            if (segBarStarted) segBar.update(current);
          }
        );

        if (segBarStarted) segBar.stop();
        else segSpinner.stop();

        console.log(`  Segments tagged: ${chalk.green(String(segResult.tagged))}`);
        if (segResult.errors > 0) {
          console.log(`  Segment errors: ${chalk.red(String(segResult.errors))}`);
        }
      }
    } catch (error) {
      console.error(chalk.red(error instanceof Error ? error.message : String(error)));
      process.exit(1);
    } finally {
      catalog.close();
    }
  });

// ── Segment Command ─────────────────────────────────────────────────────────

program
  .command('segment')
  .description('Segment videos using ffmpeg scene detection')
  .option('--min-duration <s>', 'Minimum segment duration in seconds', '3')
  .option('--max-duration <s>', 'Maximum segment duration in seconds', '30')
  .option('--threshold <n>', 'Scene change detection threshold (0-1)', '0.3')
  .option('--extract', 'Write segment files to disk')
  .option('--db <path>', 'Database path', './catalog.db')
  .option('--output-dir <path>', 'Output directory for extracted segments')
  .action(async (opts: {
    minDuration: string;
    maxDuration: string;
    threshold: string;
    extract?: boolean;
    db: string;
    outputDir?: string;
  }) => {
    const catalog = new Catalog(opts.db);
    setupSigintHandler(catalog);

    // Check ffmpeg availability
    const spinner = ora('Checking ffmpeg availability...').start();
    try {
      const { execSync } = await import('node:child_process');
      execSync('ffmpeg -version', { stdio: 'ignore' });
      spinner.succeed('ffmpeg found');
    } catch {
      spinner.fail('ffmpeg not found. Please install ffmpeg to use video segmentation.');
      catalog.close();
      process.exit(1);
    }

    try {
      const bar = new cliProgress.SingleBar({
        format: `  Segmenting │ ${chalk.cyan('{bar}')} │ {value}/{total} videos │ {percentage}%`,
        barCompleteChar: '█',
        barIncompleteChar: '░',
        hideCursor: true,
      });

      let barStarted = false;

      const result = await segmentVideos(catalog, {
        minDuration: parseFloat(opts.minDuration) || 3,
        maxDuration: parseFloat(opts.maxDuration) || 30,
        threshold: parseFloat(opts.threshold) || 0.3,
        extract: opts.extract ?? false,
        outputDir: opts.outputDir,
        onProgress: (current, total) => {
          if (!barStarted && total > 0) {
            bar.start(total, 0);
            barStarted = true;
          }
          if (barStarted) bar.update(current);
        },
      });

      if (barStarted) bar.stop();

      console.log('');
      console.log(chalk.green('  Segmentation complete'));
      console.log(`  Videos processed:  ${result.totalVideos}`);
      console.log(`  Segments created:  ${chalk.green(String(result.totalSegments))}`);

      if (result.errors.length > 0) {
        console.log(`  Errors: ${chalk.red(String(result.errors.length))}`);
        for (const err of result.errors.slice(0, 10)) {
          console.log(chalk.red(`    ${err.path}: ${err.error}`));
        }
      }
    } catch (error) {
      console.error(chalk.red(error instanceof Error ? error.message : String(error)));
      process.exit(1);
    } finally {
      catalog.close();
    }
  });

// ── Search Command ──────────────────────────────────────────────────────────

program
  .command('search [query...]')
  .description('Search the catalog by tags, metadata, or free text')
  .option('--tags <list>', 'Comma-separated tags to search for')
  .option('--date <range>', 'Date filter (YYYY-MM-DD or YYYY-MM-DD:YYYY-MM-DD)')
  .option('--location <name>', 'Location filter')
  .option('--type <type>', 'Media type: photo or video')
  .option('--json', 'Output as JSON')
  .option('--limit <n>', 'Max results', '50')
  .option('--db <path>', 'Database path', './catalog.db')
  .action(async (queryParts: string[], opts: {
    tags?: string;
    date?: string;
    location?: string;
    type?: string;
    json?: boolean;
    limit: string;
    db: string;
  }) => {
    const catalog = new Catalog(opts.db);

    try {
      const limit = parseInt(opts.limit) || 50;
      const queryStr = queryParts.join(' ');

      let results;

      if (queryStr) {
        // Free text search - use combined FTS + filter search
        results = combinedSearch(catalog, queryStr, limit);
      } else {
        // Structured filter search
        const filter = parseSearchQuery('');
        if (opts.tags) {
          filter.tags = opts.tags.split(',').map(t => t.trim());
        }
        if (opts.date) {
          if (opts.date.includes(':')) {
            const [from, to] = opts.date.split(':');
            filter.dateFrom = from;
            filter.dateTo = to;
          } else {
            filter.dateFrom = opts.date;
            filter.dateTo = opts.date + '\uffff';
          }
        }
        if (opts.location) filter.location = opts.location;
        if (opts.type === 'photo' || opts.type === 'video') filter.mediaType = opts.type;
        filter.limit = limit;

        results = searchByFilter(catalog, filter);
      }

      if (opts.json) {
        console.log(JSON.stringify(results.map(r => ({
          id: r.asset.id,
          path: r.asset.path,
          filename: r.asset.filename,
          mediaType: r.asset.mediaType,
          description: r.asset.description,
          tags: r.asset.tagsJson ? JSON.parse(r.asset.tagsJson) : null,
          createdAt: r.asset.createdAt,
          location: r.asset.locationName,
          score: r.score,
          matchReason: r.matchReason,
        })), null, 2));
      } else {
        if (results.length === 0) {
          console.log(chalk.yellow('  No results found.'));
        } else {
          console.log(`  Found ${chalk.green(String(results.length))} result(s):\n`);

          for (const r of results) {
            const asset = r.asset;
            console.log(`  ${chalk.bold(asset.filename)} ${chalk.dim(`(${asset.mediaType})`)}`);
            console.log(`    Path: ${chalk.dim(asset.path)}`);
            if (asset.description) {
              console.log(`    Desc: ${asset.description}`);
            }
            if (asset.tagsJson) {
              try {
                const tags = JSON.parse(asset.tagsJson);
                const tagParts: string[] = [];
                if (tags.scene) tagParts.push(tags.scene);
                if (tags.activity) tagParts.push(tags.activity);
                if (tags.mood) tagParts.push(tags.mood);
                if (tags.objects?.length) tagParts.push(tags.objects.join(', '));
                if (tagParts.length > 0) {
                  console.log(`    Tags: ${chalk.cyan(tagParts.join(' │ '))}`);
                }
              } catch { /* ignore parse errors */ }
            }
            if (asset.locationName) {
              console.log(`    Location: ${asset.locationName}`);
            }
            if (asset.createdAt) {
              console.log(`    Date: ${asset.createdAt}`);
            }
            if (asset.durationSeconds) {
              console.log(`    Duration: ${formatDuration(asset.durationSeconds)}`);
            }
            if (r.matchReason) {
              console.log(`    Match: ${chalk.dim(r.matchReason)}`);
            }
            console.log('');
          }
        }
      }
    } catch (error) {
      console.error(chalk.red(error instanceof Error ? error.message : String(error)));
      process.exit(1);
    } finally {
      catalog.close();
    }
  });

// ── Stats Command ───────────────────────────────────────────────────────────

program
  .command('stats')
  .description('Show catalog statistics')
  .option('--db <path>', 'Database path', './catalog.db')
  .action((opts: { db: string }) => {
    if (!existsSync(opts.db)) {
      console.error(chalk.red(`Database not found: ${opts.db}. Run 'media-catalog ingest' first.`));
      process.exit(1);
    }

    const catalog = new Catalog(opts.db);
    try {
      const total = catalog.getTotalAssetCount();
      const untagged = catalog.getUntaggedAssetCount();
      const allAssets = catalog.getAllAssets(100000);

      const photos = allAssets.filter(a => a.mediaType === 'photo').length;
      const videos = allAssets.filter(a => a.mediaType === 'video').length;
      const tagged = allAssets.filter(a => a.tagStatus === 'done').length;
      const errors = allAssets.filter(a => a.tagStatus === 'error').length;

      console.log('');
      console.log(chalk.bold('  Catalog Statistics'));
      console.log(`  ${'─'.repeat(40)}`);
      console.log(`  Total assets:      ${total}`);
      console.log(`  Photos:            ${photos}`);
      console.log(`  Videos:            ${videos}`);
      console.log(`  Tagged:            ${chalk.green(String(tagged))}`);
      console.log(`  Untagged:          ${chalk.yellow(String(untagged))}`);
      console.log(`  Errors:            ${chalk.red(String(errors))}`);
      console.log('');
    } finally {
      catalog.close();
    }
  });

// ── Helpers ─────────────────────────────────────────────────────────────────

function setupSigintHandler(catalog: Catalog): void {
  let interrupted = false;
  process.on('SIGINT', () => {
    if (interrupted) process.exit(130);
    interrupted = true;
    console.log(chalk.yellow('\n  Interrupted. Cleaning up...'));
    try {
      catalog.resetStaleProcessing();
      catalog.close();
    } catch { /* ignore close errors */ }
    process.exit(130);
  });
}

function formatDuration(seconds: number): string {
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = Math.floor(seconds % 60);
  if (h > 0) return `${h}h${m.toString().padStart(2, '0')}m${s.toString().padStart(2, '0')}s`;
  if (m > 0) return `${m}m${s.toString().padStart(2, '0')}s`;
  return `${s}s`;
}

program.parse();
