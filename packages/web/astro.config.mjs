import node from "@astrojs/node";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "astro/config";

/** Component gallery at /__ui, dev server only (file routes cannot start with "_"). */
const devUi = {
  name: "tally:dev-ui",
  hooks: {
    "astro:config:setup": ({ command, injectRoute }) => {
      if (command === "dev") injectRoute({ pattern: "/__ui", entrypoint: "./src/dev/ui.astro" });
    },
  },
};

export default defineConfig({
  output: "server",
  adapter: node({ mode: "standalone" }),
  integrations: [devUi],
  devToolbar: { enabled: false },
  // Forms rely on SameSite=Lax session cookies; /auth and /api/ingest are hit by non-browser clients.
  security: { checkOrigin: false },
  vite: { plugins: [tailwindcss()] },
});
