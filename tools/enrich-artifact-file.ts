import { readFile, writeFile } from "node:fs/promises";
import { enrichArtifact } from "./enrich-artifact.ts";

export async function enrichArtifactFile(
  args: string[],
  token = process.env.GITHUB_TOKEN ?? "",
  fetcher: typeof fetch = fetch,
): Promise<void> {
  if (args.length < 1 || args.length > 2) {
    throw new Error("Usage: bun run enrich-artifact <aggregated_results.json> [output.json]");
  }
  const [input, output = input] = args;
  const enriched = await enrichArtifact(JSON.parse(await readFile(input, "utf8")), { token, fetch: fetcher });
  // Do not touch the input/output if any event failed enrichment.
  await writeFile(output, `${JSON.stringify(enriched, null, 2)}\n`);
}

if (import.meta.main) {
  try {
    await enrichArtifactFile(process.argv.slice(2));
  } catch (error) {
    console.error(error instanceof Error ? error.message : "Artifact enrichment failed");
    process.exitCode = 1;
  }
}
