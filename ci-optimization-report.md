# CI optimization report

## Checklist

- [x] Read repository guidance, inventory workflows, and collect public job timings.
- [x] Establish the locally runnable verification commands.
- [x] Add an always-reported, path-gated PR workflow.
- [x] Limit automatic deploys to deploy-relevant changes and bound runner time.
- [ ] Validate workflow syntax, gating, and verification locally.
- [ ] Record the savings estimate and owner follow-up.

## Baseline inventory

The starting revision is `b78c352` on `development`. There is no `AGENTS.md` in the checkout or its parent. The README and development docs describe Bun builds and tests, and their deployment notes predate the Cloudflare workflow. There are no local composite actions.

| Workflow | Triggers | Jobs and verification | Rough runner time |
| --- | --- | --- | --- |
| `cloudflare-deploy.yml` (tracked on `development`) | Push to `development`, including docs-only pushes. Manual dispatch. | `deploy` on `ubuntu-latest` installs Bun and Deno dependencies. With the existing Cloudflare credential condition satisfied, it runs `deno task build`, assembles assets with `tools/build-assets.ts`, and runs Wrangler deploy. | Both public samples used 13 seconds of runner time, about 0.22 runner-minutes each. One stopped at the Wrangler step with a failure and the other skipped build and upload. A successful publishing time is unavailable. |
| `ci.yml` (public PR history only) | Pull requests and pushes to `development`, based on the workflow at the public run's head. | `check` on `ubuntu-latest` runs `bun install --frozen-lockfile` and calls `bun run check`. The referenced revision and current `development` both lack that package script. | The only public sample failed in 9 seconds, about 0.15 runner-minutes. There is no successful check timing. |

Unauthenticated `curl` to the public Actions runs endpoint returned HTTP 200 and ten runs. Job and step times came from the public jobs endpoints. [Run list](https://api.github.com/repos/ubiquity/xp.ubq.fi/actions/runs?per_page=30) · [PR check job](https://api.github.com/repos/ubiquity/xp.ubq.fi/actions/runs/44200674405/jobs) · [Deploy jobs](https://api.github.com/repos/ubiquity/xp.ubq.fi/actions/runs/38306120349/jobs) · [Deploy job on the starting revision](https://api.github.com/repos/ubiquity/xp.ubq.fi/actions/runs/38306447283/jobs) · [Historical CI workflow](https://github.com/ubiquity/xp.ubq.fi/blob/5f24f205b523188410fe4a4502c3c5b8d56d3050/.github/workflows/ci.yml)

The manual workflow example `.github/reference-workflows/collect-results.yml` is outside GitHub's workflow directory and has no CI runner cost here. It describes a matrix job to generate reward data and a dependent job to aggregate artifacts and optionally send a notification, both on `ubuntu-latest`. The older Deno Deploy runs in the API belong to a retired workflow.

## Verification available on the starting revision

- `bun install --frozen-lockfile` and the Bun and Deno builds succeeded using Bun 1.4.0 and Deno 2.9.8. A clean checkout also assembled Cloudflare assets and passed a dry run under Wrangler 4.20.3.
- `bun run check` reproduced the missing-script failure. The restored PR job uses the frontend build, Cloudflare asset assembly, and Wrangler dry run as real checks. It verifies that both esbuild bundles exist and are nonempty because the existing build script logs build errors without making them fatal.
- `bun test` ran both existing test files against the starting revision. The download test imports an export removed from `src/download-artifacts.ts`. The live artifact test requires GitHub credentials and an upstream artifact that the public listing did not contain. `bun run tsc --noEmit` also reported pre-existing errors, including missing dependencies, Deno types, and the removed export. None of these commands was running in a tracked workflow. The existing tests and type-check command are preserved. Wiring the full Bun suite into a green PR gate requires fixes outside the permitted CI paths and a working way to supply the live artifact. No affected-test command is used.

## PR and default-branch CI

`CI` starts for pull requests, including drafts, and pushes to `development`. Feature-branch and tag pushes are outside the trigger. The workflow cancels superseded runs for the same PR or branch. The `changes` job always starts and checks the PR head against its merge base, or compares the before and after commits for a push. It ignores changes confined to the root README, Markdown under `docs/`, and this report. Any other path or failed diff causes `check` to run. The diff treats renames as deletion plus addition and handles filenames containing newlines. The stable `check` job reports as skipped when the diff only contains documentation. `check` runs the same full build and deploy dry run on both event types.

`changes` runs on the lightweight `ubuntu-slim` image, which includes Git and Bash. It has a three-minute timeout and fetches full history for the diff. `check` runs on `ubuntu-latest` with a five-minute timeout and a shallow checkout. Both discard checkout credentials. The dependency caches keep downloaded packages keyed by platform, toolchain, and the applicable lockfiles. The install, build, and Wrangler steps run on every eligible job, including cache hits. [GitHub-hosted runner reference](https://docs.github.com/en/actions/reference/runners/github-hosted-runners)

## Deploy

Automatic Cloudflare runs skip pushes confined to the root README, the existing project docs, and this report. The deploy filter enumerates these nine paths so a 300-file GitHub filter window cannot consist entirely of ignored paths on a mixed push. Manual dispatch always remains available. Automatic and manual deploys share a concurrency group that lets the active run finish. GitHub can supersede a pending run in this group. The `deploy` job uses a shallow checkout without persisted credentials, a ten-minute timeout on `ubuntu-latest`, and the same download caches as `check`. The install, build, asset assembly, publishing command, Wrangler version, and credential conditions match the starting workflow.
