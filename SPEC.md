# Media Cataloger — Specification

## Vision

A CLI tool that ingests a folder of photos and videos, auto-tags and describes each asset using AI vision models (local or cloud), segments long videos into meaningful clips, performs face recognition to identify people, and stores everything in a searchable catalog. Designed to feed into video production workflows (e.g., Remotion).

## Core Features

### 1. Ingest & Catalog
- `media-catalog ingest <folder>` — recursively scan for photos (jpg, png, heic, webp) and videos (mp4, mov, mkv)
- Extract EXIF/metadata: date, GPS → reverse geocode to city/country, camera info, dimensions, duration
- Store catalog in SQLite database (one DB per catalog)
- Idempotent: re-running skips already-indexed files (by path + hash)

### 2. AI Tagging & Description
- `media-catalog tag [--model local|gemini|openai] [--batch-size 20]`
- For each untagged asset, send to vision model with a structured prompt
- Output per asset:
  - **Tags:** scene type (indoor/outdoor/nature/urban), activity, objects, mood, lighting, time of day
  - **Description:** 1-2 sentence natural language description
  - **People:** detected faces with bounding boxes, matched to known identities if available
- Support multiple backends:
  - **Local:** Ollama with LLaVA / Llama 3.2 Vision (via Mac Studio or local machine)
  - **Cloud:** Google Gemini Flash, OpenAI GPT-4o
- Batch processing with progress bar, resume on interrupt

### 3. Video Segmentation
- `media-catalog segment [--min-duration 3] [--max-duration 30]`
- Use ffmpeg scene detection (`select='gt(scene,0.3)'`) for initial cuts
- Extract 1-2 key frames per segment
- Tag each segment independently (same AI pipeline as photos)
- Store segments as virtual clips (start/end timestamps) — don't create new files by default
- Optional `--extract` flag to write segment files to disk

### 4. Face Recognition
- `media-catalog faces bootstrap <folder-of-labeled-photos>` — folder structure: `faces/alaia/*.jpg`, `faces/wife/*.jpg`
- Uses face_recognition library (dlib-based) or InsightFace for embeddings
- `media-catalog faces cluster` — group unknown faces, prompt user to name clusters
- Auto-tag recognized people in all assets
- Embeddings stored in catalog DB

### 5. Search & Query
- `media-catalog search "Alaia at the zoo"` — semantic search using embeddings
- `media-catalog search --tags outdoor,golden-hour --person alaia --date 2026-03`
- `media-catalog search --location singapore`
- Output: list of matching assets with paths, thumbnails, tags, descriptions
- JSON output mode for programmatic use: `--json`

### 6. Export for Video Production
- `media-catalog export --query "..." --format remotion` — generate a JSON manifest compatible with Remotion
- Include: file paths, descriptions, timestamps, segment info, suggested order (chronological or by relevance)

## Architecture

```
media-cataloger/
├── src/
│   ├── cli.ts              # CLI entry point (Commander.js)
│   ├── ingest/
│   │   ├── scanner.ts      # File discovery & metadata extraction
│   │   └── metadata.ts     # EXIF, GPS, reverse geocoding
│   ├── ai/
│   │   ├── tagger.ts       # Orchestrator for tagging pipeline
│   │   ├── providers/
│   │   │   ├── gemini.ts   # Google Gemini Flash
│   │   │   ├── openai.ts   # OpenAI GPT-4o
│   │   │   └── ollama.ts   # Local Ollama (LLaVA etc.)
│   │   └── prompts.ts      # Structured prompts for tagging
│   ├── video/
│   │   ├── segmenter.ts    # ffmpeg scene detection & splitting
│   │   └── frames.ts       # Key frame extraction
│   ├── faces/
│   │   ├── detect.ts       # Face detection
│   │   ├── recognize.ts    # Face matching against known embeddings
│   │   └── cluster.ts      # Unknown face clustering
│   ├── search/
│   │   ├── query.ts        # Tag/metadata search
│   │   └── semantic.ts     # Embedding-based semantic search
│   ├── export/
│   │   └── remotion.ts     # Export to Remotion-compatible format
│   └── db/
│       ├── schema.ts       # SQLite schema
│       └── catalog.ts      # DB operations
├── package.json
├── tsconfig.json
└── README.md
```

## Tech Stack
- **Language:** TypeScript (Node.js)
- **CLI:** Commander.js
- **Database:** better-sqlite3
- **Video:** ffmpeg (via fluent-ffmpeg)
- **Metadata:** exiftool (via exiftool-vendored)
- **Face Recognition:** face-api.js (tfjs-based, works on Node without native deps) or Python bridge to face_recognition
- **AI Providers:** @google/generative-ai, openai SDK, ollama REST API
- **Progress:** ora + cli-progress

## Configuration

```yaml
# ~/.media-cataloger/config.yaml
default_model: gemini-flash
gemini_api_key: ${GEMINI_API_KEY}
openai_api_key: ${OPENAI_API_KEY}
ollama_url: http://localhost:11434
ollama_model: llava:13b
```

## Priority Order for Implementation
1. **Phase 1:** Ingest + metadata extraction + SQLite catalog
2. **Phase 2:** AI tagging (Gemini Flash + Ollama backends)
3. **Phase 3:** Video segmentation with ffmpeg
4. **Phase 4:** Search (tag-based + semantic)
5. **Phase 5:** Face recognition
6. **Phase 6:** Export for Remotion
