/**
 * 天气 World：
 * - 启动时取一次，之后在本地凌晨 00:00 起算的整点时次轮询；
 * - 「现在天气」「未来天气」每轮都投递，旧的那条未投递事件先撤回；
 * - 「天气预警」只在新增、解除或等级变化时投递，避免重复报警；
 * - 正文全部按外部事件投递：数据源写的文本不能被当成我们自己的话；
 * - 三类信息至少保留一项，全关时自动恢复「现在天气」；未来时次同理，全关保留 24 小时；
 * - 另可打开「每晚推送」，到点递一条明天的天气加当前生效预警；
 * - 「天气预警」还能开「即时通知」：按分钟单独拉预警，有变化立即投递。
 */
import { fileURLToPath } from 'node:url';
import type {
  EventEnvelope,
  EventTag,
  PushOptions,
  ToolDef,
  World,
  WorldHost,
  WorldWebUiDecl,
} from 'cortico/core/types.ts';
import { nowIso } from 'cortico/core/util.ts';
import {
  normalizeHorizons,
  normalizeSections,
  needsCoordinates,
  parseAlertMinutes,
  parseDetailMode,
  parseNightlyTime,
  parseProvider,
  parseRefreshHours,
  providerHasAlerts,
  providerLabel,
  weatherConfigGroups,
  withTrimmedText,
  type WeatherConfigSection,
} from './config.ts';
import { SECRET_NAMES } from './credentials.ts';
import { alertsSignature } from './alerts.ts';
import { makeFetchJson } from './http.ts';
import { fetchAlertsOnly, fetchWeather, type AlertPoll } from './providers/index.ts';
import { formatDateKey, formatLocalDateTime, nextSlotAt, nextWallClockAt, tomorrowNoonMs } from './location.ts';
import { renderAlerts, renderForecast, renderNextDay, renderNow, renderWeatherError } from './model-text.ts';
import type { DetailMode, FetchJson, HorizonHours, WeatherSnapshot } from './types.ts';

const ENV_PROMPT_FILE = fileURLToPath(new URL('./ENV_PROMPT.md', import.meta.url));
const TICK_MS = 30_000;
const CACHE_TTL_MS = 10 * 60_000;
/** 取数失败后不必等到下一个时次；间隔小于它时仍按时次走。 */
const RETRY_AFTER_FAILURE_MS = 10 * 60_000;

/** 全部工具的声明；实例按开关返回其中的子集，自描述始终列出全部。 */
export const WEATHER_TOOL_DECLS: ReadonlyArray<Omit<ToolDef, 'handler'>> = [
  {
    name: 'weather_now',
    description:
      'Read the latest current weather for the configured location: condition, temperature, feels-like, humidity, wind, precipitation and pressure when the provider supplies them. Read-only.',
    tags: ['read'],
    parameters: { type: 'object', additionalProperties: false, properties: {} },
  },
  {
    name: 'weather_forecast',
    description:
      'Read the latest forecast at the enabled horizons among roughly 1, 6, 12, 24 and 48 hours ahead for the configured location. The receipt states whether each value is hourly, 3-hourly or a daily day/night period.',
    tags: ['read'],
    parameters: { type: 'object', additionalProperties: false, properties: {} },
  },
  {
    name: 'weather_alerts',
    description:
      'Read the active weather alerts for the configured location. Alerts are normalized to the China Meteorological Administration four-level system (blue, yellow, orange, red); a provider without alerts is reported as such.',
    tags: ['read'],
    parameters: { type: 'object', additionalProperties: false, properties: {} },
  },
];

type ToolFailure = { text: string; failed: true };

export interface WeatherWorldOptions {
  cfg: WeatherConfigSection;
  timezone: string;
  /** 测试注入。 */
  now?: () => number;
  secret?: (name: string) => string;
  /** 测试注入：跳过真实网络，直接给一份快照。 */
  fetchSnapshot?: (cfg: WeatherConfigSection, nowMs: number) => Promise<WeatherSnapshot>;
  /** 测试注入：预警即时通知的取数。 */
  fetchAlerts?: (cfg: WeatherConfigSection, nowMs: number) => Promise<AlertPoll>;
  /** 测试注入：适配器网络层。 */
  fetchJson?: FetchJson;
  /** 装配层写回配置；自动经纬度解析成功后回填。 */
  persist?: (patch: Partial<WeatherConfigSection>) => void;
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

const pad2 = (n: number): string => String(n).padStart(2, '0');

function formatNightlyTime(time: { hour: number; minute: number }): string {
  return `${pad2(time.hour)}:${pad2(time.minute)}`;
}

export class WeatherWorld implements World {
  readonly id = 'weather';

