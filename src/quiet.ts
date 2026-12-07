/**
 * 免打扰时段。时段按操作者所在时区算，起止相同表示不启用。
 *
 * 只做时间判断：不读配置、不碰网络，单测固定时刻与时区即可。
 */

/** 归一化成 0–23 的整点；认不出时退回给定的默认值。 */
export function parseQuietHour(value: unknown, fallback: number): number {
  const n = Number(value);
  if (!Number.isInteger(n) || n < 0 || n > 23) return fallback;
  return n;
}

const clampHour = (value: number): number => {
  if (!Number.isFinite(value)) return 0;
  return Math.min(23, Math.max(0, Math.trunc(value)));
};

/** 某一时刻在指定时区是几点（0–23）。 */
export function localHour(atMs: number, timezone: string): number {
  try {
    const hour = new Intl.DateTimeFormat('en-US', {
      timeZone: timezone,
      hour: '2-digit',
      hour12: false,
    }).format(new Date(atMs));
    return Number(hour) % 24;
  } catch {
    return new Date(atMs).getHours();
  }
}

/**
 * 此刻是否落在免打扰时段。
 *
 * `from < to` 是同日时段（13→17），`from > to` 跨夜（23→7）；
 * `from === to` 视为不启用，免得「23 到 23」被理解成一整天静音。
 */
export function inQuietWindow(atMs: number, timezone: string, fromHour: number, toHour: number): boolean {
  const from = clampHour(fromHour);
  const to = clampHour(toHour);
  if (from === to) return false;
  const hour = localHour(atMs, timezone);
  return from < to ? hour >= from && hour < to : hour >= from || hour < to;
}
