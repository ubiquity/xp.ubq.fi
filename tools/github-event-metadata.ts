import type { XPEventMetadata } from "../src/data-transform.ts";

export type GitHubActivity = {
  id: number;
  node_id: string;
  html_url: string;
  created_at?: string;
  submitted_at?: string | null;
  closed_at?: string | null;
  merged_at?: string | null;
  pull_request?: unknown;
};

export function githubEventMetadata(
  activity: GitHubActivity,
  timestamp: string | null | undefined,
): XPEventMetadata {
  if (
    typeof timestamp !== "string" || !Number.isFinite(Date.parse(timestamp)) ||
    typeof activity.node_id !== "string" || !activity.node_id.trim() ||
    typeof activity.html_url !== "string" || !activity.html_url.startsWith("https://github.com/")
  ) {
    throw new Error(`Missing GitHub XP event metadata for resource ${activity.id}`);
  }
  return { timestamp, node_id: activity.node_id, url: activity.html_url };
}