  private host: WorldHost | null = null;
  private timer: NodeJS.Timeout | null = null;
  private running = false;
  private nextDueAt = Number.POSITIVE_INFINITY;
  private armedHours = 0;
  private nightlyDueAt = Number.POSITIVE_INFINITY;
  private armedNightly = '';
  private alertDueAt = Number.POSITIVE_INFINITY;
  private armedAlert = '';
  private snapshot: WeatherSnapshot | null = null;
  private snapshotKey = '';
  private refreshing: Promise<void> | null = null;
  private snapshotRequest: Promise<WeatherSnapshot> | null = null;
  private snapshotRequestKey = '';
  private pendingNow: number | null = null;
  private pendingForecast: number | null = null;
  private lastAlertSignature: string | null = null;
  private lastConfigKey = '';
  private lastRefreshError: string | null = null;
  private readonly warned = new Set<string>();
  private readonly clock: () => number;
  private readonly secret: (name: string) => string;
  private readonly fetchJson: FetchJson;

  constructor(private readonly opts: WeatherWorldOptions) {
    this.clock = opts.now ?? Date.now;
    this.secret = opts.secret ?? (() => '');
    this.fetchJson = opts.fetchJson ?? makeFetchJson();
  }

  /** 配置的读视图：字符串都去掉首尾空白，多打一个空格不影响地名查找与报错文案。 */
  private get cfg(): WeatherConfigSection {
    return withTrimmedText(this.opts.cfg);
  }

  /** 事件正文用详略与时次开关；工具回执只跟随时次，要素永远写全。 */
  private display(): { nowDetail: DetailMode; forecastDetail: DetailMode; hours: readonly HorizonHours[] } {
    const cfg = this.cfg;
    return {
      nowDetail: parseDetailMode(cfg.nowDetail),
      forecastDetail: parseDetailMode(cfg.forecastDetail),
      hours: normalizeHorizons(cfg).hours,
    };
  }

  envPromptVars(): Record<string, string> {
    return {};
  }

  tools(): ToolDef[] {
    const sections = normalizeSections(this.cfg);
    const decl = (name: string): Omit<ToolDef, 'handler'> => {
      const found = WEATHER_TOOL_DECLS.find((tool) => tool.name === name);
      if (!found) throw new Error(`缺少工具声明：${name}`);
      return found;
    };
    const tools: ToolDef[] = [];
    if (sections.now) {
      tools.push({ ...decl('weather_now'), handler: async () => this.toolNow() });
    }
    if (sections.forecast) {
      tools.push({ ...decl('weather_forecast'), handler: async () => this.toolForecast() });
    }
    if (sections.alerts) {
      tools.push({ ...decl('weather_alerts'), handler: async () => this.toolAlerts() });
    }
    return tools;
  }

