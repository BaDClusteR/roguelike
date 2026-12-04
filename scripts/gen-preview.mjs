import { writeFile } from "node:fs/promises";
import { createServer } from "vite";

const [generator, seed, destination = "gen-preview.txt", floor = "1", ...extra] = process.argv
  .slice(2)
  .filter((arg) => arg !== "--zones");
const overlay = process.argv.includes("--zones");
if (!generator || !seed || extra.length || !/^\d+$/u.test(floor)) {
  console.error(
    "Usage: npm run gen:preview -- <maze|sewer|lab|ship> <seed> [file] [floor] [--zones]",
  );
  process.exitCode = 1;
} else {
  const server = await createServer({
    appType: "custom",
    cacheDir: "node_modules/.cache/rl-generator-preview",
    configFile: false,
    server: { middlewareMode: true, ws: false, watch: null },
  });
  try {
    const { renderGeneratorPreview } = await server.ssrLoadModule("/src/app/generator-preview.ts");
    await writeFile(
      destination,
      renderGeneratorPreview(generator, seed, Number(floor), overlay),
      "utf8",
    );
    console.log(destination);
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  } finally {
    await server.close();
  }
}
