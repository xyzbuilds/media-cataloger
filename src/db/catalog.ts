import Database from 'better-sqlite3';
import { initializeDatabase } from './schema.js';
import type { Asset, AssetInput, FaceEmbedding, FaceEmbeddingInput, SearchFilter, Segment, SegmentInput, TagResult } from '../types.js';

export class Catalog {
  private db: Database.Database;

  constructor(dbPath: string) {
    this.db = initializeDatabase(dbPath);
  }

  upsertAsset(input: AssetInput): number {
    const stmt = this.db.prepare(`
      INSERT INTO assets (path, filename, media_type, file_size, partial_hash, mime_type,
        width, height, duration_seconds, created_at, latitude, longitude,
        location_name, camera_make, camera_model, exif_json)
      VALUES (@path, @filename, @mediaType, @fileSize, @partialHash, @mimeType,
        @width, @height, @durationSeconds, @createdAt, @latitude, @longitude,
        @locationName, @cameraMake, @cameraModel, @exifJson)
      ON CONFLICT(path) DO UPDATE SET
        file_size = excluded.file_size,
        partial_hash = excluded.partial_hash,
        mime_type = excluded.mime_type,
        width = excluded.width,
        height = excluded.height,
        duration_seconds = excluded.duration_seconds,
        created_at = excluded.created_at,
        latitude = excluded.latitude,
        longitude = excluded.longitude,
        location_name = excluded.location_name,
        camera_make = excluded.camera_make,
        camera_model = excluded.camera_model,
        exif_json = excluded.exif_json,
        tag_status = CASE WHEN excluded.partial_hash != assets.partial_hash THEN 'pending' ELSE assets.tag_status END
      RETURNING id
    `);

    const row = stmt.get({
      path: input.path,
      filename: input.filename,
      mediaType: input.mediaType,
      fileSize: input.fileSize,
      partialHash: input.partialHash,
      mimeType: input.mimeType ?? null,
      width: input.width ?? null,
      height: input.height ?? null,
      durationSeconds: input.durationSeconds ?? null,
      createdAt: input.createdAt ?? null,
      latitude: input.latitude ?? null,
      longitude: input.longitude ?? null,
      locationName: input.locationName ?? null,
      cameraMake: input.cameraMake ?? null,
      cameraModel: input.cameraModel ?? null,
      exifJson: input.exifJson ?? null,
    }) as { id: number };

    return row.id;
  }

  upsertAssetsBatch(inputs: AssetInput[]): number[] {
    const ids: number[] = [];
    const run = this.db.transaction((items: AssetInput[]) => {
      for (const input of items) {
        ids.push(this.upsertAsset(input));
      }
    });
    run(inputs);
    return ids;
  }

  getAssetByPath(path: string): Asset | null {
    const row = this.db.prepare('SELECT * FROM assets WHERE path = ?').get(path) as Record<string, unknown> | undefined;
    return row ? this.mapAssetRow(row) : null;
  }

  getAssetById(id: number): Asset | null {
    const row = this.db.prepare('SELECT * FROM assets WHERE id = ?').get(id) as Record<string, unknown> | undefined;
    return row ? this.mapAssetRow(row) : null;
  }

  getAssetByHash(partialHash: string): Asset | null {
    const row = this.db.prepare('SELECT * FROM assets WHERE partial_hash = ?').get(partialHash) as Record<string, unknown> | undefined;
    return row ? this.mapAssetRow(row) : null;
  }

  getUntaggedAssets(limit: number): Asset[] {
    const rows = this.db.prepare(
      'SELECT * FROM assets WHERE tag_status = ? ORDER BY id LIMIT ?'
    ).all('pending', limit) as Record<string, unknown>[];
    return rows.map(r => this.mapAssetRow(r));
  }

  getUntaggedAssetCount(): number {
    const row = this.db.prepare(
      'SELECT COUNT(*) as count FROM assets WHERE tag_status IN (?, ?)'
    ).get('pending', 'error') as { count: number };
    return row.count;
  }

  getTotalAssetCount(): number {
    const row = this.db.prepare('SELECT COUNT(*) as count FROM assets').get() as { count: number };
    return row.count;
  }

  getVideoAssets(): Asset[] {
    const rows = this.db.prepare(
      'SELECT * FROM assets WHERE media_type = ? ORDER BY id'
    ).all('video') as Record<string, unknown>[];
    return rows.map(r => this.mapAssetRow(r));
  }

  getUnsegmentedVideos(): Asset[] {
    const rows = this.db.prepare(`
      SELECT a.* FROM assets a
      LEFT JOIN segments s ON s.asset_id = a.id
      WHERE a.media_type = 'video' AND s.id IS NULL
      ORDER BY a.id
    `).all() as Record<string, unknown>[];
    return rows.map(r => this.mapAssetRow(r));
  }

  markProcessing(ids: number[]): void {
    const stmt = this.db.prepare('UPDATE assets SET tag_status = ? WHERE id = ?');
    const run = this.db.transaction((idList: number[]) => {
      for (const id of idList) {
        stmt.run('processing', id);
      }
    });
    run(ids);
  }