  webUi(language?: string): WorldWebUiDecl {
    const zh = language !== 'en';
    const lang = language === 'en' ? 'en' : 'zh';
    const cfg = this.cfg;
    const provider = parseProvider(cfg.provider);
    const display = this.display();
    const detailName = (mode: DetailMode): string =>
      mode === 'brief' ? (zh ? '简略' : 'brief') : zh ? '详细' : 'detailed';
    return {
      label: zh ? '天气' : 'Weather',
      config: weatherConfigGroups(lang),
      badges: [
        { label: zh ? '数据源' : 'Provider', value: providerLabel(provider, lang), tone: 'plain' },
        { label: zh ? '位置' : 'Location', value: cfg.city || cfg.province || '-', tone: 'plain' },
        {
          label: zh ? '取数时次' : 'Slots',
          value: zh ? `00:00 起每 ${parseRefreshHours(cfg.requestEvery)} 小时` : `every ${parseRefreshHours(cfg.requestEvery)}h from 00:00`,
          tone: 'plain',
        },
        {
          label: zh ? '详略' : 'Detail',
          value: `${zh ? '现在' : 'now'} ${detailName(display.nowDetail)} · ${zh ? '未来' : 'fc'} ${detailName(display.forecastDetail)}`,
          tone: 'plain',
        },
        {
          label: zh ? '时次' : 'Horizons',
          value: `${display.hours.join('/')} h`,
          tone: 'plain',
        },
        {
          label: zh ? '每晚推送' : 'Nightly',
          value: cfg.nightlyPush ? formatNightlyTime(parseNightlyTime(cfg.nightlyPushTime)) : (zh ? '关闭' : 'off'),
          tone: 'plain',
        },
      ],
      panels: [
        {
          id: 'settings',
          title: zh ? '天气开关' : 'Weather switches',
          description: zh
            ? '现在天气、天气预报、天气预警各一张卡片，至少保留一项；未来的五个时次至少保留一个。详略与时次只作用于主动投递的事件。'
            : 'Current, forecast and alerts each have their own card, at least one stays on; at least one forecast horizon stays on. Detail level and horizons apply to delivered events.',
        },
        {
          id: 'source',
          title: zh ? '数据源和推送地区' : 'Provider and region',
          description: zh
            ? '选数据源，填它需要的省市与凭证；区县查不到时有的数据源会回退到所属地级市。'
            : 'Pick a provider and fill the province/city and credentials it needs; providers that only know prefecture-level cities fall back.',
        },
      ],
      invoke: (panel, method) => this.invokePanel(panel, method),
      promptDocs: [
        {
          key: 'worlds.weather.envPrompt',
          title: zh ? '天气 · 环境提示词' : 'Weather · environment prompt',
          description: zh ? '说明天气事件、工具和数据源限制。' : 'What the weather events, tools and provider limits are.',
          path: ENV_PROMPT_FILE,
          role: 'envPrompt',
          vars: [],
        },
      ],
    };
  }

  /** 两个面板的数据接口；开关与凭证仍由面板通过 setConfig 写回。 */
  private async invokePanel(panel: string, method: string): Promise<unknown> {
    if (panel !== 'settings' && panel !== 'source') throw new Error(`未知面板：${panel}`);
    if (method === 'state') {
      const cfg = this.cfg;
      const sections = normalizeSections(cfg);
      const horizons = normalizeHorizons(cfg);
      return {
        showNow: sections.now,
        showForecast: sections.forecast,
        showAlerts: sections.alerts,
        coerced: sections.coerced,
        nowDetail: parseDetailMode(cfg.nowDetail),
        forecastDetail: parseDetailMode(cfg.forecastDetail),
        horizon1h: cfg.horizon1h === true,
        horizon6h: cfg.horizon6h === true,
        horizon12h: cfg.horizon12h === true,
        horizon24h: cfg.horizon24h === true,
        horizon48h: cfg.horizon48h === true,
        horizonHours: horizons.hours,
        horizonsCoerced: horizons.coerced,
        provider: parseProvider(cfg.provider),
        location: cfg.city || cfg.province || '-',
        interval: parseRefreshHours(cfg.requestEvery),
        autoGeocode: cfg.autoGeocode === true,
        alertPush: cfg.alertPush === true,
        alertEvery: parseAlertMinutes(cfg.alertEvery),
        nightlyPush: cfg.nightlyPush,
        nightlyPushTime: formatNightlyTime(parseNightlyTime(cfg.nightlyPushTime)),
        nextFetchAt: Number.isFinite(this.nextDueAt)
          ? formatLocalDateTime(this.nextDueAt, this.opts.timezone)
          : null,
        // 第二页「数据源和推送地区」与凭证：原样回给面板，写回仍走 setConfig。
        province: cfg.province ?? '',
        city: cfg.city ?? '',
        latitude: cfg.latitude,
        longitude: cfg.longitude,
        nmcStationId: cfg.nmcStationId ?? '',
        qweatherHost: cfg.qweatherHost ?? '',
        cmaUserId: cfg.cmaUserId ?? '',
        cmaApiKey: cfg.cmaApiKey ?? '',
        cmaStationId: cfg.cmaStationId ?? '',
        cmaDataCode: cfg.cmaDataCode ?? '',
        cmaElements: cfg.cmaElements ?? '',
        apihzId: cfg.apihzId ?? '',
        apihzKey: cfg.apihzKey ?? '',
        qweatherKey: cfg.qweatherKey ?? '',
        pirateWeatherKey: cfg.pirateWeatherKey ?? '',
      };
    }
    if (method === 'preview') return this.previewState();
    if (method === 'refresh') {
      await this.refreshNow(true);
      return this.previewState();
    }
    throw new Error(`未知方法：${method}`);
  }

