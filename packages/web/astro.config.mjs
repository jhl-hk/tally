import node from "@astrojs/node";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "astro/config";

export default defineConfig({
  output: "server",
  adapter: node({ mode: "standalone" }),
  // Forms rely on SameSite=Lax session cookies; /auth and /api/ingest are hit by non-browser clients.
  security: { checkOrigin: false },
  vite: { plugins: [tailwindcss()] },
});
