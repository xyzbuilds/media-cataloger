<!-- Draft README for media-cataloger. Review the specifics (commands, config) against your code before committing. -->

# media-cataloger

AI-powered cataloging for photos and video. Point it at a media library and it auto-tags, writes natural-language descriptions, and segments clips — so creative assets become searchable instead of sitting in an unlabeled folder.

## Why

Creative workflows drown in un-tagged media. Manually labeling thousands of photos and clips is the kind of work that should be handed to a model. media-cataloger does the first pass automatically and leaves you to refine.

## What it does

- **Auto-tagging** — generates descriptive tags per asset.
- **Descriptions** — writes a short natural-language caption for each item.
- **Segmentation** — breaks video into meaningful segments for easier review and reuse.
- **Creative-workflow-oriented** — output is structured for search and downstream tooling.

See [`SPEC.md`](./SPEC.md) for the full design.

## Status

Early build / proof of concept. Expect rough edges.

## Getting started

```bash
npm install
# configure your AI provider credentials (see SPEC.md / .env)
npm run start
```

## Stack

TypeScript · Node.

## License

TBD — add a `LICENSE` file if you plan to share it.