  private previewState(): Record<string, unknown> {
    const snapshot = this.snapshot;
    const cfg = this.cfg;
    const display = this.display();
    return {
      available: Boolean(snapshot),
      fetchedAt: snapshot ? formatLocalDateTime(snapshot.fetchedAtMs, snapshot.timezone) : null,
      provider: snapshot?.providerName ?? providerLabel(parseProvider(cfg.provider), 'zh'),
      location: snapshot?.location.city ?? (cfg.city || cfg.province || '-'),
      coordinates:
        snapshot &&
        needsCoordinates(snapshot.provider) &&
        snapshot.location.latitude !== undefined &&
        snapshot.location.longitude !== undefined
          ? `${snapshot.location.latitude.toFixed(4)}, ${snapshot.location.longitude.toFixed(4)}`
          : null,
      now: snapshot ? renderNow(snapshot, display.nowDetail) : null,
      forecast: snapshot ? renderForecast(snapshot, display.forecastDetail, display.hours) : null,
      alerts: snapshot ? renderAlerts(snapshot) : null,
      error: this.lastRefreshError,
    };
  }

  async start(host: WorldHost): Promise<void> {
    this.host = host;
    this.running = true;
    this.pendingNow = null;
    this.pendingForecast = null;
    this.lastAlertSignature = null;
    this.lastConfigKey = '';
    this.lastRefreshError = null;
    this.warned.clear();
    this.armNextFetch(this.clock());
    this.armNightly(this.clock());
    this.armAlert(this.clock());
    // 启动不阻塞模型循环；网络失败只记日志，下一轮再试。
    void this.refreshNow(true);
    this.schedule();
  }

  async stop(): Promise<void> {
    this.running = false;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.host = null;
    this.pendingNow = null;
    this.pendingForecast = null;
    this.snapshot = null;
    this.snapshotKey = '';
    this.nextDueAt = Number.POSITIVE_INFINITY;
    this.armedHours = 0;
    this.nightlyDueAt = Number.POSITIVE_INFINITY;
    this.armedNightly = '';
    this.alertDueAt = Number.POSITIVE_INFINITY;
    this.armedAlert = '';
  }

  private schedule(): void {
    if (!this.running) return;
    this.timer = setTimeout(() => {
      void this.tick()
        .catch(() => {})
        .finally(() => this.schedule());
    }, TICK_MS);
    this.timer.unref?.();
  }

  private async tick(): Promise<void> {
    if (!this.running || !this.host) return;
    if (parseRefreshHours(this.cfg.requestEvery) !== this.armedHours) this.armNextFetch(this.clock());
    if (this.nightlyKey() !== this.armedNightly) this.armNightly(this.clock());
    if (this.alertKey() !== this.armedAlert) this.armAlert(this.clock());
    if (this.clock() >= this.nextDueAt) await this.refreshNow(true);
    if (this.clock() >= this.nightlyDueAt) await this.runNightlyPush();
    if (this.clock() >= this.alertDueAt) await this.runAlertPoll();
  }

  /** 取数排在本地 00:00 起算的整点时次；刚失败过时提前重试。 */
  private armNextFetch(nowMs: number): void {
    const hours = parseRefreshHours(this.cfg.requestEvery);
    this.armedHours = hours;
    const slot = nextSlotAt(nowMs, this.opts.timezone, hours);
    this.nextDueAt = this.lastRefreshError ? Math.min(slot, nowMs + RETRY_AFTER_FAILURE_MS) : slot;
  }

  /** 开关或时刻变了就重新排；关掉时不再排。 */
  private nightlyKey(): string {
    const cfg = this.cfg;
    if (!cfg.nightlyPush) return 'off';
    const time = parseNightlyTime(cfg.nightlyPushTime);
    return formatNightlyTime(time);
  }

  private armNightly(nowMs: number): void {
    this.armedNightly = this.nightlyKey();
    const cfg = this.cfg;
    if (!cfg.nightlyPush) {
      this.nightlyDueAt = Number.POSITIVE_INFINITY;
      return;
    }
    const time = parseNightlyTime(cfg.nightlyPushTime);
    this.nightlyDueAt = nextWallClockAt(nowMs, this.opts.timezone, time.hour, time.minute);
  }

  /** 「即时通知」的开关与间隔；预警或即时通知关着时不排。 */
  private alertKey(): string {
    const cfg = this.cfg;
    if (!cfg.alertPush || !normalizeSections(cfg).alerts) return 'off';
    return `${parseAlertMinutes(cfg.alertEvery)}m`;
  }

