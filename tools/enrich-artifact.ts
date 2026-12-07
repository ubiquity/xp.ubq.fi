import type { AggregatedResultEntry } from "../src/data-transform.ts";
import { createGitHubArtifactClient } from "./github-artifact-client.ts";
import { githubContextUrl } from "./github-context-url.ts";
import { type GitHubActivity, githubEventMetadata } from "./github-event-metadata.ts";
import { loadGitHubContext } from "./load-github-context.ts";

/** Run in the artifact producer before packaging aggregated_results.json, never in the browser. */
export async function enrichArtifact(
  data: AggregatedResultEntry[],
  options: { token: string; fetch?: typeof fetch },
): Promise<AggregatedResultEntry[]> {
  if (!Array.isArray(data)) throw new Error("aggregated_results.json must contain an array");
  const client = createGitHubArtifactClient(options.token, options.fetch);
  const contextCache = new Map<string, ReturnType<typeof loadGitHubContext>>();
  const result = structuredClone(data);

  for (const entry of result) {
    if (
      !entry || typeof entry.org !== "string" || typeof entry.repo !== "string" ||
      typeof entry.issueId !== "string" || !/^[1-9]\d*$/.test(entry.issueId) ||
      !entry.metadata || typeof entry.metadata !== "object" || Array.isArray(entry.metadata)
    ) {
      throw new Error("Invalid aggregated artifact entry");
    }
    const parentUrl = githubContextUrl(`https://github.com/${entry.org}/${entry.repo}/issues/${entry.issueId}`);
    if (!parentUrl) throw new Error("Invalid artifact repository or issue number");
    const contextUrls = new Set([parentUrl]);
    const contributors = Object.values(entry.metadata);
    for (const analytics of contributors) {
      if (!analytics || typeof analytics !== "object") throw new Error(`Invalid contributor in ${parentUrl}`);
      const urls = [
        ...(analytics.comments ?? []).map((comment) => comment.url),
        ...(analytics.reviewRewards ?? []).flatMap((group) => [
          group.url,
          ...group.reviews.map((review) => review.url),
        ]),
      ];
      for (const url of urls) {
        const context = url && githubContextUrl(url);
        if (context) contextUrls.add(context);
      }
    }
    if (!contextCache.has(parentUrl)) contextCache.set(parentUrl, loadGitHubContext(parentUrl, client));
    const parent = await contextCache.get(parentUrl)!;
    // Legacy artifacts may contain only the parent issue URL, even for linked PR activity.
    if (
      contributors.some((analytics) =>
        analytics.comments?.length || analytics.reviewRewards?.some((group) => group.reviews.length)
      )
    ) {
      for (const url of await parent.linkedContextUrls()) contextUrls.add(url);
    }
    const contexts = await Promise.all([...contextUrls].map((url) => {
      if (!contextCache.has(url)) contextCache.set(url, loadGitHubContext(url, client));
      return contextCache.get(url)!;
    }));
    let comments: GitHubActivity[] | undefined;
    let reviews: GitHubActivity[] | undefined;

    for (const analytics of contributors) {
      if (analytics.task) {
        Object.assign(analytics.task, githubEventMetadata(parent.root, parent.root.merged_at ?? parent.root.closed_at));
      }
      for (const comment of analytics.comments ?? []) {
        const roots = contexts.filter((context) => context.rootIds.has(comment.id)).map((context) => context.root);
        let candidates = comment.commentType?.endsWith("_SPECIFICATION") ? roots : [];
        if (!candidates.length) {
          comments ??= (await Promise.all(contexts.map((context) => context.comments()))).flat();
          candidates = comments.filter((resource) => resource.id === comment.id);
          if (!candidates.length) candidates = roots;
        }
        const matches = [...new Map(candidates.map((resource) => [resource.node_id, resource])).values()];
        if (matches.length !== 1) throw new Error(`Cannot uniquely resolve comment ${comment.id} in ${parentUrl}`);
        const resource = matches[0];
        Object.assign(comment, githubEventMetadata(resource, resource.submitted_at ?? resource.created_at));
      }
      for (const group of analytics.reviewRewards ?? []) {
        reviews ??= (await Promise.all(contexts.map((context) => context.reviews()))).flat();
        for (const review of group.reviews) {
          const candidates = reviews.filter((resource) => resource.id === review.reviewId);
          const matches = [...new Map(candidates.map((resource) => [resource.node_id, resource])).values()];
          if (matches.length !== 1) {
            throw new Error(`Cannot uniquely resolve review ${review.reviewId} in ${parentUrl}`);
          }
          Object.assign(review, githubEventMetadata(matches[0], matches[0].submitted_at));
        }
      }
    }
  }
  return result;
}
