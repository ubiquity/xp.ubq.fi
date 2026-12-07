export function createGitHubArtifactClient(token: string, fetcher: typeof fetch = fetch) {
  if (!token.trim()) throw new Error("GITHUB_TOKEN is required for artifact enrichment");

  const cache = new Map<string, Promise<{ data: unknown; next?: string }>>();
  const request = (path: string) => {
    const url = new URL(path, "https://api.github.com");
    if (url.origin !== "https://api.github.com") throw new Error("Unexpected GitHub API origin");
    const key = url.href;
    if (!cache.has(key)) {
      cache.set(
        key,
        (async () => {
          const response = await fetcher(key, {
            headers: {
              Accept: "application/vnd.github+json",
              Authorization: `Bearer ${token}`,
              "X-GitHub-Api-Version": "2022-11-28",
              "User-Agent": "xp-artifact-enrichment",
            },
            redirect: "error",
          });
          if (!response.ok) {
            throw new Error(`GitHub artifact enrichment failed: ${response.status} ${url.pathname}`);
          }
          return {
            data: await response.json() as unknown,
            next: response.headers.get("link")?.match(/<([^>]+)>;\s*rel="next"/)?.[1],
          };
        })(),
      );
    }
    return cache.get(key)!;
  };

  return {
    async get<T>(path: string): Promise<T> {
      return (await request(path)).data as T;
    },
    async list<T>(path: string): Promise<T[]> {
      const items: T[] = [];
      const visited = new Set<string>();
      let next: string | undefined = `${path}?per_page=100`;
      while (next) {
        if (visited.has(next)) throw new Error(`Repeated GitHub pagination link: ${path}`);
        visited.add(next);
        const page = await request(next);
        if (!Array.isArray(page.data)) throw new Error(`Invalid GitHub list response: ${path}`);
        items.push(...page.data as T[]);
        next = page.next;
      }
      return items;
    },
  };
}

export type GitHubArtifactClient = ReturnType<typeof createGitHubArtifactClient>;
