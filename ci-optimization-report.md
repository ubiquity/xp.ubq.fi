# CI optimization report

## Checklist

- [x] Read repository guidance, inventory workflows, and collect public job timings.
- [ ] Establish the locally runnable verification commands.
- [ ] Add an always-reported, path-gated PR workflow.
- [ ] Limit automatic deploys to deploy-relevant changes and bound runner time.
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
