// Update now: the pure part of the button in the upgrade dialog.
// On Windows the gateway's job (`/api/update`, api_update.rs) downloads
// Caelza-Setup.exe, checks it against the release's sha256, starts it silently
// and closes Caelza; the installer starts Caelza again. Inside the Android app
// the app's shell does it (`window.caelzaShell.updateApp`, MainActivity's one
// Update): the newer APK through Android's installer, and the Runtime brought
// up to it. Everywhere else the dialog says in plain words how to update, with
// the release link. This file decides what the dialog says at each step (the
// strings are `update_now.*`).

/** `GET /api/update`, the fields the dialog reads. */
export interface UpdateReport {
  supported: boolean;
  /** Plain words for what to do instead, when this install does not update itself. */
  reason: string;
  /** Who runs the button: `installer` (the gateway, Windows), `app` (the Android app's shell), or none. */
  via?: string;
  release_url?: string;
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

/** The string for each stage. Inside the phone app the download, install and
 *  restart are the app's own (Android asks the owner to confirm the install). */
export function stageKey(stage: string, via?: string): string {
  if (via === 'app') {
    if (stage === 'download') return 'update_now.app_stage_download';
    if (stage === 'install') return 'update_now.app_stage_install';
    if (stage === 'restarting') return 'update_now.app_stage_restarting';
  }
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

/** The phone app's bridge, when this page runs inside it and the app is new enough to update itself. */
export interface ShellUpdater {
  updateApp: (version: string) => void;
  updateStatus: () => string;
}

export function shellUpdater(w: unknown): ShellUpdater | null {
  const s = (w as { caelzaShell?: Partial<ShellUpdater> } | null | undefined)?.caelzaShell;
  if (!s || typeof s.updateApp !== 'function' || typeof s.updateStatus !== 'function') return null;
  return s as ShellUpdater;
}

/** The app's job (`updateStatus()`, the same fields `/api/update` answers), or null when it cannot be read. */
export function parseShellStatus(raw: unknown): UpdateReport | null {
  if (typeof raw !== 'string' || !raw.trim()) return null;
  try {
    const v = JSON.parse(raw);
    if (!v || typeof v !== 'object' || typeof v.stage !== 'string') return null;
    return { ...v, supported: true, via: 'app', reason: '' } as UpdateReport;
  } catch {
    return null;
  }
}

/** What the dialog works with: inside the phone app the app runs the button, whatever the gateway says. */
export function effectiveReport(gateway: UpdateReport | null, inApp: boolean): UpdateReport | null {
  if (!inApp) return gateway;
  return {
    ...(gateway ?? {
      reason: '',
      current_version: '',
      running: false,
      finished: false,
      ok: false,
      stage: '',
      detail: '',
      done: 0,
      total: 0,
      error: null,
    }),
    supported: true,
    via: 'app',
    reason: '',
  };
}

/** The plain line for an install that does not update itself (never upstream's
 *  "Self-upgrade is disabled"): the gateway's own words, else the general one. */
export function manualLineKey(report: UpdateReport | null): { key: string; text: string } {
  const text = (report?.reason ?? '').trim();
  return text ? { key: '', text } : { key: 'update_now.manual', text: '' };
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
  if (r.includes('allow from this source')) key = 'update_now.err_allow';
  else if (r.includes('update cancelled')) key = 'update_now.err_cancelled';
  else if (r.includes('checksum') || r.includes('does not match')) key = 'update_now.err_checksum';
  else if (r.includes('already up to date')) key = 'update_now.err_up_to_date';
  else if (r.includes('already running')) key = 'update_now.err_busy';
  else if (r.includes('has no caelza-setup.exe')) key = 'update_now.err_missing';
  else if (r.includes('not installed with caelza-setup.exe') || r.includes('is for windows') || r.includes('on the phone') || r.includes('cannot update itself') || r.includes('updates itself') || r.includes('install line') || r.includes('put it in place')) key = 'update_now.err_unsupported';
  else if (r.includes('could not reach') || r.includes('unable to resolve host') || r.includes('failed to connect') || r.includes('timeout') || r.includes('http 5') || r.includes('answered 5') || r.includes('answered 403') || r.includes('the download stopped') || r.includes('failed to fetch') || r.includes('network')) key = 'update_now.err_network';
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
  'update_now.err_allow',
  'update_now.err_cancelled',
  'update_now.manual',
  'update_now.note_app',
  'update_now.timeout_app',
  'update_now.app_stage_download',
  'update_now.app_stage_install',
  'update_now.app_stage_restarting',
] as const;