  private armAlert(nowMs: number): void {
    const key = this.alertKey();
    this.armedAlert = key;
    this.alertDueAt =
      key === 'off' ? Number.POSITIVE_INFINITY : nowMs + parseAlertMinutes(this.cfg.alertEvery) * 60_000;
  }

  /** 按分钟单独拉一次预警；有变化才投递，和整轮取数共用同一份签名。 */
  private async runAlertPoll(): Promise<void> {
    const nowMs = this.clock();
    this.armAlert(nowMs);
    const cfg = this.cfg;
    if (!cfg.alertPush || !normalizeSections(cfg).alerts) return;
    const provider = parseProvider(cfg.provider);
    if (!providerHasAlerts(provider)) {
      this.warnOnce(
        `alert-poll:${provider}`,
        `${providerLabel(provider, 'zh')} 不提供天气预警，「即时通知」不会取数。`,
      );
      return;
    }
    try {
      const poll = this.opts.fetchAlerts
        ? await this.opts.fetchAlerts(cfg, nowMs)
        : await fetchAlertsOnly({
            cfg,
            sections: normalizeSections(cfg),
            timezone: this.opts.timezone,
            nowMs,
            secret: (name) => this.secret(name),
            fetchJson: this.fetchJson,
          });
      if (!this.running || !this.host) return;
      const signature = alertsSignature(poll.alerts);
      if (signature === this.lastAlertSignature) return;
      this.lastAlertSignature = signature;
      const view = {
        alerts: poll.alerts,
        ...(poll.alertsNote ? { alertsNote: poll.alertsNote } : {}),
        providerName: poll.providerName,
        timezone: this.opts.timezone,
        location: { province: cfg.province, city: cfg.city },
        capabilities: { alerts: true },
      };
      await this.push(this.host, 'weather.alert', renderAlerts(view), { trigger: 'flush' }, undefined, {
        provider,
        count: poll.alerts.length,
        instant: true,
      });
    } catch (error) {
      this.warnOnce(`alert-poll:${message(error)}`, `天气预警即时通知取数失败：${message(error)}`);
    }
  }

  /** 每晚推送：明天的天气加当前生效中的预警，一天一次。 */
  private async runNightlyPush(): Promise<void> {
    const nowMs = this.clock();
    this.armNightly(nowMs);
    const cfg = this.cfg;
    const sections = normalizeSections(cfg);
    if (!sections.forecast && !sections.alerts) {
      this.warnOnce('nightly-empty', '「每晚推送」开着，但「未来天气」和「天气预警」都关了，没有内容可投递。');
      return;
    }
    try {
      const snapshot = await this.loadSnapshot(false);
      if (!this.running || !this.host) return;
      const date = formatDateKey(tomorrowNoonMs(nowMs, this.opts.timezone), this.opts.timezone);
      const text = renderNextDay(snapshot, sections, this.display().forecastDetail);
      await this.push(this.host, 'weather.next_day', text, { trigger: 'flush' }, undefined, {
        provider: snapshot.provider,
        date,
        nightly: true,
      });
    } catch (error) {
      this.warnOnce(`nightly:${message(error)}`, `天气每晚推送失败：${message(error)}`);
    }
  }

  /** 立即取一次；并发调用复用同一次刷新。 */
  refreshNow(force = true): Promise<void> {
    if (this.refreshing) return this.refreshing;
    const promise = this.doRefresh(force)
      .catch((error: unknown) => {
        this.lastRefreshError = message(error);
        this.warnOnce(`refresh:${message(error)}`, `天气刷新失败：${message(error)}`);
      })
      .finally(() => {
        if (this.refreshing === promise) this.refreshing = null;
        this.armNextFetch(this.clock());
      });
    this.refreshing = promise;
    return promise;
  }

