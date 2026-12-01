import { verifySession } from "@tally/server/auth";
import { defineMiddleware } from "astro:middleware";
import { runtime } from "./lib/runtime";

const PUBLIC = ["/api/", "/auth/", "/_astro/"];

export const onRequest = defineMiddleware(async ({ request, url, redirect }, next) => {
  if (PUBLIC.some((p) => url.pathname.startsWith(p))) return next();
  if (!(await verifySession(request.headers.get("cookie"), runtime.secret, runtime.allowedAid))) return redirect("/auth/login");
  return next();
});
