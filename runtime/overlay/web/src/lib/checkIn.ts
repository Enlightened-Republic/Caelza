// Check-ins over the gateway (api_check_in.rs): the agent's own messages and
// the settings for when it may write. The logic is checkIn.logic.ts.
import { apiFetch } from './api';
import type { CheckInInfo, CheckInNote, CheckInSettings } from './checkIn.logic';

export function getCheckIn(): Promise<CheckInInfo> {
  return apiFetch<CheckInInfo>('/api/check-in');
}

export function putCheckIn(settings: CheckInSettings): Promise<{ settings: CheckInSettings }> {
  return apiFetch<{ settings: CheckInSettings }>('/api/check-in', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(settings),
  });
}

export function getCheckInMessages(agent: string, limit = 5): Promise<{ messages: CheckInNote[] }> {
  return apiFetch<{ messages: CheckInNote[] }>(
    `/api/check-in/messages?agent=${encodeURIComponent(agent)}&limit=${limit}`,
  );
}
