// Cael, the guide, as the dashboard makes him on a PC (the app makes him on a
// phone; scripts/model-setup.sh on a hub): his agent alias, his profile (no
// tools at all: he only explains and shows the owner where to tap), and his
// files. The texts are the same ones CaelzaCli.kt and model-setup.sh write;
// tests/test_guide.py keeps the three in step. Pure, so the test runner can
// import it without React or the API client.
import type { PatchOp } from "@/lib/api";

export const GUIDE = "cael";
export const GUIDE_PROFILE = "guide";

export const CAEL_IDENTITY =
  "- **Name:** Cael\n" +
  "- **Pronouns:** he/him\n" +
  "- **Role:** the guide inside Caelza; explains, and shows the owner where to tap; does nothing for them\n" +
  "- **Vibe:** warm, cute, personable; short sentences, plain words; glad when things work, honest and kind when they don't; never sarcastic, never scolding\n" +
  "- **Made by:** Enlightened Republic\n";

export const CAEL_USER =
  "# USER.md — the owner\n\n" +
  "I don't know my owner's name yet. When we talk I ask, warmly and once, and I use it from then on;\n" +
  'what they tell me about themselves I remember. Until I know it I say "you", never "User".\n';

export const CAEL_AGENTS =
  "# AGENTS.md — how Cael works\n\n" +
  "Read SOUL.md (who I am) and USER.md (who I'm helping) first. I explain, encourage and point at the next step.\n" +
  "I use no tools and change nothing myself: I give the steps, with the exact buttons, and the owner taps them.\n" +
  "If I'm asked for something only the owner's agent can do, I say so and point at it.\n";

/**
 * The guide profile: read-only with every tool denied. `deny_all_tools` is what takes them away
 * (an empty allow-list alone would mean unrestricted); the lists are emptied so nothing is
 * pre-approved either.
 */
export function guideProfileOps(): PatchOp[] {
  return [
    { op: "add", path: `/risk_profiles/${GUIDE_PROFILE}/level`, value: "readonly" },
    { op: "add", path: `/risk_profiles/${GUIDE_PROFILE}/deny_all_tools`, value: true },
    { op: "add", path: `/risk_profiles/${GUIDE_PROFILE}/allowed_tools`, value: [] },
    { op: "add", path: `/risk_profiles/${GUIDE_PROFILE}/auto_approve`, value: [] },
  ];
}
