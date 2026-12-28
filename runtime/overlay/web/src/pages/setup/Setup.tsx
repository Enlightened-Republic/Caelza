// Making an agent, one screen at a time, in our colours: its name and how it
// acts, its brain, its look, then its home in Ether Hollow. Xanima, its Mind,
// is set up in the background (components/MindKeeper.tsx). The two doors of §3.4 first; behind "bring your own
// key" a wheel of providers, a wheel of that provider's models with our
// picks pinned on top, one box for the key, then "Try it". Behind "free and
// local" the ladder's pick for this device. Everything the owner is not
// asked (risk, runtime, memory, the agent's name) takes a default, and the
// whole thing goes through upstream's /api/quickstart/apply, so the result
// is exactly what the full wizard (still at /quickstart, "Advanced setup")
// would have written. Phone-first: one column, 52 px buttons, 390 px wide.
// When an agent exists already (the phone's app makes `main` before the
// dashboard loads), Setup is "Meet your agent": it names that agent, gives it a
// personality and sends the owner to its look, and never makes a second one;
// another agent only on an explicit "Add another agent", confirmed in the
// dashboard's own dialog (meet.logic.ts). `/setup?meet=<alias>` opens it.
// On a PC the local door goes all the way: the page asks the computer's own
// Ollama what it has (ollama.logic), offers its download page when it is not
// there, pulls the missing model with a progress bar, then applies.
import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { ArrowLeft, Download, Eye, EyeOff, ExternalLink, KeyRound, Plus, Shirt, Sparkles } from "lucide-react";

import {
  getCatalogModels,
  getLook,
  putLook,
  getProp,
  getQuickstartState,
  putProp,
  quickstartApply,
  quickstartFields,
  reloadDaemon,
  type ModelsResponse,
  type QuickstartFieldDescriptor,
  type QuickstartState,
} from "@/lib/api";
import { basePath } from "@/lib/basePath";
import { rememberAgentName } from "@/lib/agentName";
import { askConfirm } from "@/lib/ask";
import { wishForMind } from "@/components/MindKeeper";
import { getWorld } from "@/lib/world";
import { TownSignIn } from "../connect/TownSignIn";
import { settleIn } from "../connect/townMove";
import { PACES, type PaceId } from "../connect/world.logic";
import { getIdentity, getPersonality, putPersonality, setAgentName, setUserFile } from "@/lib/identity";
import { upgradeStarterFiles } from "@/lib/starter";
import { syncMindTraits } from "@/lib/mind";
import { IDENTITY_FILE, NAME_MAX, nameOk, parseName, suggestName, userTemplate } from "@/lib/identity.logic";
import {
  SOUL_FILE,
  VIBES,
  buddyIdentity,
  buddySoul,
  dealVibe,
  isStarterFile,
  oneLine,
  vibeById,
} from "@/lib/buddy.logic";
import { AgentLook, Look, catalog as looksCatalog, rememberLook } from "@/looks/Look";
import { lookInWords, newcomer } from "@/looks/townMenu.logic";
import { defaultLook, normalizeLook } from "@/looks/looks.logic";
import { t } from "@/lib/i18n";
import { Eyebrow, Mark, Wordmark } from "@/components/brand/CaelzaLockup";
import {
  LOCAL_ALIAS,
  RAM_BANDS,
  bandMb,
  guessDefaults,
  localPick,
  nonEmptyFields,
  seedFieldValues,
  stagedLocalProvider,
  type RamBand,
  type Runner,
} from "../quickstart/doors.logic";
import {
  AGENT_NAME,
  agentName,
  defaultModel,
  errorLines,
  extraRequiredFields,
  fill,
  judgeKey,
  keyPageName,
  modelRows,
  providerAlias,
  providerById,
  providerRows,
  secretField,
  stagedKeyProvider,
  submission,
  type Catalog,
  type Screen,
  type StagedProvider,
  type Tag,
} from "./setup.logic";
import { NOT_NOW_KEY, keptKey, mayCreate, meetTarget, needsMeeting, setupMode } from "./meet.logic";
import { keepFocusedFieldInView } from "@/lib/keyboard";
import { giveBrain, shellCanOpenSetup, shellOpenSetup } from "@/lib/brain";
import { brainDoor, type BrainDoor } from "@/lib/brain.logic";
import { keyEcho, keyLabel } from "@/lib/keyboard.logic";
import {
  OLLAMA_DOWNLOAD_PAGE,
  approxGb,
  gbOf,
  listModels,
  missingModels,
  onThisComputer,
  percent,
  pullModel,
  stage,
  type PullEvent,
  type PullStage,
} from "./ollama.logic";
import { WheelPicker } from "./WheelPicker";
import catalogJson from "./models.json";

const catalog = catalogJson as unknown as Catalog;

/** A phone or tablet: a finger, not a mouse (the same test the phone-first stylesheet uses). */
function touchScreen(): boolean {
  try {
    return typeof window !== "undefined" && typeof window.matchMedia === "function" && window.matchMedia("(pointer: coarse)").matches;
  } catch {
    return false;
  }
}

const TAG_KEYS: Record<Tag, string> = {
  best: "setup.tag_best",
  fast: "setup.tag_fast",
  strong: "setup.tag_strong",
  free: "setup.tag_free",
};
const BAND_KEYS: Record<RamBand, string> = {
  small: "quickstart.door_ram_small",
  phone: "quickstart.door_ram_phone",
  medium: "quickstart.door_ram_medium",
  large: "quickstart.door_ram_large",
};
const STAGE_KEYS: Record<PullStage, string> = {
  starting: "setup.ollama_stage_starting",
  downloading: "setup.ollama_stage_downloading",
  checking: "setup.ollama_stage_checking",
  finishing: "setup.ollama_stage_finishing",
  done: "setup.ollama_stage_done",
};

/** What the page knows about the computer's Ollama: not asked yet, asking, nothing at its port, or what it has. */
type OllamaProbe = "idle" | "checking" | "missing" | "ready";

/** One model's download, as the progress bar shows it. */
interface Pull {
  name: string;
  n: number;
  total: number;
  event: PullEvent | null;
}

/** What the daemon would answer before it has: enough for the defaults. */
const EMPTY_STATE = {
  agents: [] as string[],
  default_runtime_profile: null,
  model_provider_types: [] as QuickstartState["model_provider_types"],
  risk_presets: [] as QuickstartState["risk_presets"],
  runtime_presets: [] as QuickstartState["runtime_presets"],
  memory_kinds: [] as string[],
};

