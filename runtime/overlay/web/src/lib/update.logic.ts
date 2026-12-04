// Update now (Windows): the pure part of the button in the upgrade dialog.
// The gateway's job (`/api/update`, api_update.rs) downloads Caelza-Setup.exe,
// checks it against the release's sha256, starts it silently and closes
// Caelza; the installer starts Caelza again. This file decides what the
// dialog says at each step, in plain words (the strings are `update_now.*`).

/** `GET /api/update`, the fields the dialog reads. */
export interface UpdateReport {
  supported: boolean;
  reason: string;
  current_version: string;
  target_version?: string | null;
  running: boolean;
  finished: boolean;
  ok: boolean;
  /** release · download · verify · install · restarting */
  stage: string;
  detail: string;
  done: number;
  total: number;
  error: string | null;
}

/** Where the button is: idle (or not offered), working through the gateway's
 *  stages, waiting for Caelza to come back, back (reloading), failed, or
 *  still not back after the wait. */
export type Phase = 'idle' | 'working' | 'restarting' | 'back' | 'failed' | 'timeout';

export const POLL_MS = 800;
export const RESTART_POLL_MS = 2000;
/** The installer and the first start can take a while on a slow disk. */
export const RESTART_TIMEOUT_MS = 5 * 60 * 1000;
export const RELOAD_AFTER_MS = 1200;

export const STAGES = ['release', 'download', 'verify', 'install', 'restarting'] as const;

/** The string for each of the gateway's stages. */
export function stageKey(stage: string): string {
  switch (stage) {
    case 'release':
      return 'update_now.stage_release';
    case 'download':
      return 'update_now.stage_download';
    case 'verify':
      return 'update_now.stage_verify';
    case 'install':
      return 'update_now.stage_install';
    case 'restarting':
      return 'update_now.stage_restarting';
    default:
      return 'update_now.starting';
  }
}

/** The step number (1..5) for a progress line, 0 before the first. */
export function stageIndex(stage: string): number {
  return (STAGES as readonly string[]).indexOf(stage) + 1;
}

/** A bounded percentage, or null when the size is not known. */
export function percent(done: number, total: number): number | null {
  if (!(total > 0) || !(done >= 0)) return null;
  return Math.min(100, Math.round((done / total) * 100));
}

/** Whether the dialog offers the button: a newer release, and an install that can update itself. */
export function offerButton(report: UpdateReport | null, isNewer: boolean): boolean {
  return isNewer && report?.supported === true;
}

/** The phase after one poll of `/api/update`. A poll that fails once the
 *  installer has started is Caelza closing, not an error. */
export function phaseAfterPoll(prev: Phase, report: UpdateReport | null, pollFailed: boolean): Phase {
  if (prev === 'back' || prev === 'timeout') return prev;
  if (pollFailed) {
    return prev === 'working' || prev === 'restarting' ? 'restarting' : prev;
  }
  if (!report) return prev;
  if (report.error) return 'failed';
  if (report.stage === 'restarting') return 'restarting';
  if (report.running) return 'working';
  return prev;
}

/** Whether the Caelza that answers `/api/status` is the updated one. */
export function isBack(statusVersion: string | null | undefined, baseline: string, target: string | null | undefined): boolean {
  const v = (statusVersion ?? '').trim().replace(/^v/, '');
  if (!v) return false;
  const want = (target ?? '').trim().replace(/^v/, '');
  if (want) return v === want;
  return v !== baseline.trim().replace(/^v/, '');
}

/** What the wait says when the installer did not finish and the helper started the old Caelza again. */
export const OLD_VERSION_BACK = 'The installer did not finish, so Caelza started again as it was. Its log is in your Temp folder, under caelza-update.';
/** How many answers in a row from the old version, after Caelza was seen closed, mean the update did not happen. */
export const OLD_BACK_POLLS = 2;

/** Whether the Caelza that answers is the one from before the update (and not the one asked for). */
export function isOldVersion(statusVersion: string | null | undefined, baseline: string, target: string | null | undefined): boolean {
  const v = (statusVersion ?? '').trim().replace(/^v/, '');
  const was = baseline.trim().replace(/^v/, '');
  if (!v || !was || isBack(statusVersion, baseline, target)) return false;
  return v === was;
}

/** The message out of an error: the gateway's `{"error": "..."}` body when that is what it is. */
export function rawError(e: unknown): string {
  const text = e instanceof Error ? e.message : String(e ?? '');
  try {
    const parsed = JSON.parse(text);
    if (parsed && typeof parsed.error === 'string') return parsed.error;
  } catch {
    /* not JSON */
  }
  return text;
}

/** Plain words for a failure: a string key, and the gateway's own message as the detail. */
export function plainError(raw: string): { key: string; detail: string } {
  const r = raw.toLowerCase();
  let key = 'update_now.err_other';
  if (r.includes('checksum') || r.includes('does not match')) key = 'update_now.err_checksum';
  else if (r.includes('already up to date')) key = 'update_now.err_up_to_date';
  else if (r.includes('already running')) key = 'update_now.err_busy';
  else if (r.includes('has no caelza-setup.exe')) key = 'update_now.err_missing';
  else if (r.includes('not installed with caelza-setup.exe') || r.includes('is for windows') || r.includes('on the phone')) key = 'update_now.err_unsupported';
  else if (r.includes('could not reach') || r.includes('answered 5') || r.includes('answered 403') || r.includes('the download stopped') || r.includes('failed to fetch') || r.includes('network')) key = 'update_now.err_network';
  return { key, detail: raw };
}

/** Every string the button uses, for the test that they are all in English. */
export const STRING_KEYS = [
  'update_now.button',
  'update_now.note',
  'update_now.starting',
  'update_now.stage_release',
  'update_now.stage_download',
  'update_now.stage_verify',
  'update_now.stage_install',
  'update_now.stage_restarting',
  'update_now.waiting',
  'update_now.back',
  'update_now.timeout',
  'update_now.failed',
  'update_now.try_again',
  'update_now.details',
  'update_now.err_network',
  'update_now.err_checksum',
  'update_now.err_up_to_date',
  'update_now.err_busy',
  'update_now.err_missing',
  'update_now.err_unsupported',
  'update_now.err_other',
] as const;
