# GitHub Artifacts Viewer

A minimal frontend application to download, unzip, and display GitHub artifacts directly in the browser using WASM.

## Features

- Download GitHub artifacts directly in the browser
- Process ZIP files using WebAssembly
- Store and view results using IndexedDB
- Minimal UI without frameworks

## Development

This project uses Bun and TypeScript for development.

### Setup

1. Clone the repository
2. Install dependencies with `bun install`
3. Copy `.env.example` to `.env` and fill in your GitHub details

### Development Commands

- `bun run dev`: Start development environment with auto-restart (recommended)
- `bun run build`: Build for production
- `bun run start`: Start server without watching

### Architecture

- **Frontend**: Plain HTML, CSS, and TypeScript
- **Backend**: Minimal Bun server in development, Deno Deploy for production
- **WASM**: Rust-based ZIP processing for browser

## Build-time XP artifact enrichment

The artifact producer (for example, `text-conversation-rewards`) must enrich
`aggregated_results.json` **after aggregation and before creating/uploading
`final-aggregated-results.zip`**. The frontend build does not produce this artifact;
run this command in the producing pipeline with a server-side `GITHUB_TOKEN` that
can read the source issues and pull requests:

```sh
bun run enrich-artifact path/to/aggregated_results.json
# Or leave the original untouched and write to a staging file:
bun run enrich-artifact path/to/aggregated_results.json path/to/staging/aggregated_results.json
```

The command preserves XP scores and adds `timestamp`, `node_id`, and the precise
GitHub HTML `url` to each task, comment (including issue/PR bodies, conversation
comments, inline review comments, and review bodies), and individual review reward.
Task timestamps are the issue/PR completion time (merge time for merged PRs),
comments use creation time, and reviews use submission time. Linked PR contexts
are discovered from comment/review URLs and issue timeline cross-references,
including cross-repository PRs when legacy artifacts only link to the parent issue.
Requests are cached across entries and paginated at build time.

Missing/deleted resources, inaccessible repositories, API/rate-limit errors, or
missing timestamps fail the command with a nonzero exit status **before writing
output**. Keep this step required before packaging/uploading; do not publish an
unenriched artifact after a failure. Open tasks without a completion timestamp
cannot be enriched as completed task events. Keep the token in the producing
pipeline's environment, never in artifacts or frontend build definitions.

The browser stores the enriched fields unchanged in IndexedDB and builds the
timeline without per-event GitHub requests. Legacy comments/tasks with valid
timestamps still work; review rewards without their own timestamps are skipped
rather than assigned an unrelated task/comment time. Regenerate legacy artifacts
to obtain complete timelines.

## Deployment

The project is designed to be deployed to Deno Deploy:

1. Build the project: `bun run build`
2. Push the `deno/artifact-proxy.ts` file to Deno Deploy
3. Set the required environment variables in the Deno Deploy dashboard

## Environment Variables

- `GITHUB_TOKEN`: GitHub token with artifacts access
- `ORG`: GitHub organization name
- `REPO`: GitHub repository name
- `DEBUG`: Set to "true" to enable verbose logging (optional)

## Server Auto-Restart

The development server will automatically restart when any server-related file changes, providing:

- Real-time feedback for server changes
- Automatic browser refresh for frontend changes
- Colorized logging for easier debugging