  private async doRefresh(force: boolean): Promise<void> {
    const cfg = this.cfg;
    const key = this.configKey();
    if (key !== this.lastConfigKey) {
      const hadConfig = this.lastConfigKey !== '';
      this.lastConfigKey = key;
      this.lastAlertSignature = null;
      this.pendingNow = null;
      this.pendingForecast = null;
      if (hadConfig) this.warned.clear();
    }

    const sections = normalizeSections(cfg);
    if (sections.coerced) {
      this.warnOnce('toggles', '天气设置里三项都关了；已自动保留「现在天气」。');
    }
    const display = this.display();
    if (normalizeHorizons(cfg).coerced) {
      this.warnOnce('horizons', '未来天气的五个时次都关了；已自动保留「24 小时后」。');
    }

    const snapshot = await this.loadSnapshot(force);
    this.lastRefreshError = null;
    this.persistResolvedCoordinates(snapshot);
    if (!this.running || !this.host) return;
    const host = this.host;

    if (sections.now) {
      if (snapshot.capabilities.now && snapshot.now) {
        await this.pushReplace(host, 'weather.now', renderNow(snapshot, display.nowDetail), 'piggyback', 'now', ['snapshot']);
      } else {
        this.warnOnce(`now:${snapshot.provider}`, `${snapshot.providerName} 没有返回当前天气。`);
      }
    }

    if (sections.forecast) {
      if (snapshot.capabilities.forecast && snapshot.horizons.length > 0) {
        const text = renderForecast(snapshot, display.forecastDetail, display.hours);
        await this.pushReplace(host, 'weather.forecast', text, 'piggyback', 'forecast', ['snapshot']);
      } else if (!snapshot.capabilities.forecast) {
        this.warnOnce(`forecast:${snapshot.provider}`, `${snapshot.providerName} 不提供未来预报。`);
      }
    }

    if (sections.alerts) {
      if (snapshot.capabilities.alerts) {
        const signature = alertsSignature(snapshot.alerts);
        if (signature !== this.lastAlertSignature) {
          this.lastAlertSignature = signature;
          await this.push(host, 'weather.alert', renderAlerts(snapshot), { trigger: 'flush' }, undefined, {
            provider: snapshot.provider,
            count: snapshot.alerts.length,
          });
        }
      } else {
        this.warnOnce(
          `alerts:${snapshot.provider}`,
          snapshot.alertsNote ?? `${snapshot.providerName} 不提供天气预警。`,
        );
      }
    }
  }

  private async loadSnapshot(force: boolean): Promise<WeatherSnapshot> {
    const cfg = this.cfg;
    const key = this.configKey();
    const nowAt = this.clock();
    if (!force && this.snapshot && this.snapshotKey === key && nowAt - this.snapshot.fetchedAtMs < CACHE_TTL_MS) {
      return this.snapshot;
    }
    if (this.snapshotRequest && this.snapshotRequestKey === key) return this.snapshotRequest;

    const request = this.opts.fetchSnapshot
      ? this.opts.fetchSnapshot(cfg, nowAt)
      : fetchWeather({
          cfg,
          sections: normalizeSections(cfg),
          timezone: this.opts.timezone,
          nowMs: nowAt,
          secret: (name) => this.secret(name),
          fetchJson: this.fetchJson,
        });
    this.snapshotRequest = request;
    this.snapshotRequestKey = key;
    try {
      const snapshot = await request;
      if (this.snapshotRequest === request) {
        this.snapshot = snapshot;
        this.snapshotKey = key;
      }
      return snapshot;
    } finally {
      if (this.snapshotRequest === request) {
        this.snapshotRequest = null;
        this.snapshotRequestKey = '';
      }
    }
  }

  /** 自动解析成功后把经纬度写回配置，改地址时不会继续沿用旧城市的值。 */
  private persistResolvedCoordinates(snapshot: WeatherSnapshot): void {
    const cfg = this.cfg;
    if (!cfg.autoGeocode || !needsCoordinates(snapshot.provider)) return;
    const latitude = snapshot.location.latitude;
    const longitude = snapshot.location.longitude;
    if (latitude === undefined || longitude === undefined) return;
    const round = (value: number): number => Math.round(value * 10_000) / 10_000;
    const nextLatitude = round(latitude);
    const nextLongitude = round(longitude);
    if (Math.abs(nextLatitude - cfg.latitude) < 0.00005 && Math.abs(nextLongitude - cfg.longitude) < 0.00005) return;
    try {
      this.opts.persist?.({ latitude: nextLatitude, longitude: nextLongitude });
      this.lastConfigKey = this.configKey();
      this.snapshotKey = this.lastConfigKey;
    } catch (error) {
      this.warnOnce(`persist-coordinates:${message(error)}`, `回填经纬度失败：${message(error)}`);
    }
  }

