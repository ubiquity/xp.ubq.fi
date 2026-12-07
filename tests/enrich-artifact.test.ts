import { expect, spyOn, test } from "bun:test";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  type AggregatedResultEntry,
  getTimeSeriesData,
  transformAggregatedToOrgRepoData,
} from "../src/data-transform.ts";
import { enrichArtifact } from "../tools/enrich-artifact.ts";
import { enrichArtifactFile } from "../tools/enrich-artifact-file.ts";

const issueUrl = "https://github.com/acme/widgets/issues/7";
const pullUrl = "https://github.com/other/library/pull/12";
const activity = (id: number, node_id: string, html_url: string, day: number) => ({
  id,
  node_id,
  html_url,
  created_at: `2025-01-${String(day).padStart(2, "0")}T00:00:00Z`,
});

function fixture() {
  const issue = { ...activity(100, "issue-node", issueUrl, 1), closed_at: "2025-01-10T00:00:00Z" };
  const pull = {
    ...activity(312, "pull-node", pullUrl, 3),
    closed_at: "2025-01-09T00:00:00Z",
    merged_at: "2025-01-08T00:00:00Z",
  };
  const review = {
    id: 205,
    node_id: "review-node",
    html_url: `${pullUrl}#pullrequestreview-205`,
    submitted_at: "2025-01-06T00:00:00Z",
  };
  // Historical artifacts have XP data but lack event metadata; the URLs may all point to the parent.
  const data = [{
    org: "acme",
    repo: "widgets",
    issueId: "7",
    metadata: {
      alice: {
        userId: 1,
        total: 24,
        task: { reward: 8, multiplier: 1 },
        comments: [
          { id: 100, commentType: "ISSUE_SPECIFICATION" },
          { id: 201, commentType: "ISSUE_AUTHOR" },
          { id: 112, commentType: "PULL_SPECIFICATION" },
          { id: 203, commentType: "PULL_AUTHOR" },
          { id: 204, commentType: "PULL_REVIEWER" },
          { id: 205, commentType: "PULL_REVIEWER" },
        ].map((comment) => ({ url: issueUrl, content: "contribution", score: { reward: 2 }, ...comment })),
        reviewRewards: [{
          url: issueUrl,
          reviews: [{ reviewId: 205, effect: { addition: 10, deletion: 3 }, reward: 4, priority: 1 }],
        }],
        evaluationCommentHtml: null,
      },
    },
  }] as unknown as AggregatedResultEntry[];
  const routes = new Map<string, { data: unknown; next?: string; status?: number }>([
    ["/repos/acme/widgets/issues/7", { data: issue }],
    ["/repos/acme/widgets/issues/7/timeline?per_page=100", {
      data: [
        { event: "cross-referenced", source: { issue: { html_url: pullUrl, pull_request: { html_url: pullUrl } } } },
      ],
    }],
    ["/repos/acme/widgets/issues/7/comments?per_page=100", {
      data: [],
      next: "https://api.github.com/repos/acme/widgets/issues/7/comments?per_page=100&page=2",
    }],
    ["/repos/acme/widgets/issues/7/comments?per_page=100&page=2", {
      data: [activity(201, "issue-comment-node", `${issueUrl}#issuecomment-201`, 2)],
    }],
    ["/repos/other/library/issues/12", {
      data: {
        ...activity(112, "issue-pr-node", pullUrl, 3),
        pull_request: { html_url: pullUrl },
      },
    }],
    ["/repos/other/library/pulls/12", { data: pull }],
    ["/repos/other/library/issues/12/comments?per_page=100", {
      data: [activity(203, "pull-comment-node", `${pullUrl}#issuecomment-203`, 4)],
    }],
    ["/repos/other/library/pulls/12/comments?per_page=100", {
      data: [activity(204, "inline-comment-node", `${pullUrl}#discussion_r204`, 5)],
    }],
    ["/repos/other/library/pulls/12/reviews?per_page=100", { data: [review] }],
  ]);
  const calls: string[] = [];
  const fetcher = ((input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
    expect(url.origin).toBe("https://api.github.com");
    expect(new Headers(init?.headers).get("Authorization")).toBe("Bearer build-token");
    const path = url.pathname + url.search;
    calls.push(path);
    const response = routes.get(path);
    if (!response) throw new Error(`Unexpected request: ${path}`);
    return Promise.resolve(
      new Response(JSON.stringify(response.data), {
        status: response.status ?? 200,
        headers: response.next ? { Link: `<${response.next}>; rel="next"` } : {},
      }),
    );
  }) as typeof fetch;
  return { data, routes, calls, fetcher };
}

