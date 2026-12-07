import { describe, expect, it } from 'vitest';
import {
  LAST_WINDOW_MS,
  baselineOf,
  detectShifts,
  localDateKey,
  renderShift,
  shiftClock,
  type ShiftBaseline,
} from '../src/shift.ts';
import { inQuietWindow, localHour, parseQuietHour } from '../src/quiet.ts';
import type { WeatherNow, WeatherSnapshot } from '../src/types.ts';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const at = (iso: string): number => Date.parse(iso);

/** 只填判定要用的字段；显式不写可选属性，兼容 exactOptionalPropertyTypes。 */
function snapshotOf(args: {
  temperatureC?: number;
  fetchedAtMs: number;
  observedAtMs?: number;
  city?: string;
  condition?: string;
}): WeatherSnapshot {
  const snapshot: WeatherSnapshot = {
    provider: 'nmc',
    providerName: '中央气象台',
    timezone: 'Asia/Shanghai',
    location: { city: args.city ?? '临沂' },
    fetchedAtMs: args.fetchedAtMs,
    horizons: [],
    alerts: [],
    capabilities: { now: true, forecast: false, hourly: false, alerts: false },
    limitations: [],
  };
  if (args.temperatureC !== undefined) {
    const now: WeatherNow = { temperatureC: args.temperatureC, condition: args.condition ?? '阴' };
    if (args.observedAtMs !== undefined) now.observedAtMs = args.observedAtMs;
    snapshot.now = now;
  }
  return snapshot;
}

const baseline = (temperatureC: number, fetchedAtMs: number, atMs = fetchedAtMs): ShiftBaseline => ({
  temperatureC,
  atMs,
  fetchedAtMs,
});

const NOW = at('2026-11-12T14:00:00+08:00');
const NOON = at('2026-11-12T12:00:00+08:00');

describe('baselineOf', () => {
  it('优先用观测时刻', () => {
    expect(
      baselineOf(
        snapshotOf({
          temperatureC: 14.2,
          fetchedAtMs: NOW,
          observedAtMs: at('2026-11-12T13:50:00+08:00'),
        }),
      ),
    ).toEqual({ temperatureC: 14.2, atMs: at('2026-11-12T13:50:00+08:00'), fetchedAtMs: NOW });
  });

  it('没有观测时刻时退回取数时刻', () => {
    expect(baselineOf(snapshotOf({ temperatureC: 14.2, fetchedAtMs: NOW }))?.atMs).toBe(NOW);
  });

  it('没有气温返回 null', () => {
    expect(baselineOf(snapshotOf({ fetchedAtMs: NOW }))).toBe(null);
  });
});

describe('detectShifts', () => {
  it('两小时降 9.8°C 报骤降', () => {
    const found = detectShifts({
      current: baseline(14.2, NOW),
      last: baseline(24, NOW - 2 * HOUR),
      today: null,
      dropC: 6,
      riseC: 6,
    });
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ direction: 'drop', deltaC: -9.8, fromC: 24, toC: 14.2, reference: 'last' });
  });

  it('超过三小时的参照不算', () => {
    expect(
      detectShifts({
        current: baseline(14.2, NOW),
        last: baseline(24, NOW - LAST_WINDOW_MS - MINUTE),
        today: null,
        dropC: 6,
        riseC: 6,
      }),
    ).toEqual([]);
  });

  it('当天基准抓跨小时温差', () => {
    const found = detectShifts({
      current: baseline(14.2, NOW),
      last: baseline(15, NOW - 5 * HOUR),
      today: baseline(26, NOW - 8 * HOUR),
      dropC: 6,
      riseC: 6,
    });
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ direction: 'drop', reference: 'today', fromC: 26 });
  });

  it('同方向只留幅度大的', () => {
    const found = detectShifts({
      current: baseline(14.2, NOW),
      last: baseline(22, NOW - 2 * HOUR),
      today: baseline(26, NOW - 8 * HOUR),
      dropC: 6,
      riseC: 6,
    });
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ direction: 'drop', deltaC: -11.8, reference: 'today' });
  });

  it('两条参照方向相反时两个方向各报一条', () => {
    const found = detectShifts({
      current: baseline(20, NOW),
      last: baseline(28, NOW - HOUR),
      today: baseline(15, NOW - 6 * HOUR),
      dropC: 6,
      riseC: 4,
    });
    expect(found).toHaveLength(2);
    expect(found.map((item) => item.direction).sort()).toEqual(['drop', 'rise']);
    expect(found.find((item) => item.direction === 'drop')).toMatchObject({ deltaC: -8, reference: 'last' });
    expect(found.find((item) => item.direction === 'rise')).toMatchObject({ deltaC: 5, reference: 'today' });
  });

  it('正好等于阈值算触发，少 0.1 度不算', () => {
    const hit = detectShifts({ current: baseline(18, NOW), last: baseline(24, NOW - HOUR), today: null, dropC: 6, riseC: 6 });
    expect(hit[0]).toMatchObject({ direction: 'drop', deltaC: -6 });
    const miss = detectShifts({ current: baseline(18.1, NOW), last: baseline(24, NOW - HOUR), today: null, dropC: 6, riseC: 6 });
    expect(miss).toEqual([]);
  });

  it('同一份快照不跟自己比', () => {
    const same = baseline(20, NOW);
    expect(detectShifts({ current: same, last: same, today: same, dropC: 1, riseC: 1 })).toEqual([]);
  });

  it('阈值为 0 不触发，没有当前气温返回空', () => {
    expect(detectShifts({ current: baseline(18, NOW), last: baseline(24, NOW - HOUR), today: null, dropC: 0, riseC: 0 })).toEqual([]);
    expect(detectShifts({ current: null, last: baseline(24, NOW - HOUR), today: null, dropC: 6, riseC: 6 })).toEqual([]);
  });
});

