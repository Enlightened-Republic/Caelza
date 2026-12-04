// Cloudflare Workers entry (wrangler.toml points here); keys come from the Worker's secrets.
import { handle } from "./lib/relay.mjs";

export default {
  fetch(request, env) {
    return handle(request, env);
  },
};
