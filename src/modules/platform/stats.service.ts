import { monthStart } from '../../shared/dates.js';
import type { OrgStatus } from '../orgs/repository.js';
import {
  countOrgsByStatus,
  countResponsesByDay,
  findInactiveOrgs,
  findOrgsNearLimit,
} from './stats.repository.js';

const DAY_MS = 24 * 60 * 60 * 1000;
const WINDOW_DAYS = 30;
const NEAR_LIMIT_RATIO = 0.8;

export interface PlatformStats {
  orgsByStatus: Record<OrgStatus, number>;
  responsesPerDay: { date: string; count: number }[];
  inactiveOrgs: { id: string; name: string; lastResponseAt: Date | null }[];
  nearLimit: { id: string; name: string; used: number; limit: number; ratio: number }[];
}

export async function getPlatformStats(now = new Date()): Promise<PlatformStats> {
  // 30 días de calendario en UTC, contando hoy.
  const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  const since = new Date(today - (WINDOW_DAYS - 1) * DAY_MS);

  const [statuses, days, inactive, near] = await Promise.all([
    countOrgsByStatus(),
    countResponsesByDay(since),
    findInactiveOrgs(since),
    findOrgsNearLimit(monthStart(now), NEAR_LIMIT_RATIO),
  ]);

  const orgsByStatus = { pending: 0, active: 0, rejected: 0, suspended: 0 };
  for (const { _id, count } of statuses) orgsByStatus[_id] = count;

  const countByDay = new Map(days.map(({ _id, count }) => [_id, count]));
  const responsesPerDay = Array.from({ length: WINDOW_DAYS }, (_, i) => {
    const date = new Date(since.getTime() + i * DAY_MS).toISOString().slice(0, 10);
    return { date, count: countByDay.get(date) ?? 0 };
  });

  return {
    orgsByStatus,
    responsesPerDay,
    inactiveOrgs: inactive.map(({ _id, orgName, lastResponseAt }) => ({
      id: _id.toHexString(),
      name: orgName,
      lastResponseAt,
    })),
    nearLimit: near
      .map(({ _id, orgName, used, limit }) => ({
        id: _id.toHexString(),
        name: orgName,
        used,
        limit,
        ratio: used / limit,
      }))
      .sort((a, b) => b.ratio - a.ratio),
  };
}
