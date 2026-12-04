// Skills from ClawHub as the dashboard talks to the gateway about them
// (api_clawhub.rs). The browser never talks to ClawHub itself: the gateway
// fetches, caches, reviews and installs, and refuses an install the owner
// did not confirm on the review.
import { apiFetch } from './api';
import type { Catalog, Consent, Installed, Review } from './clawhub.logic';
import { installBody } from './clawhub.logic';

export function browseClawHub(q: string, officialOnly: boolean): Promise<Catalog> {
  const params = new URLSearchParams({ q, official: officialOnly ? '1' : '0' });
  return apiFetch(`/api/clawhub/browse?${params.toString()}`);
}

export function reviewClawHubSkill(owner: string, slug: string): Promise<Review> {
  const params = new URLSearchParams({ owner, slug });
  return apiFetch(`/api/clawhub/review?${params.toString()}`);
}

/** Only called from the review's own button, with the owner's ticks. */
export function installClawHubSkill(review: Review, agent: string, consent: Consent): Promise<{ ok: boolean }> {
  return apiFetch('/api/clawhub/install', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(installBody(review, agent, consent)),
  });
}

export function listClawHubInstalled(agent: string): Promise<{ agent: string; skills: Installed[] }> {
  return apiFetch(`/api/clawhub/installed?${new URLSearchParams({ agent }).toString()}`);
}

export function removeClawHubSkill(agent: string, name: string): Promise<{ ok: boolean }> {
  return apiFetch(`/api/clawhub/installed?${new URLSearchParams({ agent, name }).toString()}`, { method: 'DELETE' });
}
