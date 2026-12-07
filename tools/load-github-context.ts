import type { GitHubArtifactClient } from "./github-artifact-client.ts";
import type { GitHubActivity } from "./github-event-metadata.ts";
import { githubContextUrl } from "./github-context-url.ts";

/** The URL is a canonical conversation URL returned by githubContextUrl. */
export async function loadGitHubContext(url: string, client: GitHubArtifactClient) {
  const [owner, repo, , number] = new URL(url).pathname.slice(1).split("/");
  const base = `/repos/${owner}/${repo}`;
  const issue = await client.get<GitHubActivity>(`${base}/issues/${number}`);
  // Resolve PR bodies through the pulls endpoint to retain the actual PullRequest identity.
  const root = issue.pull_request ? await client.get<GitHubActivity>(`${base}/pulls/${number}`) : issue;
  const reviews = () =>
    issue.pull_request
      ? client.list<GitHubActivity>(`${base}/pulls/${number}/reviews`)
      : Promise.resolve([] as GitHubActivity[]);

  return {
    root,
    rootIds: new Set([issue.id, root.id]),
    reviews,
    async linkedContextUrls(): Promise<string[]> {
      if (issue.pull_request) return [];
      const timeline = await client.list<{
        source?: { issue?: { html_url?: string; pull_request?: { html_url?: string } } };
      }>(`${base}/issues/${number}/timeline`);
      return timeline.flatMap((event) => {
        const linked = event.source?.issue;
        const url = linked?.pull_request?.html_url ?? linked?.html_url;
        const context = url && (linked?.pull_request || /\/pull\/\d+/.test(url)) && githubContextUrl(url);
        return context ? [context] : [];
      });
    },
    async comments() {
      const pages = await Promise.all([
        client.list<GitHubActivity>(`${base}/issues/${number}/comments`),
        ...(issue.pull_request
          ? [
            client.list<GitHubActivity>(`${base}/pulls/${number}/comments`),
            reviews(),
          ]
          : []),
      ]);
      return pages.flat();
    },
  };
}