test("enriches every XP event and retains precise metadata through the IndexedDB JSON/timeline path", async () => {
  const { data, calls, fetcher } = fixture();
  const original = JSON.stringify(data);
  const enriched = await enrichArtifact(data, { token: "build-token", fetch: fetcher });
  const alice = enriched[0].metadata.alice;
  expect(alice.task).toEqual({
    reward: 8,
    multiplier: 1,
    timestamp: "2025-01-10T00:00:00Z",
    node_id: "issue-node",
    url: issueUrl,
  });
  expect(alice.comments.map((comment) => [comment.node_id, comment.url])).toEqual([
    ["issue-node", issueUrl],
    ["issue-comment-node", `${issueUrl}#issuecomment-201`],
    ["pull-node", pullUrl],
    ["pull-comment-node", `${pullUrl}#issuecomment-203`],
    ["inline-comment-node", `${pullUrl}#discussion_r204`],
    ["review-node", `${pullUrl}#pullrequestreview-205`],
  ]);
  expect(alice.reviewRewards![0].reviews[0]).toEqual({
    reviewId: 205,
    effect: { addition: 10, deletion: 3 },
    reward: 4,
    priority: 1,
    timestamp: "2025-01-06T00:00:00Z",
    node_id: "review-node",
    url: `${pullUrl}#pullrequestreview-205`,
  });
  expect(alice.total).toBe(24);
  expect(JSON.stringify(data)).toBe(original);
  expect(JSON.stringify(enriched)).not.toContain("build-token");
  expect(calls.length).toBe(new Set(calls).size);

  const transformed = transformAggregatedToOrgRepoData(enriched, "run");
  const cached = new Blob([JSON.stringify(transformed.run)]);
  const requestCount = calls.length;
  const stored = JSON.parse(await cached.text());
  const runtimeFetch = spyOn(globalThis, "fetch").mockImplementation(() => {
    throw new Error("Timeline must not fetch per-event metadata");
  });
  let series;
  try {
    series = getTimeSeriesData(stored)[0].series;
    expect(runtimeFetch).not.toHaveBeenCalled();
  } finally {
    runtimeFetch.mockRestore();
  }
  expect(calls.length).toBe(requestCount);
  expect(series).toHaveLength(8);
  expect(series.reduce((total, event) => total + event.xp, 0)).toBe(alice.total);
  expect(series.every((event) => event.node_id && event.url && Number.isFinite(Date.parse(event.time)))).toBe(true);
  expect(series.find((event) => event.eventType === "REVIEW_REWARD")).toMatchObject({
    time: "2025-01-06T00:00:00Z",
    node_id: "review-node",
    url: `${pullUrl}#pullrequestreview-205`,
  });
  expect(series.at(-1)).toMatchObject({ eventType: "task", node_id: "issue-node", url: issueUrl });
});

test("caches paginated GitHub resources across repeated entries", async () => {
  const { data, calls, fetcher } = fixture();
  await enrichArtifact([...data, ...structuredClone(data)], { token: "build-token", fetch: fetcher });
  expect(calls.length).toBe(9);
  expect(calls.length).toBe(new Set(calls).size);
});

test("also resolves linked PR activity from existing event URLs without timeline references", async () => {
  const { data, routes, fetcher } = fixture();
  routes.get("/repos/acme/widgets/issues/7/timeline?per_page=100")!.data = [];
  data[0].metadata.alice.reviewRewards![0].url = "https://api.github.com/repos/other/library/pulls/12";
  const enriched = await enrichArtifact(data, { token: "build-token", fetch: fetcher });
  expect(enriched[0].metadata.alice.comments[4].url).toBe(`${pullUrl}#discussion_r204`);
});

test("uses the PullRequest node and merge time for a PR task", async () => {
  const { data, fetcher } = fixture();
  data[0].org = "other";
  data[0].repo = "library";
  data[0].issueId = "12";
  data[0].metadata.alice.comments = [];
  data[0].metadata.alice.reviewRewards = [];
  const enriched = await enrichArtifact(data, { token: "build-token", fetch: fetcher });
  expect(enriched[0].metadata.alice.task).toMatchObject({
    timestamp: "2025-01-08T00:00:00Z",
    node_id: "pull-node",
    url: pullUrl,
  });
});

