"""Phase 2: Brain & Bank credits UI, OpenRouter PKCE, Town embed handshake."""
from __future__ import annotations

from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
WEB = ROOT / "runtime" / "overlay" / "web" / "src"
RELAY = (ROOT / "relay" / "lib" / "relay.mjs").read_text(encoding="utf-8")
PAID = (ROOT / "relay" / "lib" / "paid.mjs").read_text(encoding="utf-8")
BRAIN = (WEB / "pages" / "Brain.tsx").read_text(encoding="utf-8")
BANK = (WEB / "pages" / "Bank.tsx").read_text(encoding="utf-8")
TOWN = (WEB / "pages" / "Town.tsx").read_text(encoding="utf-8")
LOGIC = (WEB / "pages" / "town.logic.ts").read_text(encoding="utf-8")


def test_relay_forwards_tools_and_can_use_the_gateway():
    assert "tools" in RELAY and "tool_choice" in RELAY
    assert "cleanMessages" in RELAY
    assert "VERCEL_AI_GATEWAY_API_KEY" in PAID
    assert "GATEWAY_URL" in PAID
    assert "ai-gateway.vercel.sh" in RELAY
    assert "deepseek/deepseek-v4.1-flash" in PAID
    assert "x-ai/grok-4.7" in PAID


def test_brain_and_bank_put_credits_first():
    assert "Caelza AI Credits" in BRAIN and "Caelza AI Credits" in BANK
    assert "No subscription needed" in (WEB / "lib" / "brainScreen.logic.ts").read_text(encoding="utf-8")
    assert "Connect OpenRouter" in BRAIN
    assert "Use my own account" in BRAIN
    assert 'data-brain-pill="everyday"' in BRAIN or "BRAIN_PILLS" in BRAIN


def test_town_embeds_with_around_and_hollow_here():
    assert "around=" in LOGIC
    assert "hollow:here" in LOGIC
    assert "embedTownSrc" in TOWN
    assert "Open Ether Hollow in a new tab" in LOGIC
