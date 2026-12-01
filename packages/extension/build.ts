import pkg from "./package.json" with { type: "json" };

const result = await Bun.build({
  entrypoints: [`${import.meta.dir}/src/index.ts`],
  outdir: `${import.meta.dir}/dist`,
  naming: "tally.js",
  target: "bun",
  format: "esm",
  define: { __TALLY_VERSION__: JSON.stringify(pkg.version) },
});
if (!result.success) {
  for (const log of result.logs) console.error(log);
  process.exit(1);
}
console.log(`built ${result.outputs[0]?.path}`);
