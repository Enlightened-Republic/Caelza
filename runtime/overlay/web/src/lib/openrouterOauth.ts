// Browser side of OpenRouter PKCE: start login, finish the callback, save the key.
import { giveBrain } from "@/lib/brain";
import { KEY_ALIAS } from "@/pages/setup/setup.logic";
import { defaultModel, modelRows, providerById, type Catalog } from "@/pages/setup/setup.logic";
import catalogJson from "@/pages/setup/models.json";
import {
  OPENROUTER_KEYS,
  VERIFIER_KEY,
  authUrl,
  callbackCode,
  randomVerifier,
  s256Challenge,
} from "@/lib/openrouterOauth.logic";

const catalog = catalogJson as unknown as Catalog;

function store(): Storage | null {
  try {
    return sessionStorage;
  } catch {
    return null;
  }
}

export async function startOpenRouterLogin(callbackUrl: string): Promise<void> {
  const verifier = randomVerifier((n) => {
    const bytes = new Uint8Array(n);
    crypto.getRandomValues(bytes);
    return bytes;
  });
  store()?.setItem(VERIFIER_KEY, verifier);
  const challenge = await s256Challenge(verifier, (data) => crypto.subtle.digest("SHA-256", data));
  window.location.assign(authUrl({ callbackUrl, challenge }));
}

export async function finishOpenRouterLogin(search: string): Promise<string | null> {
  const code = callbackCode(search);
  const verifier = store()?.getItem(VERIFIER_KEY) ?? "";
  if (!code || !verifier) return null;
  store()?.removeItem(VERIFIER_KEY);
  const res = await fetch(OPENROUTER_KEYS, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ code, code_verifier: verifier, code_challenge_method: "S256" }),
  });
  if (!res.ok) throw new Error("OpenRouter didn't hand over a key. Try Connect OpenRouter again.");
  const body = (await res.json()) as { key?: unknown };
  return typeof body.key === "string" && body.key.trim() !== "" ? body.key.trim() : null;
}

export async function saveOpenRouterKey(agent: string, key: string): Promise<void> {
  const rows = modelRows(providerById(catalog, "openrouter"), null);
  const model = defaultModel(rows) || "openai/gpt-6-luna";
  await giveBrain(agent, "key", { provider_type: "openrouter", alias: KEY_ALIAS, model, fields: { api_key: key } });
}
