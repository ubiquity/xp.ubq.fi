/** Normalize conversation URLs, including precise comment/review links, for caching. */
export function githubContextUrl(value: string): string | undefined {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return undefined;
  }
  if (url.protocol !== "https:" || url.username || url.password || url.port) return undefined;
  const path = url.hostname === "github.com"
    ? url.pathname
    : url.hostname === "api.github.com"
    ? url.pathname.replace(/^\/repos\//, "/")
    : "";
  const match = path.match(/^\/([\w.-]+)\/([\w.-]+)\/(?:issues|pull|pulls)\/([1-9]\d*)(?:\/.*)?$/);
  if (!match) return undefined;
  return `https://github.com/${match[1]}/${match[2]}/issues/${match[3]}`.toLowerCase();
}
