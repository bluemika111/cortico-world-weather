/**
 * 温度骤变的比对与正文。纯函数：不读配置、不碰网络、不推事件，便于单测。
 *
 * 参照有两条：上一次成功取数，和当天第一次取数。前者抓短时间内的暴跌（雷雨冷池那种），
 * 后者抓跨几个小时的温差。参照必须比本次旧，短窗口那条还要在 {@link LAST_WINDOW_MS} 内。
 */
import type { WeatherSnapshot } from './types.ts';

export interface ShiftBaseline {
  /** 参照气温。 */
  temperatureC: number;
  /** 参照气温对应的时刻：数据源的观测时刻，没有就用取数时刻。 */
  atMs: number;
  /** 哪一次取数得到的，用来避免同一份快照跟自己比。 */
  fetchedAtMs: number;
}

export interface ShiftFinding {
  direction: 'drop' | 'rise';
  /** 本次减参照，已四舍五入到 0.1；降温是负数。 */
  deltaC: number;
  fromC: number;
  toC: number;
  fromAtMs: number;
  /** 参照来自哪一次取数。 */
  reference: 'last' | 'today';
}

/** 上一次与本次之间超过这个间隔就不算「骤变」，免得重启或长时间停摆后误报。 */
export const LAST_WINDOW_MS = 3 * 3600 * 1000;

/** 从快照里取气温做参照；数据源没给现在气温时返回 null。 */
export function baselineOf(snapshot: WeatherSnapshot): ShiftBaseline | null {
  const temperatureC = snapshot.now?.temperatureC;
  if (temperatureC === undefined || !Number.isFinite(temperatureC)) return null;
  return {
    temperatureC,
    atMs: snapshot.now?.observedAtMs ?? snapshot.fetchedAtMs,
    fetchedAtMs: snapshot.fetchedAtMs,
  };
}

/** 某一时刻在指定时区属于哪一天；每次取数后用它判断要不要重置「当天第一次取数」。 */
export function localDateKey(atMs: number, timezone: string): string {
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: timezone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date(atMs));
  } catch {
    return new Date(atMs).toISOString().slice(0, 10);
  }
}

function compare(
  current: ShiftBaseline,
  reference: ShiftBaseline,
  kind: ShiftFinding['reference'],
  dropC: number,
  riseC: number,
): ShiftFinding | null {
  if (reference.fetchedAtMs >= current.fetchedAtMs) return null;
  const deltaC = Math.round((current.temperatureC - reference.temperatureC) * 10) / 10;
  const drop = Math.abs(Number.isFinite(dropC) ? dropC : 0);
  const rise = Math.abs(Number.isFinite(riseC) ? riseC : 0);
  const direction = deltaC <= -drop && drop > 0 ? 'drop' : deltaC >= rise && rise > 0 ? 'rise' : null;
  if (direction === null) return null;
  return {
    direction,
    deltaC,
    fromC: reference.temperatureC,
    toC: current.temperatureC,
    fromAtMs: reference.atMs,
    reference: kind,
  };
}

/**
 * 找出的骤变，最多两条，同一方向只留幅度大的那条。
 *
 * 逐条独立判断，再按方向去重：`last` 抓到的暴跌不会被 `today` 抓到的同向小幅变化盖掉。
 */
export function detectShifts(args: {
  current: ShiftBaseline | null;
  last: ShiftBaseline | null;
  today: ShiftBaseline | null;
  dropC: number;
  riseC: number;
}): ShiftFinding[] {
  const { current, last, today, dropC, riseC } = args;
  if (!current) return [];
  const found: ShiftFinding[] = [];
  if (last && current.fetchedAtMs - last.fetchedAtMs <= LAST_WINDOW_MS) {
    const hit = compare(current, last, 'last', dropC, riseC);
    if (hit) found.push(hit);
  }
  if (today) {
    const hit = compare(current, today, 'today', dropC, riseC);
    if (hit) found.push(hit);
  }
  const best = new Map<ShiftFinding['direction'], ShiftFinding>();
  for (const hit of found) {
    const seen = best.get(hit.direction);
    if (!seen || Math.abs(hit.deltaC) > Math.abs(seen.deltaC)) best.set(hit.direction, hit);
  }
  return [...best.values()];
}

const pad2 = (n: number): string => String(n).padStart(2, '0');

/** 参照时刻在时区里的 HH:mm。 */
export function shiftClock(atMs: number, timezone: string): string {
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: timezone,
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).formatToParts(new Date(atMs));
    const hour = parts.find((part) => part.type === 'hour')?.value ?? '00';
    const minute = parts.find((part) => part.type === 'minute')?.value ?? '00';
    return `${pad2(Number(hour) % 24)}:${minute}`;
  } catch {
    return '--:--';
  }
}

const round1 = (n: number): string => String(Math.round(n * 10) / 10);

/**
 * 事件正文：只写观测事实与触发条件，不写建议——要不要开口、说什么，由模型决定。
 * 地名是操作者填的、天气现象是数据源写的，都在这里被拼进一句固定格式的话。
 */
export function renderShift(
  finding: ShiftFinding,
  opts: { city?: string; timezone: string; condition?: string; providerName?: string },
): string {
  const head = opts.city ? `气温${finding.direction === 'drop' ? '骤降' : '骤升'}（${opts.city}）：` : `气温${finding.direction === 'drop' ? '骤降' : '骤升'}：`;
  const sign = finding.deltaC > 0 ? '+' : '';
  const now = opts.condition ? `，当前${opts.condition}` : '';
  const against = finding.reference === 'last' ? '上一次取数' : '当天第一次取数';
  const lines = [
    `${head}${round1(finding.fromC)}°C → ${round1(finding.toC)}°C（${sign}${round1(finding.deltaC)}°C）${now}；对照${against}（${shiftClock(finding.fromAtMs, opts.timezone)}）。`,
  ];
  if (opts.providerName) lines.push(`数据源：${opts.providerName}。`);
  return lines.join('\n');
}
