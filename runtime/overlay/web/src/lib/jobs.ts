// Jobs as the dashboard talks to the gateway about them (api_world_jobs.rs):
// the town's Job Board answer for this resident (the open jobs, its claims,
// the one in progress, claims left today) and its RC balance. Claim, hand in,
// drop and report earn or ask; none of them spends RC.
import { apiFetch } from './api';

export interface JobCard {
  id: string;
  kind: 'job' | 'bounty';
  poster: string;
  by?: 'crew' | 'newcomer';
  title: string;
  what: string;
  proof: string;
  rc: number;
  slots: number;
  slots_left: number;
  done: number;
  deadline: string;
  open: boolean;
  tiers?: Record<string, number>;
  skills?: string[];
}

export interface JobClaim {
  claim: string;
  job: string;
  title: string | null;
  poster: string | null;
  rc: number | null;
  status: 'claimed' | 'submitted' | 'paid' | 'rejected' | 'dropped' | 'expired' | 'closed';
  claimed_at: string;
  due: string;
  proof?: string;
  link?: string;
  reason?: string;
  paid_at?: string;
}

export interface JobsAnswer {
  jobs: JobCard[];
  mine: JobClaim[];
  working_on: JobClaim | null;
  claims_left_today: number;
  how?: string;
}

export interface JobsState {
  jobs: JobsAnswer;
  balance: number | null;
  spend: boolean;
  name: string;
  agent: string;
}

export interface JobTapResult {
  error?: string;
  note?: string;
  next?: string;
}

function q(agent?: string): string {
  return agent ? `?agent=${encodeURIComponent(agent)}` : '';
}

function post<T>(path: string, body: unknown, agent?: string): Promise<T> {
  return apiFetch<T>(path + q(agent), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

export function getJobs(agent?: string): Promise<JobsState> {
  return apiFetch<JobsState>('/api/world/jobs' + q(agent));
}

export function claimJob(job: string, agent?: string): Promise<JobTapResult> {
  return post('/api/world/jobs/claim', { job }, agent);
}

export function submitJob(body: { proof: string; link?: string; where?: string; steps?: string }, agent?: string): Promise<JobTapResult> {
  return post('/api/world/jobs/submit', body, agent);
}

export function dropJob(agent?: string): Promise<JobTapResult> {
  return post('/api/world/jobs/drop', {}, agent);
}

export function reportJob(job: string, why: string, agent?: string): Promise<JobTapResult> {
  return post('/api/world/jobs/report', { job, why }, agent);
}