  saveTagResult(id: number, result: TagResult): void {
    this.db.prepare(`
      UPDATE assets SET
        tag_status = 'done',
        tags_json = ?,
        description = ?,
        tagged_at = datetime('now'),
        tag_error = NULL
      WHERE id = ?
    `).run(JSON.stringify(result.tags), result.description, id);
  }

  saveTagError(id: number, error: string): void {
    this.db.prepare(`
      UPDATE assets SET tag_status = 'error', tag_error = ? WHERE id = ?
    `).run(error, id);
  }

  resetStaleProcessing(): number {
    const result = this.db.prepare(
      "UPDATE assets SET tag_status = 'pending' WHERE tag_status = 'processing'"
    ).run();
    return result.changes;
  }

  resetErrors(): number {
    const result = this.db.prepare(
      "UPDATE assets SET tag_status = 'pending', tag_error = NULL WHERE tag_status = 'error'"
    ).run();
    return result.changes;
  }

  // Segments
  insertSegment(input: SegmentInput): number {
    const result = this.db.prepare(`
      INSERT INTO segments (asset_id, start_time, end_time, duration, keyframe_path)
      VALUES (?, ?, ?, ?, ?)
    `).run(input.assetId, input.startTime, input.endTime, input.duration, input.keyframePath ?? null);
    return Number(result.lastInsertRowid);
  }

  insertSegmentsBatch(inputs: SegmentInput[]): number[] {
    const ids: number[] = [];
    const run = this.db.transaction((items: SegmentInput[]) => {
      for (const input of items) {
        ids.push(this.insertSegment(input));
      }
    });
    run(inputs);
    return ids;
  }

  getSegmentsForAsset(assetId: number): Segment[] {
    const rows = this.db.prepare(
      'SELECT * FROM segments WHERE asset_id = ? ORDER BY start_time'
    ).all(assetId) as Record<string, unknown>[];
    return rows.map(r => this.mapSegmentRow(r));
  }

  getUntaggedSegments(limit: number): Segment[] {
    const rows = this.db.prepare(
      'SELECT * FROM segments WHERE tag_status = ? ORDER BY id LIMIT ?'
    ).all('pending', limit) as Record<string, unknown>[];
    return rows.map(r => this.mapSegmentRow(r));
  }

  markSegmentProcessing(ids: number[]): void {
    const stmt = this.db.prepare('UPDATE segments SET tag_status = ? WHERE id = ?');
    const run = this.db.transaction((idList: number[]) => {
      for (const id of idList) {
        stmt.run('processing', id);
      }
    });
    run(ids);
  }

  saveSegmentTagResult(id: number, result: TagResult): void {
    this.db.prepare(`
      UPDATE segments SET
        tag_status = 'done',
        tags_json = ?,
        description = ?
      WHERE id = ?
    `).run(JSON.stringify(result.tags), result.description, id);
  }

  saveSegmentTagError(id: number, error: string): void {
    this.db.prepare(`
      UPDATE segments SET tag_status = 'error', tag_error = ? WHERE id = ?
    `).run(error, id);
  }

  deleteSegmentsForAsset(assetId: number): void {
    this.db.prepare('DELETE FROM segments WHERE asset_id = ?').run(assetId);
  }

  // Search
  findAssets(filter: SearchFilter): Asset[] {
    const conditions: string[] = [];
    const params: unknown[] = [];

    if (filter.mediaType) {
      conditions.push('media_type = ?');
      params.push(filter.mediaType);
    }

    if (filter.dateFrom) {
      conditions.push('created_at >= ?');
      params.push(filter.dateFrom);
    }

    if (filter.dateTo) {
      conditions.push('created_at <= ?');
      params.push(filter.dateTo);
    }

    if (filter.location) {
      conditions.push('location_name LIKE ?');
      params.push(`%${filter.location}%`);
    }

    if (filter.tags && filter.tags.length > 0) {
      const tagConditions = filter.tags.map(() =>
        "(tags_json LIKE ? OR description LIKE ?)"
      );
      conditions.push(`(${tagConditions.join(' AND ')})`);
      for (const tag of filter.tags) {
        params.push(`%${tag}%`, `%${tag}%`);
      }
    }

    const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const limit = filter.limit ? `LIMIT ${filter.limit}` : 'LIMIT 100';

    const rows = this.db.prepare(
      `SELECT * FROM assets ${where} ORDER BY created_at DESC ${limit}`
    ).all(...params) as Record<string, unknown>[];

    return rows.map(r => this.mapAssetRow(r));
  }

  fullTextSearch(query: string, limit: number = 50): Asset[] {
    const rows = this.db.prepare(`
      SELECT a.* FROM assets_fts fts
      JOIN assets a ON a.id = fts.rowid
      WHERE assets_fts MATCH ?
      ORDER BY rank
      LIMIT ?
    `).all(query, limit) as Record<string, unknown>[];
    return rows.map(r => this.mapAssetRow(r));
  }