  /** 工具调用：优先用 10 分钟内的缓存；请求失败时退回上一次同配置的快照。 */
  private async snapshotForTool(): Promise<WeatherSnapshot> {
    const key = this.configKey();
    try {
      return await this.loadSnapshot(false);
    } catch (error) {
      if (this.snapshot && this.snapshotKey === key) return this.snapshot;
      throw error;
    }
  }

  private async toolNow(): Promise<string | ToolFailure> {
    try {
      return renderNow(await this.snapshotForTool());
    } catch (error) {
      return { text: renderWeatherError(message(error)), failed: true };
    }
  }

  private async toolForecast(): Promise<string | ToolFailure> {
    try {
      const snapshot = await this.snapshotForTool();
      if (!snapshot.capabilities.forecast) {
        return snapshot.limitations[0] ?? `${snapshot.providerName} 不提供未来预报。`;
      }
      // 详略开关只影响主动投递的事件；工具回执把要素写全，时次仍跟开关。
      return renderForecast(snapshot, 'detailed', this.display().hours);
    } catch (error) {
      return { text: renderWeatherError(message(error)), failed: true };
    }
  }

  private async toolAlerts(): Promise<string | ToolFailure> {
    try {
      const snapshot = await this.snapshotForTool();
      if (!snapshot.capabilities.alerts) {
        return snapshot.alertsNote ?? `${snapshot.providerName} 不提供天气预警。`;
      }
      return renderAlerts(snapshot);
    } catch (error) {
      return { text: renderWeatherError(message(error)), failed: true };
    }
  }

  /** 新一条现在/未来天气投递前，撤回上一条还没投递的同类型事件。 */
  private async pushReplace(
    host: WorldHost,
    type: string,
    text: string,
    trigger: PushOptions['trigger'],
    slot: 'now' | 'forecast',
    tags: readonly EventTag[],
  ): Promise<void> {
    const previous = slot === 'now' ? this.pendingNow : this.pendingForecast;
    if (slot === 'now') this.pendingNow = null;
    else this.pendingForecast = null;
    if (previous !== null && host.withdrawPending) {
      try {
        await host.withdrawPending(previous);
      } catch (error) {
        this.warnOnce(`withdraw:${type}`, `撤回上一条天气事件失败：${message(error)}`);
      }
    }
    const envelope = await this.push(host, type, text, { trigger }, tags, undefined);
    if (slot === 'now') this.pendingNow = envelope?.cursor ?? null;
    else this.pendingForecast = envelope?.cursor ?? null;
  }

  private async push(
    host: WorldHost,
    type: string,
    text: string,
    opts: PushOptions,
    tags: readonly EventTag[] | undefined,
    meta: Record<string, unknown> | undefined,
  ): Promise<EventEnvelope | null> {
    try {
      return await host.pushEvent(
        {
          type,
          ts: nowIso(this.opts.timezone),
          source: this.id,
          // 天气现象、预警标题等都是数据源写的文本，必须走外部事件框定，不能当成我们自己的话。
          origin: 'external',
          senderKey: this.id,
          text,
          ...(tags ? { tags } : {}),
          ...(meta ? { meta } : {}),
        },
        opts,
      );
    } catch (error) {
      this.warnOnce(`push:${type}:${message(error)}`, `天气事件投递失败：${message(error)}`);
      return null;
    }
  }

  /** 配置或凭证变化时，缓存与预警去重都要重新开始。 */
  private configKey(): string {
    const cfg = this.cfg;
    return JSON.stringify([
      parseProvider(cfg.provider),
      cfg.province,
      cfg.city,
      cfg.latitude,
      cfg.longitude,
      cfg.autoGeocode,
      cfg.qweatherHost,
      cfg.nmcStationId,
      this.secret(SECRET_NAMES.cmaUserId),
      this.secret(SECRET_NAMES.cmaApiKey),
      cfg.cmaUserId,
      cfg.cmaApiKey,
      cfg.cmaStationId,
      cfg.cmaDataCode,
      cfg.cmaElements,
      this.secret(SECRET_NAMES.apihzId),
      this.secret(SECRET_NAMES.apihzKey),
      cfg.apihzId,
      cfg.apihzKey,
      this.secret(SECRET_NAMES.qweatherKey),
      cfg.qweatherKey,
      this.secret(SECRET_NAMES.pirateWeatherKey),
      cfg.pirateWeatherKey,
    ]);
  }

  private warnOnce(key: string, text: string): void {
    if (this.warned.has(key)) return;
    this.warned.add(key);
    this.host?.log.warn(text);
  }
}