describe('localDateKey 与 renderShift', () => {
  it('按操作者时区换日', () => {
    expect(localDateKey(at('2026-11-12T23:30:00+08:00'), 'Asia/Shanghai')).toBe('2026-11-12');
    expect(localDateKey(at('2026-11-12T00:30:00+08:00'), 'UTC')).toBe('2026-11-11');
  });

  const finding = {
    direction: 'drop' as const,
    deltaC: -9.8,
    fromC: 24,
    toC: 14.2,
    fromAtMs: at('2026-11-12T06:00:00+08:00'),
    reference: 'last' as const,
  };

  it('正文写清变化、天气与参照', () => {
    const text = renderShift(finding, { city: '临沂', timezone: 'Asia/Shanghai', condition: '阴', providerName: '中央气象台' });
    expect(text).toContain('气温骤降（临沂）：24°C → 14.2°C（-9.8°C）');
    expect(text).toContain('当前阴');
    expect(text).toContain('对照上一次取数（06:00）');
    expect(text).toContain('数据源：中央气象台。');
  });

  it('升温带正号，没有天气现象时不写「当前」', () => {
    const text = renderShift({ ...finding, direction: 'rise', deltaC: 7, toC: 31, reference: 'today' }, { timezone: 'Asia/Shanghai' });
    expect(text).toContain('+7°C');
    expect(text).toContain('当天第一次取数');
    expect(text).not.toContain('当前');
  });

  it('坏时区不抛', () => {
    expect(shiftClock(finding.fromAtMs, 'Not/AZone')).toBe('--:--');
  });
});

describe('inQuietWindow', () => {
  it('23→7 跨夜：含 23、3、6:59，不含 7 点与正午', () => {
    expect(inQuietWindow(at('2026-11-12T23:00:00+08:00'), 'Asia/Shanghai', 23, 7)).toBe(true);
    expect(inQuietWindow(at('2026-11-13T03:00:00+08:00'), 'Asia/Shanghai', 23, 7)).toBe(true);
    expect(inQuietWindow(at('2026-11-13T06:59:00+08:00'), 'Asia/Shanghai', 23, 7)).toBe(true);
    expect(inQuietWindow(at('2026-11-13T07:00:00+08:00'), 'Asia/Shanghai', 23, 7)).toBe(false);
    expect(inQuietWindow(NOON, 'Asia/Shanghai', 23, 7)).toBe(false);
  });

  it('同日时段 13→17：含 13 点，不含 17 点', () => {
    expect(inQuietWindow(at('2026-11-12T13:00:00+08:00'), 'Asia/Shanghai', 13, 17)).toBe(true);
    expect(inQuietWindow(at('2026-11-12T17:00:00+08:00'), 'Asia/Shanghai', 13, 17)).toBe(false);
  });

  it('起止相同不启用，按操作者时区判', () => {
    expect(inQuietWindow(at('2026-11-12T08:00:00+08:00'), 'Asia/Shanghai', 8, 8)).toBe(false);
    const sameMoment = at('2026-11-12T23:30:00+08:00');
    expect(inQuietWindow(sameMoment, 'Asia/Shanghai', 23, 7)).toBe(true);
    expect(inQuietWindow(sameMoment, 'UTC', 23, 7)).toBe(false);
  });

  it('localHour 是 12，parseQuietHour 只认 0–23', () => {
    expect(localHour(NOON, 'Asia/Shanghai')).toBe(12);
    expect(parseQuietHour(9, 23)).toBe(9);
    expect(parseQuietHour('7', 23)).toBe(7);
    expect(parseQuietHour(24, 23)).toBe(23);
    expect(parseQuietHour(-1, 23)).toBe(23);
    expect(parseQuietHour('abc', 7)).toBe(7);
  });
});