  getAllAssets(limit: number = 1000): Asset[] {
    const rows = this.db.prepare(
      'SELECT * FROM assets ORDER BY created_at DESC LIMIT ?'
    ).all(limit) as Record<string, unknown>[];
    return rows.map(r => this.mapAssetRow(r));
  }

  // ── Faces ──────────────────────────────────────────────────────────────────

  insertFaceEmbedding(input: FaceEmbeddingInput): number {
    const result = this.db.prepare(`
      INSERT INTO faces (person_name, embedding, source_path)
      VALUES (?, ?, ?)
    `).run(input.personName, Buffer.from(input.embedding.buffer), input.sourcePath);
    return Number(result.lastInsertRowid);
  }

  insertFaceEmbeddingsBatch(inputs: FaceEmbeddingInput[]): number[] {
    const ids: number[] = [];
    const run = this.db.transaction((items: FaceEmbeddingInput[]) => {
      for (const input of items) {
        ids.push(this.insertFaceEmbedding(input));
      }
    });
    run(inputs);
    return ids;
  }

  getAllFaceEmbeddings(): FaceEmbedding[] {
    const rows = this.db.prepare('SELECT * FROM faces ORDER BY person_name').all() as Record<string, unknown>[];
    return rows.map(r => this.mapFaceRow(r));
  }

  getFaceEmbeddingsByPerson(personName: string): FaceEmbedding[] {
    const rows = this.db.prepare('SELECT * FROM faces WHERE person_name = ?').all(personName) as Record<string, unknown>[];
    return rows.map(r => this.mapFaceRow(r));
  }

  getKnownPeople(): string[] {
    const rows = this.db.prepare('SELECT DISTINCT person_name FROM faces ORDER BY person_name').all() as { person_name: string }[];
    return rows.map(r => r.person_name);
  }

  getFaceCount(): number {
    const row = this.db.prepare('SELECT COUNT(*) as count FROM faces').get() as { count: number };
    return row.count;
  }

  deleteFacesByPerson(personName: string): number {
    const result = this.db.prepare('DELETE FROM faces WHERE person_name = ?').run(personName);
    return result.changes;
  }

  clearAllFaces(): number {
    const result = this.db.prepare('DELETE FROM faces').run();
    return result.changes;
  }

  updateAssetPeople(assetId: number, people: string[]): void {
    // Store people as JSON array in tags_json alongside existing tags
    const asset = this.getAssetById(assetId);
    if (!asset) return;

    let tags: Record<string, unknown> = {};
    if (asset.tagsJson) {
      try { tags = JSON.parse(asset.tagsJson); } catch { /* ignore */ }
    }
    tags.people = people;

    this.db.prepare('UPDATE assets SET tags_json = ? WHERE id = ?')
      .run(JSON.stringify(tags), assetId);
  }

  getAssetsWithFaces(): Asset[] {
    const rows = this.db.prepare(
      "SELECT * FROM assets WHERE tag_status = 'done' ORDER BY id"
    ).all() as Record<string, unknown>[];
    return rows.map(r => this.mapAssetRow(r));
  }

  close(): void {
    this.db.close();
  }

  private mapAssetRow(row: Record<string, unknown>): Asset {
    return {
      id: row.id as number,
      path: row.path as string,
      filename: row.filename as string,
      mediaType: row.media_type as 'photo' | 'video',
      fileSize: row.file_size as number,
      partialHash: row.partial_hash as string,
      mimeType: row.mime_type as string | undefined,
      width: row.width as number | undefined,
      height: row.height as number | undefined,
      durationSeconds: row.duration_seconds as number | undefined,
      createdAt: row.created_at as string | undefined,
      latitude: row.latitude as number | undefined,
      longitude: row.longitude as number | undefined,
      locationName: row.location_name as string | undefined,
      cameraMake: row.camera_make as string | undefined,
      cameraModel: row.camera_model as string | undefined,
      exifJson: row.exif_json as string | undefined,
      tagStatus: row.tag_status as Asset['tagStatus'],
      tagError: row.tag_error as string | undefined,
      tagsJson: row.tags_json as string | undefined,
      description: row.description as string | undefined,
      ingestedAt: row.ingested_at as string,
      taggedAt: row.tagged_at as string | undefined,
    };
  }

  private mapFaceRow(row: Record<string, unknown>): FaceEmbedding {
    const buf = row.embedding as Buffer;
    return {
      id: row.id as number,
      personName: row.person_name as string,
      embedding: new Float32Array(buf.buffer, buf.byteOffset, buf.byteLength / 4),
      sourcePath: row.source_path as string,
      createdAt: row.created_at as string,
    };
  }

  private mapSegmentRow(row: Record<string, unknown>): Segment {
    return {
      id: row.id as number,
      assetId: row.asset_id as number,
      startTime: row.start_time as number,
      endTime: row.end_time as number,
      duration: row.duration as number,
      keyframePath: row.keyframe_path as string | undefined,
      tagStatus: row.tag_status as Segment['tagStatus'],
      tagError: row.tag_error as string | undefined,
      tagsJson: row.tags_json as string | undefined,
      description: row.description as string | undefined,
      createdAt: row.created_at as string,
    };
  }
}
