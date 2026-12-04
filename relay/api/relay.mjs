// Vercel entry: every path is rewritten here (vercel.json); lib/relay.mjs does the work.
import { handle } from "../lib/relay.mjs";

const run = (request) => handle(request, process.env);

export const GET = run;
export const POST = run;
export const OPTIONS = run;
