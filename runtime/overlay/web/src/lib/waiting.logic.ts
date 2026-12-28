// While a reply has not started: what the chat says instead of three dots that look frozen.
// A phone's own model reads the whole prompt on its CPU before the first word, which can take
// a minute the first time; the chat counts the seconds, says why, and after a while offers the
// way to faster answers. The words are here, pure and tested (activeChat.logic.test.ts runs
// waiting.logic.test.ts); components/Waiting.tsx draws them, AgentChat shows it (patch 0047).

/** A model that runs on this device: a GGUF (llama.cpp, a quant suffix such as `-Q4_0`) or an Ollama tag. */
export function isLocalModel(model: string | null | undefined): boolean {
  const m = (model ?? "").trim();
  if (!m) return false;
  return /(^|[-_.])(I?Q[1-8](_[0-9A-Z]+)*|F16|BF16)(\.gguf)?$/i.test(m) || /^[a-z0-9.-]+:[0-9.]+[bm]?$/i.test(m);
}

/** DeepSeek R1 and its kin write a think block first. */
export function isThinker(model: string | null | undefined): boolean {
  return /deepseek-r1|(^|[-_])r1([-_:]|$)|qwq/i.test(model ?? "");
}

/** `0:07`, `1:30`. */
export function clock(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

export interface Waiting {
  /** The line beside the dots; null for the first moments, when the dots say enough. */
  line: string | null;
  /** Why it takes this long, for a model on this device. */
  why: string | null;
  /** The way to faster answers, once the wait is long. */
  faster: string | null;
}

/** Seconds before the line, the why, and the way to faster answers show. */
export const SHOW_LINE_S = 3;
export const SHOW_WHY_S = 12;
export const SHOW_FASTER_S = 30;

export function waiting(elapsedS: number, model: string | null | undefined, name: string): Waiting {
  const local = isLocalModel(model);
  const who = name.trim() || "Your agent";
  const line = elapsedS >= SHOW_LINE_S ? `${who} is thinking… ${clock(elapsedS)}` : null;
  const why =
    local && elapsedS >= SHOW_WHY_S
      ? isThinker(model)
        ? "The model on this device thinks before it answers, so this takes a while. Stop is always there."
        : "The model on this device is reading who it is first. The first reply is the slow one; the next ones come in seconds."
      : null;
  const faster =
    local && elapsedS >= SHOW_FASTER_S
      ? "Want faster answers? Give it a provider key: on a phone, open the Caelza app, Set up your agent, Bring your own key; on a computer, Advanced setup on the Setup page."
      : null;
  return { line, why, faster };
}