test("does not approximate legacy review timestamps from task or comment times", () => {
  const { data } = fixture();
  data[0].metadata.alice.task!.timestamp = "2025-01-10T00:00:00Z";
  data[0].metadata.alice.comments = [];
  const series = getTimeSeriesData(transformAggregatedToOrgRepoData(data, "run").run)[0].series;
  expect(series.map((event) => event.eventType)).toEqual(["task"]);
});

test("fails closed for missing resources, missing timestamps, and API failures", async () => {
  for (
    const failure of ["comment", "review", "timestamp", "comment-time", "review-time", "node", "url", "403", "404"]
  ) {
    const { data, routes, fetcher } = fixture();
    if (failure === "comment") data[0].metadata.alice.comments[1].id = 999;
    if (failure === "review") data[0].metadata.alice.reviewRewards![0].reviews[0].reviewId = 999;
    if (failure === "timestamp") {
      (routes.get("/repos/acme/widgets/issues/7")!.data as Record<string, unknown>)
        .closed_at = null;
    }
    if (failure === "comment-time") {
      (routes.get("/repos/acme/widgets/issues/7/comments?per_page=100&page=2")!.data as Record<string, unknown>[])[0]
        .created_at = "invalid";
    }
    if (failure === "review-time") {
      (routes.get("/repos/other/library/pulls/12/reviews?per_page=100")!.data as Record<string, unknown>[])[0]
        .submitted_at = null;
    }
    if (failure === "node") (routes.get("/repos/acme/widgets/issues/7")!.data as Record<string, unknown>).node_id = "";
    if (failure === "url") (routes.get("/repos/acme/widgets/issues/7")!.data as Record<string, unknown>).html_url = "";
    if (failure === "403" || failure === "404") routes.get("/repos/acme/widgets/issues/7")!.status = Number(failure);
    await expect(enrichArtifact(data, { token: "build-token", fetch: fetcher })).rejects.toThrow();
  }
});

test("rejects missing credentials, invalid input, and off-origin pagination without fetching it", async () => {
  const { data, routes, fetcher, calls } = fixture();
  await expect(enrichArtifact(data, { token: "", fetch: fetcher })).rejects.toThrow("GITHUB_TOKEN");
  await expect(enrichArtifact({} as AggregatedResultEntry[], { token: "build-token", fetch: fetcher })).rejects.toThrow(
    "array",
  );
  expect(calls).toHaveLength(0);
  routes.get("/repos/acme/widgets/issues/7/comments?per_page=100")!.next = "https://example.com/next";
  await expect(enrichArtifact(data, { token: "build-token", fetch: fetcher })).rejects.toThrow("origin");
});

test("file command writes enriched JSON only after success and preserves files on enrichment failure", async () => {
  const { data, fetcher } = fixture();
  const directory = await mkdtemp(join(process.cwd(), ".artifact-enrichment-test-"));
  const input = join(directory, "aggregated_results.json");
  const output = join(directory, "enriched.json");
  const original = JSON.stringify(data);
  try {
    await writeFile(input, original);
    await writeFile(output, "previous output");
    data[0].metadata.alice.comments[1].id = 999;
    await writeFile(input, JSON.stringify(data));
    const invalid = await readFile(input, "utf8");
    await expect(enrichArtifactFile([input], "build-token", fetcher)).rejects.toThrow("999");
    expect(await readFile(input, "utf8")).toBe(invalid);
    await expect(enrichArtifactFile([input, output], "build-token", fetcher)).rejects.toThrow("999");
    expect(await readFile(output, "utf8")).toBe("previous output");
    await writeFile(input, original);
    await enrichArtifactFile([input, output], "build-token", fetcher);
    expect(await readFile(input, "utf8")).toBe(original);
    expect(JSON.parse(await readFile(output, "utf8"))[0].metadata.alice.comments[1].node_id).toBe("issue-comment-node");
    await enrichArtifactFile([input], "build-token", fetcher);
    expect(JSON.parse(await readFile(input, "utf8"))[0].metadata.alice.task.node_id).toBe("issue-node");
    await expect(enrichArtifactFile([], "build-token", fetcher)).rejects.toThrow("Usage");
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
