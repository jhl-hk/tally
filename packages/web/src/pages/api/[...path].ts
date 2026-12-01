import type { APIRoute } from "astro";
import { runtime } from "../../lib/runtime";

export const ALL: APIRoute = ({ request }) => runtime.hono.fetch(request);