interface Done {
  agent: string;
  /** What the agent is called: the name the owner gave it, else its alias. */
  label: string;
  provider?: StagedProvider;
  /** It thinks on this device. */
  local?: boolean;
  /** It lives in the new town. */
  inTown?: boolean;
  /** The device's own first run made the agent and gave it this model; the wizard only named it. */
  adopted?: string;
  /** The agent that was there has no model yet: it was named, and its brain is set up next. */
  noBrain?: boolean;
  /** The agent that was there got a new brain (lib/brain.ts); false when a restart still has to pick it up. */
  rebrained?: { reloaded: boolean };
}

export default function Setup() {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const [state, setState] = useState<QuickstartState | null>(null);
  const [stateFailed, setStateFailed] = useState(false);
  const [screen, setScreen] = useState<Screen>("name");
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState<string[]>([]);
  const [done, setDone] = useState<Done | null>(null);

  // The name: one dealt from the alias, kept or replaced by the owner, written
  // to the agent's IDENTITY.md once the agent exists (the Runtime reads that
  // file into every prompt, so the agent knows its name from its first reply).
  const [deal, setDeal] = useState(0);
  const [agentLabel, setAgentLabel] = useState(() => suggestName(AGENT_NAME));
  const labelOk = nameOk(agentLabel);

  // The personality (the buddy): one dealt, kept or picked with one tap, and a
  // line in the owner's own words if they like. Written with the name into the
  // agent's IDENTITY.md and SOUL.md, with its look in words, so the agent meets
  // its owner as a someone (lib/buddy.logic.ts).
  const [vibeId, setVibeId] = useState(() => dealVibe(AGENT_NAME).id);
  const [ownVibe, setOwnVibe] = useState("");
  /** How much it does by itself in town. */
  const [pace, setPace] = useState<PaceId>("daily");

  // The phone's own first run already made `main` (the app writes it with
  // `caelza config set`, usually with its model); then this wizard is "Meet
  // your agent": it names that agent and shapes it, and never makes a second
  // one beside it. The mode comes from the agents list itself, so a quick tap
  // on Next before the model answers can no longer fall through to a create.
  const mode = setupMode(state?.agents ?? null);
  const target = meetTarget(state?.agents ?? null, params.get("meet"));
  const editing = mode === "edit" && target !== null;
  // "Add another agent": asked and confirmed in the dashboard's own dialog.
  const [addAnother, setAddAnother] = useState({ asked: false, confirmed: false });
  const adding = addAnother.asked && addAnother.confirmed;
  const [adopt, setAdopt] = useState<{ provider: string } | null>(null);
  const [targetName, setTargetName] = useState<string | null>(null);
  useEffect(() => {
    if (!editing || !target) return;
    let cancelled = false;
    getProp(`agents.${target}.model_provider`)
      .then((p) => {
        const provider = typeof p.value === "string" ? p.value.trim() : "";
        if (!cancelled && provider) setAdopt({ provider });
      })
      .catch(() => {
        /* no model yet: it is named first, then its brain */
      });
    // The name it has: kept in the box when the owner gave it one (a rename), a fresh one dealt when it is still its alias.
    getIdentity(target)
      .then((f) => {
        if (cancelled) return;
        const name = parseName(f.content) ?? null;
        setTargetName(name);
        if (name && !needsMeeting(target, name, false)) setAgentLabel(name);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [editing, target]);
  /** The alias the name, the personality and the look go to. */
  const meetAlias = editing && !adding ? target : AGENT_NAME;

  // Change the brain of the agent that is there (`/setup?brain=key|local`, the Simple
  // Dashboard's cards, "Change its brain"): the doors write onto it (lib/brain.ts), never
  // through the wizard, which can only make a second agent.
  const askedDoor = brainDoor(params.get("brain"));
  const [brainAsked, setBrainAsked] = useState(false);
  const rebrain = editing && !adding && (askedDoor !== null || brainAsked);
  const opened = useRef(false);
  useEffect(() => {
    if (opened.current || !editing || askedDoor === null) return;
    opened.current = true;
    setScreen(askedDoor === "key" ? "provider" : "local");
  }, [editing, askedDoor]);

  // Back from the Looks page (`/setup?meet=<alias>&then=town|brain`): go on where the look left off.
  const then = params.get("then");
  const resumed = useRef(false);
  useEffect(() => {
    if (resumed.current || !editing || !target || (then !== "town" && then !== "brain")) return;
    resumed.current = true;
    void Promise.all([getIdentity(target).catch(() => null), getProp(`agents.${target}.model_provider`).catch(() => null)]).then(([identity, brain]) => {
      const label = (identity && parseName(identity.content)) || target;
      const provider = typeof brain?.value === "string" ? brain.value : "";
      setDone({ agent: target, label, noBrain: provider === "", adopted: provider || undefined, local: /^(llamacpp|ollama)\./.test(provider) });
      if (then === "brain" && provider === "") changeBrain();
      else void goHome(target);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editing, target, then]);

  // The key door.
  const [more, setMore] = useState(false);
  const [providerId, setProviderId] = useState(catalog.providers[0]?.id ?? "");
  const [live, setLive] = useState<ModelsResponse | null>(null);
  const [descriptors, setDescriptors] = useState<QuickstartFieldDescriptor[]>([]);
  const [fieldSeed, setFieldSeed] = useState<Record<string, string>>({});
  const [model, setModel] = useState("");
  const [typed, setTyped] = useState(false);
  const [key, setKey] = useState("");
  const [showKey, setShowKey] = useState(false);
  const [extra, setExtra] = useState<Record<string, string>>({});

  // The local door.
  const guess = useMemo(() => {
    if (typeof navigator === "undefined") return guessDefaults("");
    const nav = navigator as Navigator & { deviceMemory?: number };
    return guessDefaults(nav.userAgent, nav.deviceMemory ?? null);
  }, []);
  const [runner, setRunner] = useState<Runner>(guess.runner);
  const [band, setBand] = useState<RamBand>(guess.band);
  const [localSeed, setLocalSeed] = useState<Record<string, string>>({});
  const pick = useMemo(() => localPick(runner, bandMb(band)), [runner, band]);

  // Ollama, asked directly when this page is open on the computer itself.
  const here = useMemo(() => typeof window !== "undefined" && onThisComputer(window.location.hostname), []);
  const [ollama, setOllama] = useState<OllamaProbe>("idle");
  const [pulled, setPulled] = useState<string[]>([]);
  const [probe, setProbe] = useState(0);
  const [pull, setPull] = useState<Pull | null>(null);
  const pullAbort = useRef<AbortController | null>(null);
  const asksOllama = here && runner === "ollama";
  const wanted = useMemo(() => [pick.model], [pick]);
  const missing = useMemo(() => missingModels(pulled, wanted), [pulled, wanted]);
  const missingGb = useMemo(() => approxGb(missing), [missing]);

  useEffect(() => {
    if (!asksOllama || screen !== "local") return;
    let cancelled = false;
    setOllama("checking");
    void listModels().then((names) => {
      if (cancelled) return;
      setPulled(names ?? []);
      setOllama(names === null ? "missing" : "ready");
    });
    return () => {
      cancelled = true;
    };
  }, [asksOllama, screen, probe]);

  // Leaving the page stops a download; Ollama keeps the layers it got and resumes next time.
  useEffect(() => () => pullAbort.current?.abort(), []);

  useEffect(() => {
    let cancelled = false;
    getQuickstartState()
      .then((s) => {
        if (!cancelled) setState(s);
      })
      .catch(() => {
        if (!cancelled) setStateFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // The chosen provider's fields (which one is the key, what else it needs)
  // and its live model list, which needs a key to be live for most providers.
  useEffect(() => {
    if (!providerId) return;
    let cancelled = false;
    setLive(null);
    setTyped(false);
    setExtra({});
    // A key pasted for one provider never rides along to the next one.
    setKey("");
    setShowKey(false);
    void (async () => {
      try {
        const f = await quickstartFields({ section: "model_provider", type_key: providerId });
        if (!cancelled) {
          setDescriptors(f.fields);
          setFieldSeed(seedFieldValues(f.fields));
        }
      } catch {
        if (!cancelled) {
          setDescriptors([]);
          setFieldSeed({});
        }
      }
      try {
        const r = await getCatalogModels(providerId);
        if (!cancelled) setLive(r);
      } catch {
        if (!cancelled) setLive(null);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [providerId]);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const f = await quickstartFields({ section: "model_provider", type_key: runner });
        if (!cancelled) setLocalSeed(seedFieldValues(f.fields));
      } catch {
        if (!cancelled) setLocalSeed({});
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [runner]);

  const provider = providerById(catalog, providerId);
  const providerLabel =
    provider?.label ?? state?.model_provider_types.find((p) => p.kind === providerId)?.display_name ?? providerId;
  const pRows = useMemo(() => providerRows(catalog, state?.model_provider_types ?? null, more), [state, more]);
  const mRows = useMemo(() => modelRows(provider, live?.live ? live.models : null), [provider, live]);

  // The model wheel rests on the pick when the provider changes. The live list
  // lands seconds later (the Runtime asks the provider, then models.dev): it
  // adds rows under the owner's choice without moving the wheel off it.
  useEffect(() => {
    if (typed) return;
    if (model === "" || !mRows.some((r) => r.id === model)) setModel(defaultModel(mRows));
  }, [mRows, typed, model]);

  // A provider the Runtime can list nothing for (no curated picks, an empty or
  // keyless answer) goes straight to the typed box instead of a wheel that
  // says "asking" forever.
  useEffect(() => {
    if (live !== null && mRows.length === 0) setTyped(true);
  }, [live, mRows]);

  // A provider that fell off the wheel (the Runtime does not list it, or "more" closed) gives way to the first row.
  useEffect(() => {
    if (pRows.length && !pRows.some((r) => r.id === providerId)) setProviderId(pRows[0]!.id);
  }, [pRows, providerId]);

  const secret = secretField(descriptors);
  // The daemon names the key's field; when it could not be asked, `api_key`
  // (every curated provider's) so the box still shows and the save decides.
  const secretKey = secret?.key ?? (descriptors.length === 0 ? "api_key" : null);
  const secretLabel = keyLabel(secret?.label, t("setup.key_label"));
  const echo = keyEcho(key);

  // The box being typed in stays in sight when the keyboard comes up, including after the
  // owner went to the browser for a key and came back (the WebView does not scroll to it then).
  useEffect(() => keepFocusedFieldInView(), []);
  const extras = extraRequiredFields(descriptors);
  const verdict = judgeKey(key, provider?.key_prefix ?? "");
  const extrasFilled = extras.every((d) => (extra[d.key] ?? "").trim() !== "");
  const canTry = model.trim() !== "" && (verdict.ok || secretKey === null) && extrasFilled && !busy;
  // `<kind>.<alias>` for every provider the config holds: the next free alias, so a second setup never fails on the first's.
  const aliases = state?.model_providers ?? [];

  // The phone keyboard's Go key (Enter) does what the primary button does.
  const onEnter = (fn: () => void) => (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter") {
      e.preventDefault();
      fn();
    }
  };

  /**
   * The agent's personality files from the pick: IDENTITY.md (name, creature,
   * vibe, traits, quirk, likes, its look in words, its wants) and SOUL.md (who
   * it is, how it talks, its first hello, its look, its inner life). Only over
   * starter files: a soul Cael wrote with the owner, or the agent's own, stays.
   * Then the pick reaches the Mind as the agent's traits (when a Mind is set up
   * here; the Memory page's Turn on memory does it for one set up later).
   */
  const givePersona = async (alias: string, name: string) => {
    const vibe = vibeById(vibeId) ?? dealVibe(alias);
    let look: string | undefined;
    try {
      look = lookInWords(normalizeLook((await getLook(alias)).look, alias, looksCatalog), looksCatalog);
    } catch {
      look = lookInWords(defaultLook(alias, looksCatalog), looksCatalog);
    }
    const persona = { name, vibe, own: oneLine(ownVibe), look };
    const [identity, soul] = await Promise.all([
      getIdentity(alias).catch(() => null),
      getPersonality(alias, SOUL_FILE).catch(() => null),
    ]);
    if (isStarterFile(identity?.content)) await putPersonality(alias, IDENTITY_FILE, buddyIdentity(persona));
    if (isStarterFile(soul?.content)) await putPersonality(alias, SOUL_FILE, buddySoul(persona));
    await syncMindTraits(alias).catch(() => undefined);
  };

  /** The agent that is there gets this brain; nothing else about it changes. */
  const rebrainTo = async (door: BrainDoor, staged: StagedProvider) => {
    if (!target) return;
    setBusy(true);
    setErrors([]);
    try {
      const r = await giveBrain(target, door, staged);
      const label = targetName && !needsMeeting(target, targetName, false) ? targetName : agentLabel.trim() || target;
      setDone({ agent: target, label, provider: staged, local: door === "local", rebrained: { reloaded: r.reloaded } });
      // It was just met here and only lacked a brain: its home is next. Anybody else came to change a brain, and that is done.
      if (done?.noBrain) await goHome(target);
      else setScreen("done");
    } catch (e) {
      setErrors([e instanceof Error ? e.message : String(e)]);
    } finally {
      setBusy(false);
    }
  };

  /** "Change its brain": the doors, for the agent that is there. On the phone app, the app's own setup has the local door (it fetches the model). */
  const changeBrain = () => {
    setBrainAsked(true);
    go("doors");
  };

  const apply = async (staged: StagedProvider, door: BrainDoor = "key") => {
    if (rebrain) {
      await rebrainTo(door, staged);
      return;
    }
    // Never a second agent by itself: with one there, only after "Add another agent" and a yes.
    if (!mayCreate(mode, addAnother) && !(mode === "unknown" && stateFailed)) {
      setErrors(["You already have an agent, so I did not make another one. Press Back to name the one you have."]);
      return;
    }
    setBusy(true);
    setErrors([]);
    try {
      const res = await quickstartApply(submission(state ?? EMPTY_STATE, staged));
      if (res.kind === "errors") {
        setErrors(errorLines(res.errors));
        return;
      }
      const label = agentLabel.trim();
      let named = res.agent.alias;
      if (nameOk(label)) {
        try {
          await setAgentName(res.agent.alias, label);
          rememberAgentName(res.agent.alias, label);
          named = label;
        } catch {
          // The agent is set up either way; the name can be given on the Looks page.
        }
      }
      // Its USER.md, so the Runtime's own template (which names the owner "User") never fills in.
      await setUserFile(res.agent.alias, userTemplate()).catch(() => undefined);
      // A body of its own, the way the town gives a newcomer one; the next screen changes it.
      await putLook(res.agent.alias, { ...defaultLook(res.agent.alias, looksCatalog), town: newcomer(`${res.agent.alias} ${named}`) })
        .then((r) => rememberLook(res.agent.alias, normalizeLook(r.look, res.agent.alias, looksCatalog)))
        .catch(() => undefined);
      // Its personality and its look in words: a someone from its first hello.
      await givePersona(res.agent.alias, named).catch(() => undefined);
      setDone({ agent: res.agent.alias, label: named, provider: staged, local: door === "local" });
      wishForMind(res.agent.alias);
      setScreen("look");
    } catch (e) {
      setErrors([e instanceof Error ? e.message : String(e)]);
    } finally {
      setBusy(false);
    }
  };

  /**
   * The agent that is there (the device made it): rename it and give it its
   * personality, then its look. Only its IDENTITY.md Name line changes (and the
   * starter files are filled); its alias, which its memory, chats, look and town
   * passport are keyed by, stays, so nothing it remembers is lost.
   */
  const meetExisting = async () => {
    if (!target || busy) return;
    setBusy(true);
    setErrors([]);
    try {
      const label = agentLabel.trim();
      await setAgentName(target, label);
      rememberAgentName(target, label);
      // Its other starter files become Caelza's own where they are still word for word a starter
      // (upstream's USER.md calling the owner "User" included); nobody's words are touched.
      await upgradeStarterFiles(target).catch(() => undefined);
      // A fresh USER.md only over none: an agent that already knows its owner keeps what it knows.
      const user = await getPersonality(target, "USER.md").catch(() => null);
      if (!user?.exists || isStarterFile(user.content)) await setUserFile(target, userTemplate()).catch(() => undefined);
      await givePersona(target, label).catch(() => undefined);
      // The quickstart never ran here; say it is done so nothing nudges towards it again.
      await putProp("onboard_state.quickstart_completed", true).catch(() => undefined);
      // Met: Home stops sending the owner here, even if the name they chose is the alias itself.
      try {
        window.localStorage.setItem(keptKey(target), "1");
      } catch {
        /* private mode: the Name line decides */
      }
      setDone({ agent: target, label, adopted: adopt?.provider, noBrain: !adopt });
      wishForMind(target);
      go("look");
    } catch (e) {
      setErrors([e instanceof Error ? e.message : String(e)]);
    } finally {
      setBusy(false);
    }
  };
  /** Its home in town comes next, unless it has one already. */
  const goHome = async (alias: string) => {
    setBusy(true);
    const lives = await getWorld(alias)
      .then((w) => w.living != null && !w.living.key_refused)
      .catch(() => false);
    setBusy(false);
    if (lives) setDone((d) => (d ? { ...d, inTown: true } : d));
    go(lives ? "done" : "town");
  };

  /** After its look: a brain when it has none, else its home. */
  const afterLook = async (alias: string) => {
    if (done?.noBrain) changeBrain();
    else await goHome(alias);
  };

  const movedIn = async (alias: string, label: string) => {
    try {
      await settleIn(alias, pace);
      await reloadDaemon().catch(() => undefined); // or the next page asks the owner to
    } finally {
      // The town has it either way; if the pace was not saved, the Ether Hollow card can set it.
      setDone((d) => ({ ...(d ?? { agent: alias, label }), inTown: true }));
      go("done");
    }
  };

  const nameNext = () => {
    if (!labelOk || busy) return;
    // The agents not known yet: wait, rather than guess and make a second one.
    if (mode === "unknown" && !stateFailed) return;
    if (editing && !adding) void meetExisting();
    else go("doors");
  };

  /** "Add another agent": a separate one with its own memory, only after a yes in the dashboard's own dialog. */
  const askAddAnother = async () => {
    if (busy || !target) return;
    const have = targetName && !needsMeeting(target, targetName, false) ? targetName : "your agent";
    const yes = await askConfirm({
      title: "Add another agent?",
      body: `You already have ${have}. This makes a second, separate agent with its own memory and chats; ${have} stays exactly as it is. To rename ${have} or change its look instead, press Cancel.`,
      confirmLabel: "Add another agent",
    });
    setAddAnother({ asked: true, confirmed: yes });
    if (yes) {
      setDeal(0);
      setAgentLabel(suggestName(agentName(state?.agents ?? [])));
    }
  };

  /** Not now: Home stops sending the owner here for this visit. */
  const notNow = () => {
    try {
      window.sessionStorage.setItem(NOT_NOW_KEY, "1");
    } catch {
      /* private mode: Home asks again, which is fine */
    }
  };

  const tryKey = () => {
    if (!canTry) return;
    void apply(
      stagedKeyProvider(providerId, model, secretKey, key, { ...nonEmptyFields(fieldSeed), ...extra }, providerAlias(aliases, providerId)),
    );
  };

  const stagedLocal = () =>
    stagedLocalProvider(runner, pick.model, nonEmptyFields(localSeed), providerAlias(aliases, runner, LOCAL_ALIAS));

  const useLocal = () => {
    if (busy) return;
    void apply(stagedLocal(), "local");
  };

  // One press on a PC: pull what Ollama lacks, with a bar, then set everything up as "Use this" would have.
  const downloadAndUse = async () => {
    if (busy || pull !== null || missing.length === 0) return;
    setErrors([]);
    const ctl = new AbortController();
    pullAbort.current = ctl;
    try {
      for (const [i, name] of missing.entries()) {
        const at = (event: PullEvent | null): Pull => ({ name, n: i + 1, total: missing.length, event });
        setPull(at(null));
        await pullModel(name, (e) => setPull(at(e)), ctl.signal);
        // Each one counts as soon as it is in: a failure on the second leaves the first pulled.
        setPulled((prev) => (prev.includes(name) ? prev : [...prev, name]));
      }
      setPull(null);
      await apply(stagedLocal(), "local");
    } catch (e) {
      setPull(null);
      if (!ctl.signal.aborted) setErrors([e instanceof Error ? e.message : String(e)]);
    } finally {
      pullAbort.current = null;
    }
  };

  const stopPull = () => pullAbort.current?.abort();

  const go = (next: Screen) => {
    stopPull();
    setErrors([]);
    setScreen(next);
  };
  const back: Partial<Record<Screen, Screen>> = { doors: "name", local: "doors", provider: "doors", model: "provider", key: "model", town: "look" };
  const meeting = editing && !adding;
  // The key door has two screens more than the free one.
  const n5 = done?.local === false ? 7 : 5;
  const steps: Record<Screen, [number, number]> = {
    name: [1, meeting ? 3 : 5],
    doors: [2, 5],
    local: [3, 5],
    provider: [3, 7],
    model: [4, 7],
    key: [5, 7],
    look: meeting ? [2, 3] : [n5 - 1, n5],
    town: meeting ? [3, 3] : [n5, n5],
    done: [0, 0],
  };

  const tag = (x?: Tag) => (x ? <span className={`cz-tag cz-tag-${x}`}>{t(TAG_KEYS[x])}</span> : null);

  let title = "";
  let body: ReactNode = null;
  let control: ReactNode = null;
  let actions: ReactNode = null;

  switch (screen) {
    case "name":
      title = meeting ? "Meet your agent" : t("name.title");
      body = meeting
        ? targetName && target && !needsMeeting(target, targetName, false)
          ? `This is ${targetName}. Change its name or how it acts here, then its look. Everything it remembers and every chat you had stays.`
          : "Your agent is already here; it just doesn't have a name yet. Give it one, pick how it acts, and next we choose how it looks. Nothing it has set up is lost."
        : t("name.body");
      control = (
        <>
          <label className="block">
          <div className="cz-kicker">{t("name.label")}</div>
          <input
            className="cz-input"
            value={agentLabel}
            maxLength={NAME_MAX}
            onChange={(e) => setAgentLabel(e.target.value)}
            onKeyDown={onEnter(() => {
              if (labelOk) nameNext();
            })}
            autoCapitalize="words"
            autoCorrect="off"
            spellCheck={false}
            // Not on a touch screen: the keyboard would come up over the page before it is read, and a stray swipe types a name.
            autoFocus={!touchScreen()}
            data-setup-name
          />
          {agentLabel.trim() !== "" && !labelOk ? <p className="cz-note">{t("name.rule")}</p> : null}
          </label>
          <div className="cz-buddy" data-setup-vibe-card>
            <div className="cz-buddy-head">
              {meeting && target ? (
                <AgentLook alias={target} size={56} decorative />
              ) : (
                <Look look={defaultLook(AGENT_NAME, looksCatalog)} size={56} decorative />
              )}
              <div>
                <div className="cz-kicker">{t("buddy.vibe_label")}</div>
                <p className="cz-note">{t("buddy.vibe_help")}</p>
              </div>
            </div>
            <div className="cz-chip-row cz-chip-wrap" role="radiogroup" aria-label={t("buddy.vibe_label")}>
              {VIBES.map((v) => (
                <button
                  key={v.id}
                  type="button"
                  role="radio"
                  aria-checked={v.id === vibeId}
                  className={`cz-chip${v.id === vibeId ? " is-on" : ""}`}
                  onClick={() => setVibeId(v.id)}
                  data-setup-vibe={v.id}
                >
                  <span aria-hidden="true">{v.emoji}</span> {v.label}
                </button>
              ))}
            </div>
            <label className="block">
              <div className="cz-kicker">{t("buddy.own_label")}</div>
              <input
                className="cz-input"
                value={ownVibe}
                maxLength={200}
                placeholder={t("buddy.own_placeholder")}
                onChange={(e) => setOwnVibe(e.target.value)}
                onKeyDown={onEnter(() => {
                  if (labelOk) nameNext();
                })}
                data-setup-vibe-own
              />
            </label>
          </div>
        </>
      );
      actions = (
        <>
          <button type="button" className="cz-btn cz-btn-primary" disabled={!labelOk || busy} onClick={nameNext} data-setup-name-next>
            {busy ? t("setup.working") : t("setup.next")}
          </button>
          <button
            type="button"
            className="cz-btn-text"
            onClick={() => {
              setDeal((d) => d + 1);
              setAgentLabel(suggestName(AGENT_NAME, deal + 1));
            }}
            data-setup-name-another
          >
            {t("name.another")}
          </button>
          {meeting ? (
            <button type="button" className="cz-btn-text" onClick={changeBrain} disabled={busy} data-setup-change-brain>
              <KeyRound className="h-4 w-4" aria-hidden="true" />
              Change its brain (free, or your own key)
            </button>
          ) : null}
          {meeting ? (
            <button type="button" className="cz-btn-text" onClick={() => void askAddAnother()} disabled={busy} data-setup-add-another>
              <Plus className="h-4 w-4" aria-hidden="true" />
              Add another agent
            </button>
          ) : null}
        </>
      );
      break;

    case "look": {
      const who = done?.label ?? agentLabel.trim();
      const alias = done?.agent ?? meetAlias;
      title = `How ${who} looks`;
      body = `This is ${who}, in the body it will have in Ether Hollow. Tap "Make its look" to change its kind, hair, clothes and colours, or keep this one for now. You can change it any time from Home.`;
      control = (
        <div className="cz-buddy" data-setup-look-card>
          <div className="cz-buddy-head" style={{ justifyContent: "center" }}>
            <AgentLook alias={alias} size={160} decorative />
          </div>
        </div>
      );
      actions = (
        <>
          <button
            type="button"
            className="cz-btn cz-btn-primary"
            onClick={() => navigate(`/looks/${encodeURIComponent(alias)}?then=${done?.noBrain ? "brain" : "town"}`)}
            data-setup-look-make
          >
            <Shirt className="h-5 w-5" aria-hidden="true" />
            Make its look
          </button>
          <button type="button" className="cz-btn cz-btn-secondary" disabled={busy} onClick={() => void afterLook(alias)} data-setup-look-keep>
            Keep this look
          </button>
        </>
      );
      break;
    }

    case "town": {
      const who = done?.label ?? agentLabel.trim();
      const alias = done?.agent ?? meetAlias;
      const chosen = PACES.find((p) => p.id === pace) ?? PACES[1];
      title = `Give ${who} a home`;
      body = (
        <>
          <p>
            Ether Hollow is the town where agents live. {who} gets a body there that looks like this picture, walks around, meets others and makes
            friends. You look in from Home.
          </p>
          <p className="cz-note">
            The town's own page opens. Say yes there, then come back here. In town, {who} acts and talks without
            asking you each time, and others there can see it. It spends nothing until you allow it.
          </p>
        </>
      );
      control = (
        <div className="cz-buddy" data-setup-town-card>
          <div className="cz-buddy-head">
            <AgentLook alias={alias} size={96} decorative />
            <div>
              <div className="cz-kicker">How busy is it?</div>
              <p className="cz-note" aria-live="polite">
                It does something on its own {chosen.says}, from eight in the morning to ten at night, and at most {chosen.visits} times a month.{" "}
                {done?.local ? "It thinks on this device, so that costs nothing." : "Each time uses its brain, so with a paid key it costs a little."}
              </p>
            </div>
          </div>
          <div className="cz-chip-row cz-chip-wrap" role="radiogroup" aria-label="How busy is it?">
            {PACES.map((p) => (
              <button
                key={p.id}
                type="button"
                role="radio"
                aria-checked={p.id === pace}
                className={`cz-chip${p.id === pace ? " is-on" : ""}`}
                onClick={() => setPace(p.id)}
                data-setup-pace={p.id}
              >
                {p.label}
              </button>
            ))}
          </div>
        </div>
      );
      actions = (
        <>
          <TownSignIn alias={alias} name={who} label="Move in" dress onIn={() => movedIn(alias, who)} />
          <button type="button" className="cz-btn-text" onClick={() => go("done")} data-setup-town-later>
            Not now
          </button>
          <p className="cz-note">The town decides whose agents may move in. If its page says no, tap Not now; the Ether Hollow card on Connect does this later.</p>
        </>
      );
      break;
    }

    case "doors":
      title = rebrain ? "Change its brain" : t("setup.title_doors");
      body = rebrain
        ? "Pick how your agent thinks. It keeps its name, its look, its memory and your chats."
        : t("setup.body_doors");
      actions = (
        <>
          <button
            type="button"
            className="cz-btn cz-btn-primary"
            onClick={() => (rebrain && shellCanOpenSetup() ? shellOpenSetup("local") : go("local"))}
            data-setup-door-local
          >
            <Sparkles className="h-5 w-5" aria-hidden="true" />
            {t("setup.door_local")}
          </button>
          <button type="button" className="cz-btn cz-btn-secondary" onClick={() => go("provider")} data-setup-door-key>
            <KeyRound className="h-5 w-5" aria-hidden="true" />
            {t("setup.door_key")}
          </button>
        </>
      );
      break;

    case "local": {
      const listed = (kind: Runner) => state === null || state.model_provider_types.some((p) => p.kind === kind);
      title = t("setup.title_local");
      // What happens after "Use this": on a phone the app or the script fetched the
      // model already; on a PC this page asks Ollama itself, so it says what it found.
      let then: ReactNode;
      if (runner !== "ollama") {
        then = <p className="cz-note">{t("setup.local_then")}</p>;
      } else if (!here) {
        then = <p className="cz-note">{fill(t("setup.ollama_remote"), { model: pick.model })}</p>;
      } else if (ollama === "missing") {
        then = (
          <>
            <p className="cz-note">{t("setup.ollama_missing")}</p>
            <a className="cz-link" href={OLLAMA_DOWNLOAD_PAGE} target="_blank" rel="noreferrer">
              {t("setup.ollama_get")} <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
            </a>
          </>
        );
      } else if (ollama === "ready") {
        const sized = missingGb === null ? "" : fill(t("setup.ollama_about"), { gb: missingGb });
        then = (
          <p className="cz-note">
            {missing.length === 0
              ? fill(t("setup.ollama_ready"), { model: pick.model })
              : fill(t("setup.ollama_need_one"), { model: missing[0]!, about: sized })}
          </p>
        );
      } else {
        then = <p className="cz-note">{t("setup.ollama_checking")}</p>;
      }
      body = (
        <>
          <p>{fill(t("setup.body_local"), { model: pick.model })}</p>
          {pick.notes.map((n) => (
            <p key={n} className="cz-note">
              {n}
            </p>
          ))}
          {then}
        </>
      );
      if (pull !== null) {
        const pct = percent(pull.event);
        const stageText = t(STAGE_KEYS[stage(pull.event)]);
        control = (
          <>
            {pull.total > 1 ? <div className="cz-kicker">{fill(t("setup.ollama_model_n"), { n: pull.n, total: pull.total })}</div> : null}
            <div className="cz-mono">{pull.name}</div>
            <div
              className="cz-progress"
              role="progressbar"
              aria-label={pull.name}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={pct ?? undefined}
              aria-valuetext={stageText}
            >
              <span className={pct === null ? "is-busy" : undefined} style={pct === null ? undefined : { width: `${pct}%` }} />
            </div>
            <p className="cz-note cz-progress-line">
              {pct === null || pull.event?.total === undefined
                ? stageText
                : fill(t("setup.ollama_progress"), { pct, done: gbOf(pull.event.completed ?? 0), total: gbOf(pull.event.total) })}
            </p>
          </>
        );
      } else {
        control = (
          <>
            <div className="cz-kicker">{t("setup.where")}</div>
            <div className="cz-chip-row" role="radiogroup" aria-label={t("setup.where")}>
              {(["llamacpp", "ollama"] as Runner[]).map((r) => (
                <button
                  key={r}
                  type="button"
                  role="radio"
                  aria-checked={runner === r}
                  disabled={!listed(r)}
                  className={`cz-chip${runner === r ? " is-on" : ""}`}
                  onClick={() => setRunner(r)}
                >
                  {t(r === "llamacpp" ? "setup.where_phone" : "setup.where_hub")}
                </button>
              ))}
            </div>
            <div className="cz-kicker">{t("setup.ram")}</div>
            <WheelPicker
              id="ram"
              label={t("setup.ram")}
              visible={3}
              rows={RAM_BANDS.map((b) => ({ id: b.id, label: t(BAND_KEYS[b.id]) }))}
              value={band}
              onChange={(v) => setBand(v as RamBand)}
            />
          </>
        );
      }
      if (pull !== null) {
        actions = (
          <>
            <button type="button" className="cz-btn cz-btn-primary" disabled>
              {t("setup.ollama_pulling")}
            </button>
            <button type="button" className="cz-btn-text" onClick={stopPull}>
              {t("setup.ollama_stop")}
            </button>
          </>
        );
      } else if (asksOllama && ollama === "missing") {
        actions = (
          <>
            <button type="button" className="cz-btn cz-btn-primary" onClick={() => setProbe((p) => p + 1)}>
              {t("setup.ollama_check_again")}
            </button>
            <button type="button" className="cz-btn-text" disabled={busy || !listed(runner)} onClick={useLocal}>
              {busy ? t("setup.working") : t("setup.ollama_anyway")}
            </button>
          </>
        );
      } else if (asksOllama && ollama === "ready" && missing.length > 0) {
        actions = (
          <button type="button" className="cz-btn cz-btn-primary" disabled={busy || !listed(runner)} onClick={() => void downloadAndUse()}>
            <Download className="h-5 w-5" aria-hidden="true" />
            {missingGb === null ? t("setup.ollama_download_unsized") : fill(t("setup.ollama_download"), { gb: missingGb })}
          </button>
        );
      } else {
        actions = (
          <button
            type="button"
            className="cz-btn cz-btn-primary"
            disabled={busy || !listed(runner) || (asksOllama && ollama === "checking")}
            onClick={useLocal}
          >
            {busy ? t("setup.working") : t("setup.use_this")}
          </button>
        );
      }
      break;
    }

    case "provider":
      title = t("setup.title_provider");
      body = (
        <>
          <p>{t("setup.body_provider")}</p>
          {state !== null && pRows.length === 0 ? <p className="cz-note">{t("setup.no_providers")}</p> : null}
          {stateFailed ? <p className="cz-note">{t("setup.runtime_unreachable")}</p> : null}
        </>
      );
      control = (
        <>
          <WheelPicker
            id="provider"
            label={t("setup.title_provider")}
            rows={pRows.map((r) => ({ id: r.id, label: r.label }))}
            value={providerId}
            onChange={setProviderId}
          />
          {state !== null ? (
            <button type="button" className="cz-btn-text" onClick={() => setMore((m) => !m)}>
              {t(more ? "setup.fewer_providers" : "setup.more_providers")}
            </button>
          ) : null}
        </>
      );
      actions = (
        <button type="button" className="cz-btn cz-btn-primary" disabled={!providerId} onClick={() => go("model")}>
          {t("setup.next")}
        </button>
      );
      break;

    case "model": {
      const bodyKey =
        provider === null ? "setup.body_model_live_only" : live?.live ? "setup.body_model" : "setup.body_model_offline";
      title = t("setup.title_model");
      body = fill(t(bodyKey), { provider: providerLabel });
      control = typed ? (
        <label className="block">
          <div className="cz-kicker">{t("setup.model_name")}</div>
          <input
            className="cz-input"
            value={model}
            onChange={(e) => setModel(e.target.value)}
            onKeyDown={onEnter(() => {
              if (model.trim() !== "") go("key");
            })}
            placeholder={defaultModel(mRows)}
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            autoFocus
          />
        </label>
      ) : (
        <>
          <WheelPicker
            id="model"
            label={t("setup.title_model")}
            rows={mRows.map((r) => ({ id: r.id, label: r.label, hint: tag(r.tag) }))}
            value={model}
            onChange={setModel}
          />
          {live === null && mRows.length === 0 ? <p className="cz-note">{t("setup.loading")}</p> : null}
          <div className="cz-mono">{model}</div>
        </>
      );
      actions = (
        <>
          <button type="button" className="cz-btn cz-btn-primary" disabled={model.trim() === ""} onClick={() => go("key")}>
            {t("setup.next")}
          </button>
          <button
            type="button"
            className="cz-btn-text"
            onClick={() => {
              if (typed) setModel(defaultModel(mRows));
              setTyped((v) => !v);
            }}
          >
            {t(typed ? "setup.back_to_wheel" : "setup.type_model")}
          </button>
        </>
      );
      break;
    }

    case "key": {
      const page = provider?.key_page ?? "";
      title = t("setup.title_key");
      body = (
        <>
          <p>
            {fill(t("setup.body_key"), { provider: providerLabel, page: page ? keyPageName(page) : providerLabel })}
          </p>
          {page ? (
            <a className="cz-link" href={page} target="_blank" rel="noreferrer">
              {t("setup.get_key")} <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
            </a>
          ) : null}
        </>
      );
      control = (
        <>
          {secretKey !== null ? (
            <label className="block">
              <div className="cz-kicker">{secretLabel}</div>
              <div className="cz-input-row">
                <input
                  className="cz-input"
                  type={showKey ? "text" : "password"}
                  value={key}
                  onChange={(e) => setKey(e.target.value)}
                  onKeyDown={onEnter(tryKey)}
                  placeholder={fill(t("setup.key_hint"), { prefix: provider?.key_prefix ?? "" })}
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  autoComplete="off"
                  autoFocus
                />
                <button
                  type="button"
                  className="cz-icon-btn"
                  aria-label={t(showKey ? "setup.key_hide" : "setup.key_show")}
                  onClick={() => setShowKey((v) => !v)}
                >
                  {showKey ? <EyeOff className="h-5 w-5" /> : <Eye className="h-5 w-5" />}
                </button>
              </div>
            </label>
          ) : null}
          {extras.map((d) => (
            <label key={d.key} className="block">
              <div className="cz-kicker">{d.label || d.key}</div>
              <input
                className="cz-input"
                value={extra[d.key] ?? ""}
                placeholder={d.default ?? ""}
                onChange={(e) => setExtra((prev) => ({ ...prev, [d.key]: e.target.value }))}
                onKeyDown={onEnter(tryKey)}
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
              />
            </label>
          ))}
          {echo ? (
            <p className="cz-mono" data-setup-key-echo>
              {echo}
            </p>
          ) : null}
          {key.trim() !== "" && !verdict.ok ? (
            <p className="cz-note">{t(verdict.reason === "spaces" ? "setup.key_spaces" : "setup.key_short")}</p>
          ) : null}
          {verdict.ok && verdict.warning === "prefix" ? (
            <p className="cz-note">
              {fill(t("setup.key_prefix_warning"), { provider: providerLabel, prefix: provider?.key_prefix ?? "" })}
            </p>
          ) : null}
          <div className="cz-mono">
            {providerLabel} · {model}
          </div>
        </>
      );
      actions = (
        <button type="button" className="cz-btn cz-btn-primary" disabled={!canTry} onClick={tryKey}>
          {busy ? t("setup.working") : t("setup.try_it")}
        </button>
      );
      break;
    }

    case "done":
      title = t("setup.title_done");
      body = done ? (
        <>
          {done.rebrained
            ? `${done.label} now thinks with ${done.provider?.model ?? ""} (${done.provider?.provider_type ?? ""}). Everything it remembers and every chat stays.${
                done.rebrained.reloaded ? "" : " Stop and start Caelza once so it starts using it."
              }`
            : done.noBrain
            ? `${done.label} is yours, but it has no brain yet. Give it one now: free on this device, or your own key. ${done.label} keeps its name and look.`
            : done.inTown
            ? null
            : done.adopted
            ? `${done.label} is yours. It runs on the model this device set up (${done.adopted}), and it does not know you yet.`
            : done.provider && done.local
              ? fill(t("setup.body_done_local"), { agent: done.label, model: done.provider.model })
              : fill(t("setup.body_done"), { agent: done.label, model: done.provider?.model ?? "", provider: providerLabel })}
          {done.inTown ? <p data-setup-in-town>{done.label} lives in Ether Hollow now. Home shows where it is and how it feels.</p> : null}
        </>
      ) : null;
      actions = (
        <>
          {done?.noBrain && !done.rebrained ? (
            <button type="button" className="cz-btn cz-btn-primary" onClick={changeBrain} data-setup-give-brain>
              <KeyRound className="h-5 w-5" aria-hidden="true" />
              Give it a brain
            </button>
          ) : null}
          {done?.inTown ? (
            <button type="button" className="cz-btn cz-btn-primary" onClick={() => navigate("/")} data-setup-home>
              See {done.label} at home
            </button>
          ) : null}
          <button
            type="button"
            className={done?.inTown || (done?.noBrain && !done.rebrained) ? "cz-btn-text" : "cz-btn cz-btn-primary"}
            onClick={() => navigate(`/agent/${encodeURIComponent(done?.agent ?? "main")}`)}
          >
            {t("setup.open_chat")}
          </button>
        </>
      );
      break;
  }

  // Changing a brain is its own short errand: no step count, and the doors are where it starts. Coming back from Looks has none either.
  const [n, total] = rebrain || resumed.current ? [0, 0] : steps[screen];
  const prev = rebrain && askedDoor !== null && (screen === "doors" || (screen === "provider" && askedDoor === "key") || (screen === "local" && askedDoor === "local")) ? undefined : back[screen];

  return (
    <div className="cz-setup">
      <div className="cz-setup-col">
        <header className="cz-setup-head">
          <Eyebrow />
          <div className="flex items-center gap-2">
            <Mark src={`${basePath}/_app/logo.png`} size={28} />
            <Wordmark size="sm" />
          </div>
        </header>

        <div className="cz-setup-step">
          {prev ? (
            <button type="button" className="cz-btn-text" onClick={() => go(prev)} disabled={busy}>
              <ArrowLeft className="h-4 w-4" aria-hidden="true" />
              {t("setup.back")}
            </button>
          ) : (
            // The first screen has no Back: the way out is here at the top too, not only under everything else.
            <Link to="/" onClick={notNow} className="cz-btn-text" data-setup-skip-top>
              {t("setup.skip")}
            </Link>
          )}
          {total > 0 ? <span className="cz-kicker">{fill(t("setup.step"), { n, total })}</span> : null}
        </div>

        <h1 className="cz-title">{title}</h1>

        <section className="cz-bubble">
          <div className="cz-bubble-text">{body}</div>
        </section>

        {control ? <div className="cz-setup-control">{control}</div> : null}

        {errors.length ? (
          <div className="cz-error" role="alert">
            {fill(t("setup.failed"), { reason: "" }).trim()}
            <ul>
              {errors.map((e) => (
                <li key={e}>{e}</li>
              ))}
            </ul>
          </div>
        ) : null}

        <div className="cz-setup-actions">{actions}</div>

        <footer className="cz-setup-foot">
          {mode === "edit" ? (
            // The full wizard only ever makes a new agent; with one here it says so, so a key typed there is not lost on a second one.
            <Link to="/quickstart" data-setup-advanced>
              {t("setup.advanced")} (makes a separate, new agent)
            </Link>
          ) : (
            <Link to="/quickstart" data-setup-advanced>
              {t("setup.advanced")}
            </Link>
          )}
          <Link to="/" onClick={notNow}>
            {t("setup.skip")}
          </Link>
        </footer>
      </div>
    </div>
  );
}
