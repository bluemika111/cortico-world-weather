/**
 * 「天气」的两个面板，在 World 页各占一个页签：
 * 「天气开关」（settings）：现在天气、天气预报、天气预警三张独立卡片，外加推送与取数（请求间隔、每晚推送），
 * 下方展示上一次成功取到的数据并可手动刷新一次；三项开关至少保留一项，只剩最后一项时那一项不能关。
 * 「数据源和推送地区」（source）：数据源、省市与经纬度、凭证。
 */
import type { WebUiCheckbox, WebUiPanel, WebUiPanelContext } from 'cortico/web/shared/client-panel.ts';

type SectionKey = 'showNow' | 'showForecast' | 'showAlerts';
type HorizonKey = 'horizon1h' | 'horizon6h' | 'horizon12h' | 'horizon24h' | 'horizon48h';
type DetailKey = 'nowDetail' | 'forecastDetail';
type TextKey =
  | 'province'
  | 'city'
  | 'nmcStationId'
  | 'qweatherHost'
  | 'cmaUserId'
  | 'cmaApiKey'
  | 'cmaStationId'
  | 'cmaDataCode'
  | 'cmaElements'
  | 'apihzId'
  | 'apihzKey'
  | 'qweatherKey'
  | 'pirateWeatherKey';

interface State {
  showNow: boolean;
  showForecast: boolean;
  showAlerts: boolean;
  coerced?: boolean;
  alertPush?: boolean;
  alertEvery?: number;
  nowDetail?: string;
  forecastDetail?: string;
  horizon1h?: boolean;
  horizon6h?: boolean;
  horizon12h?: boolean;
  horizon24h?: boolean;
  horizon48h?: boolean;
  horizonHours?: number[];
  horizonsCoerced?: boolean;
  provider: string;
  location: string;
  interval: number;
  autoGeocode?: boolean;
  nightlyPush?: boolean;
  nightlyPushTime?: string;
  nextFetchAt?: string | null;
  province?: string;
  city?: string;
  latitude?: number;
  longitude?: number;
  nmcStationId?: string;
  qweatherHost?: string;
  cmaUserId?: string;
  cmaApiKey?: string;
  cmaStationId?: string;
  cmaDataCode?: string;
  cmaElements?: string;
  apihzId?: string;
  apihzKey?: string;
  qweatherKey?: string;
  pirateWeatherKey?: string;
}

interface Preview {
  available: boolean;
  fetchedAt: string | null;
  provider: string;
  location: string;
  coordinates: string | null;
  now: string | null;
  forecast: string | null;
  alerts: string | null;
  error: string | null;
}

const KEYS: readonly SectionKey[] = ['showNow', 'showForecast', 'showAlerts'];
const HORIZON_KEYS: readonly HorizonKey[] = ['horizon1h', 'horizon6h', 'horizon12h', 'horizon24h', 'horizon48h'];
const DETAIL_VALUES = ['brief', 'detailed'] as const;
const DETAIL_KEYS: readonly DetailKey[] = ['nowDetail', 'forecastDetail'];
const TEXT_KEYS: readonly TextKey[] = [
  'province', 'city', 'nmcStationId', 'qweatherHost',
  'cmaUserId', 'cmaApiKey', 'cmaStationId', 'cmaDataCode', 'cmaElements',
  'apihzId', 'apihzKey', 'qweatherKey', 'pirateWeatherKey',
];
const CRED_KEYS = [
  'cmaUserId', 'cmaApiKey', 'cmaStationId', 'cmaDataCode', 'cmaElements',
  'apihzId', 'apihzKey', 'qweatherKey', 'pirateWeatherKey',
] as const;
const PROVIDER_ORDER = ['nmc', 'cma', 'apihz', 'tencent', 'qweather', 'openmeteo', 'pirate'] as const;

// 配置页按用途拆成六组；写配置必须提到声明了该字段的那一组，否则服务端会忽略。
const GROUP_OF: Record<string, string> = {
  showNow: 'world:weather.now',
  nowDetail: 'world:weather.now',
  showForecast: 'world:weather.forecast',
  forecastDetail: 'world:weather.forecast',
  horizon1h: 'world:weather.forecast',
  horizon6h: 'world:weather.forecast',
  horizon12h: 'world:weather.forecast',
  horizon24h: 'world:weather.forecast',
  horizon48h: 'world:weather.forecast',
  showAlerts: 'world:weather.alerts',
  alertPush: 'world:weather.alerts',
  alertEvery: 'world:weather.alerts',
  requestEvery: 'world:weather.schedule',
  nightlyPush: 'world:weather.schedule',
  nightlyPushTime: 'world:weather.schedule',
  provider: 'world:weather',
  province: 'world:weather',
  city: 'world:weather',
  autoGeocode: 'world:weather',
  latitude: 'world:weather',
  longitude: 'world:weather',
  nmcStationId: 'world:weather',
  qweatherHost: 'world:weather',
  cmaUserId: 'world:weather.credentials',
  cmaApiKey: 'world:weather.credentials',
  cmaStationId: 'world:weather.credentials',
  cmaDataCode: 'world:weather.credentials',
  cmaElements: 'world:weather.credentials',
  apihzId: 'world:weather.credentials',
  apihzKey: 'world:weather.credentials',
  qweatherKey: 'world:weather.credentials',
  pirateWeatherKey: 'world:weather.credentials',
};

const PROVIDER_NAMES: Record<string, { zh: string; en: string }> = {
  nmc: { zh: '中央气象台', en: 'NMC / CMA' },
  cma: { zh: '中国气象数据网', en: 'China Meteorological Data' },
  apihz: { zh: '接口盒子', en: 'APIHZ' },
  tencent: { zh: '腾讯天气', en: 'Tencent Weather' },
  qweather: { zh: '和风天气', en: 'QWeather' },
  openmeteo: { zh: 'Open-Meteo', en: 'Open-Meteo' },
  pirate: { zh: 'Pirate Weather', en: 'Pirate Weather' },
};

// 中国气象数据网只有观测资料，Open-Meteo 没有预警端点。
const providerHasAlerts = (id: string): boolean => id !== 'cma' && id !== 'openmeteo';

const TEXT = {
  zh: {
    loading: '正在读取当前设置…',
    ready: '设置已读取。',
    failed: '读取失败',
    saving: '正在保存…',
    saved: '已保存。下一次取数会按新设置投递。',
    blocked: '至少保留一项；只剩这一项时不能关闭。',
    coerced: '之前三项都关着，已自动保留「现在天气」；现在可以重新打开其它项。',
    nowTitle: '现在天气',
    nowDesc: '最近一次成功取到的实况；关掉后不投递，weather_now 工具也会收起。',
    forecastTitle: '天气预报',
    forecastDesc: '未来 1/6/12/24/48 小时里已开启的时次；关掉后不投递，weather_forecast 工具也会收起。',
    alertsTitle: '天气预警',
    alertsDesc: '生效中的预警，等级统一为中央气象台体系；只在新增、解除或等级变化时投递。',
    instant: '即时通知：单独按分钟查一次预警',
    instantTitle: '打开后按下面的分钟数单独请求预警，比取数时次勤得多；有新增、解除或等级变化时立即投递。',
    instantEvery: '即时通知间隔（分钟）',
    instantOn: (minutes: number) => `每 ${minutes} 分钟单独查一次预警；有变化立即投递。`,
    instantOff: '打开后会按设定的分钟数单独查预警，比整轮取数更及时。',
    instantUnsupported: '该数据源不提供天气预警，「即时通知」不可用。',
    instantBadEvery: '间隔要写成 1–60 的整数分钟。',
    scheduleTitle: '推送与取数',
    scheduleDesc: '取数排在本地凌晨 00:00 起算的整点时次；每晚推送一天一次。',
    every: '请求间隔（小时）',
    everyNote: '1–48。6 小时即 00:00、06:00、12:00、18:00 各取一次；改完立即重排。',
    badEvery: '请求间隔要是 1–48 的整数。',
    nextFetch: '下次取数',
    nightly: '每晚推送明天的天气和当前预警',
    nightlyTitle: '到设定时刻投递一条「明天天气 + 当前生效中的预警」，一天一次。明天天气跟随「天气预报」开关，预警跟随「天气预警」开关。',
    nightlyTime: '推送时刻（HH:mm）',
    nightlyBadTime: '时刻要写成 HH:mm，例如 20:00。',
    nightlyBlocked: '「天气预报」和「天气预警」都关了，每晚推送没有内容可投递。',
    detailNow: '现在天气写到什么程度',
    detailForecast: '天气预报写到什么程度',
    detailBrief: '简略',
    detailDetailed: '详细',
    detailNote: '详略只作用于主动投递的事件；weather_now、weather_forecast 工具的回执仍把要素写全。',
    horizonTitle: '投递哪些时次',
    horizonNote: '至少留一个；五个都关时自动保留「24 小时后」。关闭的时次不再投递，weather_forecast 也只返回剩下的时次。',
    horizonBlocked: '五个时次至少留一个；只剩这一个时不能关闭。',
    horizonsCoerced: '之前五个时次都关着，已自动保留「24 小时后」；现在可以重新打开其它时次。',
    sourceTitle: '数据源',
    sourceDesc: '中央气象台、腾讯天气、接口盒子按名称查地名；Open-Meteo、Pirate Weather、和风天气按省市解析经纬度。',
    provider: '数据源',
    location: '位置',
    regionTitle: '推送地区',
    regionDesc: '天气按这里的地点取。只认到地级市的数据源会自动回退，并在正文里写明实际查询地名。',
    province: '省 / 直辖市',
    city: '城市 / 区县',
    autoGeocode: '自动解析经纬度',
    autoGeocodeHint: '按省市解析并回填经纬度；改地址不会沿用旧城市。关闭后以手填值为准。',
    latitude: '纬度',
    longitude: '经度',
    badCoordinate: '纬度要在 -90–90，经度要在 -180–180。',
    station: '中央气象台城市代码（可选）',
    stationHint: '留空按省市自动查找，例如北京是 Wqsps。',
    qhost: '和风天气 · API Host',
    qhostHint: '控制台里这个项目的 Host；403 时优先检查这里。',
    credsTitle: '数据源凭证',
    credsDesc: '只有被选中的数据源需要填；密钥留空时使用部署 .env 里已配置的值。',
    labels: {
      showNow: '投递现在天气',
      showForecast: '投递天气预报',
      showAlerts: '投递天气预警',
    },
    horizonLabels: {
      horizon1h: '1 小时后',
      horizon6h: '6 小时后',
      horizon12h: '12 小时后',
      horizon24h: '24 小时后',
      horizon48h: '48 小时后',
    },
    credLabels: {
      cmaUserId: '中国气象数据网 · 用户 ID',
      cmaApiKey: '中国气象数据网 · 密钥 / 密码',
      cmaStationId: '中国气象数据网 · 台站号',
      cmaDataCode: '中国气象数据网 · 资料代码',
      cmaElements: '中国气象数据网 · 要素列表',
      apihzId: '接口盒子 · 用户 ID',
      apihzKey: '接口盒子 · 通讯密钥',
      qweatherKey: '和风天气 · API KEY',
      pirateWeatherKey: 'Pirate Weather · API KEY',
    },
    lastTitle: '上一次获取',
    lastDesc: '最近一次成功取到的数据；不会为了展示再请求互联网。',
    lastLoading: '正在读取上一次的数据…',
    lastEmpty: '还没有取到数据；点「刷新一次」或等待下一次轮询。',
    lastFetched: '获取时间',
    coordinates: '经纬度',
    lastError: '最近一次错误',
    refresh: '刷新一次',
    refreshing: '正在请求天气数据…',
    refreshFailed: '刷新失败',
  },
  en: {
    loading: 'Reading current settings…',
    ready: 'Settings loaded.',
    failed: 'Failed to read',
    saving: 'Saving…',
    saved: 'Saved. The next fetch uses these settings.',
    blocked: 'At least one section must stay on; the last one cannot be turned off.',
    coerced: 'All three were off, so current weather was restored. You can turn the others back on now.',
    nowTitle: 'Current weather',
    nowDesc: 'The last successful observation; turning it off stops delivery and drops the weather_now tool.',
    forecastTitle: 'Forecast',
    forecastDesc: 'The enabled 1/6/12/24/48-hour horizons; turning it off stops delivery and drops the weather_forecast tool.',
    alertsTitle: 'Weather alerts',
    alertsDesc: 'Active alerts normalized to the CMA levels; delivered only when they appear, clear or change level.',
    instant: 'Instant notifications: check alerts every few minutes',
    instantTitle: 'When on, alerts are requested separately every few minutes, far more often than the fetch slots; anything new, cleared or re-levelled is delivered at once.',
    instantEvery: 'Instant notification interval (minutes)',
    instantOn: (minutes: number) => `Checks alerts every ${minutes} minutes; delivered at once when they change.`,
    instantOff: 'When on, alerts are checked separately, sooner than the regular fetch.',
    instantUnsupported: 'This provider has no weather alerts, so instant notifications are unavailable.',
    instantBadEvery: 'The interval must be a whole number of minutes from 1 to 60.',
    scheduleTitle: 'Push and fetch',
    scheduleDesc: 'Fetches sit on slots counted from local midnight; the nightly push runs once a day.',
    every: 'Refresh interval (hours)',
    everyNote: '1–48. Every 6 hours means 00:00, 06:00, 12:00 and 18:00; changes re-arm the schedule immediately.',
    badEvery: 'The interval must be a whole number from 1 to 48.',
    nextFetch: 'Next fetch',
    nightly: 'Nightly push of tomorrow weather and current alerts',
    nightlyTitle:
      'At the set time, deliver one event with tomorrow weather plus the alerts in force, once a day. Tomorrow weather follows the forecast switch, alerts follow the alert switch.',
    nightlyTime: 'Push time (HH:mm)',
    nightlyBadTime: 'Write the time as HH:mm, for example 20:00.',
    nightlyBlocked: 'Forecast and alerts are both off, so the nightly push has nothing to deliver.',
    detailNow: 'Detail level of current weather',
    detailForecast: 'Detail level of the forecast',
    detailBrief: 'Brief',
    detailDetailed: 'Detailed',
    detailNote: 'Detail level applies to delivered events only; weather_now and weather_forecast receipts always list every element.',
    horizonTitle: 'Which horizons to deliver',
    horizonNote: 'At least one stays on; with all five off, 24 hours is kept. A closed horizon is not delivered and weather_forecast returns only the remaining ones.',
    horizonBlocked: 'At least one horizon must stay on; the last one cannot be turned off.',
    horizonsCoerced: 'All five horizons were off, so 24 hours was kept. You can turn the others back on now.',
    sourceTitle: 'Provider',
    sourceDesc: 'NMC, Tencent and APIHZ look places up by name; Open-Meteo, Pirate Weather and QWeather resolve coordinates from province and city.',
    provider: 'Provider',
    location: 'Location',
    regionTitle: 'Region',
    regionDesc: 'Weather is fetched for this place. Providers that only know prefecture-level cities fall back and say so in the text.',
    province: 'Province / municipality',
    city: 'City / district',
    autoGeocode: 'Auto-resolve coordinates',
    autoGeocodeHint: 'Resolve and fill coordinates from province and city; changing the address does not keep the old city. Turn off to use the numbers below.',
    latitude: 'Latitude',
    longitude: 'Longitude',
    badCoordinate: 'Latitude must be -90–90 and longitude -180–180.',
    station: 'NMC city code (optional)',
    stationHint: 'Leave empty to resolve from province and city; Beijing is Wqsps.',
    qhost: 'QWeather · API Host',
    qhostHint: 'The API Host shown in the QWeather console for this project; check it first on 403.',
    credsTitle: 'Provider credentials',
    credsDesc: 'Only the selected provider needs these; an empty key falls back to the value already in the deployment .env.',
    labels: {
      showNow: 'Deliver current weather',
      showForecast: 'Deliver the forecast',
      showAlerts: 'Deliver weather alerts',
    },
    horizonLabels: {
      horizon1h: '1 hour ahead',
      horizon6h: '6 hours ahead',
      horizon12h: '12 hours ahead',
      horizon24h: '24 hours ahead',
      horizon48h: '48 hours ahead',
    },
    credLabels: {
      cmaUserId: 'China Meteorological Data · user ID',
      cmaApiKey: 'China Meteorological Data · key / password',
      cmaStationId: 'China Meteorological Data · station ID',
      cmaDataCode: 'China Meteorological Data · data code',
      cmaElements: 'China Meteorological Data · elements',
      apihzId: 'APIHZ · user ID',
      apihzKey: 'APIHZ · key',
      qweatherKey: 'QWeather · API KEY',
      pirateWeatherKey: 'Pirate Weather · API KEY',
    },
    lastTitle: 'Last fetch',
    lastDesc: 'The last successfully fetched data; displaying it does not call the provider again.',
    lastLoading: 'Reading the last fetch…',
    lastEmpty: 'No data yet. Press “Refresh once” or wait for the next poll.',
    lastFetched: 'Fetched',
    coordinates: 'Coordinates',
    lastError: 'Last error',
    refresh: 'Refresh once',
    refreshing: 'Requesting weather data…',
    refreshFailed: 'Refresh failed',
  },
} as const;

/** 只负责第一页：三张开关卡片 + 推送与取数 + 上一次获取。 */
export const settingsPanel: WebUiPanel = {
  mount: async (ctx: WebUiPanelContext) => {
    const S = ctx.language === 'en' ? TEXT.en : TEXT.zh;
    const status = ctx.ui.msgline(S.loading);
    ctx.root.append(status);

    const lastCard = ctx.ui.sheet({ title: S.lastTitle, desc: S.lastDesc });
    const refreshButton = ctx.ui.button(S.refresh, { variant: 'primary' });
    const lastMeta = ctx.ui.msgline(S.lastLoading);
    const lastBody = ctx.ui.h('pre', 'mono');
    lastBody.style.whiteSpace = 'pre-wrap';
    lastBody.style.overflow = 'auto';
    lastBody.style.maxHeight = '420px';
    lastCard.body.append(refreshButton, lastMeta, lastBody);
    ctx.root.append(lastCard.el);

    let state: State;
    try {
      state = await ctx.invoke<State>('state');
    } catch (error) {
      status.textContent = `${S.failed}: ${String(error)}`;
      status.classList.add('bad');
      lastMeta.textContent = `${S.failed}: ${String(error)}`;
      lastMeta.classList.add('bad');
      return;
    }
    const initialStatus = (): string => {
      if (state.coerced) return S.coerced;
      return state.horizonsCoerced ? S.horizonsCoerced : S.ready;
    };
    status.textContent = initialStatus();
    status.classList.remove('bad');

    const writeConfig = async (key: string, value: boolean | string | number): Promise<boolean> => {
      try {
        await ctx.setConfig(GROUP_OF[key] ?? 'world:weather', { [`worlds.weather.${key}`]: value });
        status.classList.remove('bad');
        status.textContent = S.saved;
        void ctx.refresh();
        return true;
      } catch (error) {
        status.textContent = `${S.failed}: ${String(error)}`;
        status.classList.add('bad');
        return false;
      }
    };
    const beginSave = (): void => {
      status.classList.remove('bad');
      status.textContent = S.saving;
    };

    const boxes = {} as Record<SectionKey, WebUiCheckbox>;
    const blocked = (key: SectionKey): boolean => !KEYS.some((other) => other !== key && boxes[other]?.checked);
    const horizonBoxes = {} as Record<HorizonKey, WebUiCheckbox>;
    const blockedHorizon = (key: HorizonKey): boolean =>
      !HORIZON_KEYS.some((other) => other !== key && horizonBoxes[other]?.checked);
    const nightlyBox = ctx.ui.checkbox(S.nightly, {
      checked: state.nightlyPush === true,
      title: S.nightlyTitle,
      onChange: async (checked) => {
        beginSave();
        if (!(await writeConfig('nightlyPush', checked))) nightlyBox.setChecked(!checked);
        updateDisabled();
      },
    });
    const nightlyNote = ctx.ui.msgline(S.nightlyTitle);

    const updateDisabled = () => {
      for (const key of KEYS) {
        const box = boxes[key];
        if (box) box.input.disabled = box.checked && blocked(key);
      }
      for (const key of HORIZON_KEYS) {
        const box = horizonBoxes[key];
        if (box) box.input.disabled = box.checked && blockedHorizon(key);
      }
      const nothingToSay = !boxes.showForecast?.checked && !boxes.showAlerts?.checked;
      nightlyNote.textContent = nightlyBox.checked && nothingToSay ? S.nightlyBlocked : S.nightlyTitle;
      const supported = providerHasAlerts(state.provider);
      instantBox.input.disabled = !supported;
      instantEvery.disabled = !supported || !instantBox.checked;
      instantNote.textContent = !supported
        ? S.instantUnsupported
        : instantBox.checked
          ? S.instantOn(state.alertEvery ?? 5)
          : S.instantOff;
    };

    const persist = async (key: SectionKey, checked: boolean) => {
      if (!checked && blocked(key)) {
        boxes[key].setChecked(true);
        status.textContent = S.blocked;
        status.classList.add('bad');
        updateDisabled();
        return;
      }
      beginSave();
      if (!(await writeConfig(key, checked))) boxes[key].setChecked(!checked);
      updateDisabled();
    };

    const nowCard = ctx.ui.sheet({ title: S.nowTitle, desc: S.nowDesc });
    const forecastCard = ctx.ui.sheet({ title: S.forecastTitle, desc: S.forecastDesc });
    const alertsCard = ctx.ui.sheet({ title: S.alertsTitle, desc: S.alertsDesc });
    const scheduleCard = ctx.ui.sheet({ title: S.scheduleTitle, desc: S.scheduleDesc });
    ctx.root.append(nowCard.el, forecastCard.el, alertsCard.el, scheduleCard.el);

    boxes.showNow = ctx.ui.checkbox(S.labels.showNow, {
      checked: state.showNow,
      onChange: (checked) => void persist('showNow', checked),
    });
    boxes.showForecast = ctx.ui.checkbox(S.labels.showForecast, {
      checked: state.showForecast,
      onChange: (checked) => void persist('showForecast', checked),
    });
    boxes.showAlerts = ctx.ui.checkbox(S.labels.showAlerts, {
      checked: state.showAlerts,
      onChange: (checked) => void persist('showAlerts', checked),
    });
    nowCard.body.append(boxes.showNow.el);
    forecastCard.body.append(boxes.showForecast.el);
    alertsCard.body.append(boxes.showAlerts.el);

    // 「即时通知」：按分钟单独拉预警；数据源不提供预警时禁用。
    const instantBox = ctx.ui.checkbox(S.instant, {
      checked: state.alertPush === true,
      title: S.instantTitle,
      onChange: async (checked) => {
        beginSave();
        if (!(await writeConfig('alertPush', checked))) instantBox.setChecked(!checked);
        updateDisabled();
      },
    });
    const instantEvery = ctx.ui.input({
      type: 'number',
      value: String(state.alertEvery ?? 5),
      onChange: async (value) => {
        const minutes = Number(value);
        if (!Number.isInteger(minutes) || minutes < 1 || minutes > 60) {
          status.textContent = S.instantBadEvery;
          status.classList.add('bad');
          instantEvery.value = String(state.alertEvery ?? 5);
          return;
        }
        if (minutes === state.alertEvery) return;
        beginSave();
        if (!(await writeConfig('alertEvery', minutes))) instantEvery.value = String(state.alertEvery ?? 5);
      },
    });
    instantEvery.min = '1';
    instantEvery.max = '60';
    const instantNote = ctx.ui.msgline('');
    alertsCard.body.append(instantBox.el, ctx.ui.field(S.instantEvery, instantEvery), instantNote);

    // 详略只决定投递事件的正文长度；工具回执始终写全要素。
    const detailSelects = {} as Record<DetailKey, HTMLSelectElement>;
    const detailValue = (key: DetailKey, from: State): string => (from[key] === 'brief' ? 'brief' : 'detailed');
    const detailSelect = (key: DetailKey): HTMLSelectElement => {
      const select = ctx.ui.select({
        value: detailValue(key, state),
        options: DETAIL_VALUES.map((value) => ({
          value,
          label: value === 'brief' ? S.detailBrief : S.detailDetailed,
        })),
        onChange: async (value) => {
          beginSave();
          if (!(await writeConfig(key, value))) select.value = detailValue(key, state);
        },
      });
      detailSelects[key] = select;
      return select;
    };
    nowCard.body.append(ctx.ui.field(S.detailNow, detailSelect('nowDetail')));
    nowCard.body.append(ctx.ui.msgline(S.detailNote));

    // 五个时次各自开关，至少留一个；World 侧的兜底同样是保留 24 小时。
    const persistHorizon = async (key: HorizonKey, checked: boolean): Promise<void> => {
      if (!checked && blockedHorizon(key)) {
        horizonBoxes[key].setChecked(true);
        status.textContent = S.horizonBlocked;
        status.classList.add('bad');
        updateDisabled();
        return;
      }
      beginSave();
      if (!(await writeConfig(key, checked))) horizonBoxes[key].setChecked(!checked);
      updateDisabled();
    };

    forecastCard.body.append(ctx.ui.field(S.detailForecast, detailSelect('forecastDetail')));
    forecastCard.body.append(ctx.ui.section(S.horizonTitle, S.horizonNote));
    for (const key of HORIZON_KEYS) {
      const box = ctx.ui.checkbox(S.horizonLabels[key], {
        checked: state[key] === true,
        onChange: (checked) => void persistHorizon(key, checked),
      });
      horizonBoxes[key] = box;
      forecastCard.body.append(box.el);
    }

    const nextFetchLine = ctx.ui.msgline('');
    const renderNextFetch = (next: State): void => {
      nextFetchLine.textContent = next.nextFetchAt ? `${S.nextFetch}: ${next.nextFetchAt}` : '';
    };
    renderNextFetch(state);

    const intervalInput = ctx.ui.input({
      type: 'number',
      value: String(state.interval),
      onChange: async (value) => {
        const hours = Number(value);
        if (!Number.isInteger(hours) || hours < 1 || hours > 48) {
          status.textContent = S.badEvery;
          status.classList.add('bad');
          intervalInput.value = String(state.interval);
          return;
        }
        if (hours === state.interval) return;
        beginSave();
        if (!(await writeConfig('requestEvery', hours))) intervalInput.value = String(state.interval);
      },
    });
    intervalInput.min = '1';
    intervalInput.max = '48';
    scheduleCard.body.append(ctx.ui.field(S.every, intervalInput));
    scheduleCard.body.append(ctx.ui.msgline(S.everyNote));
    scheduleCard.body.append(nextFetchLine);

    // 每晚推送不属于「至少保留一项」的三项，开关和时刻单独一组。
    const nightlyTime = ctx.ui.input({
      type: 'text',
      value: state.nightlyPushTime ?? '20:00',
      placeholder: '20:00',
      onCommit: async (value) => {
        const text = value.trim();
        if (!/^\d{1,2}:\d{2}$/.test(text)) {
          status.textContent = S.nightlyBadTime;
          status.classList.add('bad');
          return;
        }
        beginSave();
        if (!(await writeConfig('nightlyPushTime', text))) nightlyTime.value = state.nightlyPushTime ?? '20:00';
      },
    });
    scheduleCard.body.append(nightlyBox.el, ctx.ui.field(S.nightlyTime, nightlyTime), nightlyNote);

    updateDisabled();

    const renderPreview = (preview: Preview) => {
      lastMeta.classList.remove('bad');
      if (!preview.available) {
        lastBody.textContent = '';
        lastMeta.textContent = preview.error ? `${S.lastError}: ${preview.error}` : S.lastEmpty;
        if (preview.error) lastMeta.classList.add('bad');
        return;
      }
      const meta = [
        `${S.lastFetched}: ${preview.fetchedAt ?? '-'}`,
        `${S.provider}: ${preview.provider}`,
        `${S.location}: ${preview.location}`,
      ];
      if (preview.coordinates) meta.push(`${S.coordinates}: ${preview.coordinates}`);
      if (preview.error) meta.push(`${S.lastError}: ${preview.error}`);
      lastMeta.textContent = meta.join(' · ');
      lastMeta.classList.toggle('bad', Boolean(preview.error));
      lastBody.textContent = [preview.now, preview.forecast, preview.alerts]
        .filter((value): value is string => Boolean(value))
        .join('\n\n');
    };

    async function loadPreview(): Promise<void> {
      try {
        renderPreview(await ctx.invoke<Preview>('preview'));
      } catch (error) {
        lastMeta.textContent = `${S.failed}: ${String(error)}`;
        lastMeta.classList.add('bad');
      }
    }

    const refresh = async () => {
      refreshButton.disabled = true;
      lastMeta.classList.remove('bad');
      lastMeta.textContent = S.refreshing;
      try {
        renderPreview(await ctx.invoke<Preview>('refresh'));
        status.classList.remove('bad');
        status.textContent = S.saved;
      } catch (error) {
        lastMeta.textContent = `${S.refreshFailed}: ${String(error)}`;
        lastMeta.classList.add('bad');
      } finally {
        refreshButton.disabled = false;
      }
    };

    refreshButton.addEventListener('click', () => void refresh(), { signal: ctx.signal });

    // 配置页或另一页改了详略/时次/间隔时，同步卡片与顶部徽标。
    const applyState = (next: State) => {
      const changed =
        next.provider !== state.provider ||
        next.location !== state.location ||
        next.interval !== state.interval ||
        next.nightlyPush !== state.nightlyPush ||
        next.nightlyPushTime !== state.nightlyPushTime ||
        detailValue('nowDetail', next) !== detailValue('nowDetail', state) ||
        detailValue('forecastDetail', next) !== detailValue('forecastDetail', state) ||
        (next.horizonHours ?? []).join(',') !== (state.horizonHours ?? []).join(',');
      state = next;
      for (const key of KEYS) {
        if (boxes[key].checked !== next[key]) boxes[key].setChecked(next[key]);
      }
      for (const key of HORIZON_KEYS) {
        if (horizonBoxes[key].checked !== (next[key] === true)) horizonBoxes[key].setChecked(next[key] === true);
      }
      for (const key of DETAIL_KEYS) {
        const value = detailValue(key, next);
        if (detailSelects[key].value !== value) detailSelects[key].value = value;
      }
      if (nightlyBox.checked !== (next.nightlyPush === true)) nightlyBox.setChecked(next.nightlyPush === true);
      if (instantBox.checked !== (next.alertPush === true)) instantBox.setChecked(next.alertPush === true);
      if (document.activeElement !== instantEvery) instantEvery.value = String(next.alertEvery ?? 5);
      if (document.activeElement !== nightlyTime) nightlyTime.value = next.nightlyPushTime ?? '20:00';
      if (document.activeElement !== intervalInput) intervalInput.value = String(next.interval);
      updateDisabled();
      renderNextFetch(next);
      if (changed) void ctx.refresh();
    };
    const syncState = async () => {
      try {
        applyState(await ctx.invoke<State>('state'));
      } catch {
        // 轮询失败不覆盖面板上已有的数据。
      }
    };

    void loadPreview();
    ctx.interval(() => void syncState(), 5_000);
    ctx.interval(() => void loadPreview(), 15_000);
  },
};

/** 只负责第二页：数据源、推送地区与凭证。 */
export const sourcePanel: WebUiPanel = {
  mount: async (ctx: WebUiPanelContext) => {
    const S = ctx.language === 'en' ? TEXT.en : TEXT.zh;
    const status = ctx.ui.msgline(S.loading);
    const sourceCard = ctx.ui.sheet({ title: S.sourceTitle, desc: S.sourceDesc });
    const regionCard = ctx.ui.sheet({ title: S.regionTitle, desc: S.regionDesc });
    const credsCard = ctx.ui.foldSheet('weather-credentials', { title: S.credsTitle, desc: S.credsDesc });
    ctx.root.append(status, sourceCard.el, regionCard.el, credsCard.el);

    let state: State;
    try {
      state = await ctx.invoke<State>('state');
    } catch (error) {
      status.textContent = `${S.failed}: ${String(error)}`;
      status.classList.add('bad');
      return;
    }
    status.textContent = S.ready;
    status.classList.remove('bad');

    const writeConfig = async (key: string, value: string | number | boolean): Promise<boolean> => {
      try {
        await ctx.setConfig(GROUP_OF[key] ?? 'world:weather', { [`worlds.weather.${key}`]: value });
        status.classList.remove('bad');
        status.textContent = S.saved;
        void ctx.refresh();
        return true;
      } catch (error) {
        status.textContent = `${S.failed}: ${String(error)}`;
        status.classList.add('bad');
        return false;
      }
    };
    const beginSave = (): void => {
      status.classList.remove('bad');
      status.textContent = S.saving;
    };

    const providerName = (id: string): string =>
      PROVIDER_NAMES[id]?.[ctx.language === 'en' ? 'en' : 'zh'] ?? id;

    const providerSelect = ctx.ui.select({
      value: state.provider,
      options: PROVIDER_ORDER.map((id) => ({ value: id, label: providerName(id) })),
      onChange: async (value) => {
        beginSave();
        if (!(await writeConfig('provider', value))) providerSelect.value = state.provider;
      },
    });
    sourceCard.body.append(ctx.ui.field(S.provider, providerSelect));

    const textInputs = {} as Partial<Record<TextKey, HTMLInputElement>>;
    const textField = (host: HTMLElement, key: TextKey, label: string, hint?: string): void => {
      const input = ctx.ui.input({
        type: 'text',
        value: String(state[key] ?? ''),
        onChange: async (value) => {
          const next = value.trim();
          if (next === String(state[key] ?? '')) return;
          beginSave();
          if (!(await writeConfig(key, next))) input.value = String(state[key] ?? '');
        },
      });
      textInputs[key] = input;
      host.append(ctx.ui.field(label, input));
      if (hint) host.append(ctx.ui.msgline(hint));
    };

    textField(regionCard.body, 'province', S.province);
    textField(regionCard.body, 'city', S.city);
    const geocodeBox = ctx.ui.checkbox(S.autoGeocode, {
      checked: state.autoGeocode === true,
      title: S.autoGeocodeHint,
      onChange: async (checked) => {
        beginSave();
        if (!(await writeConfig('autoGeocode', checked))) geocodeBox.setChecked(!checked);
      },
    });
    regionCard.body.append(geocodeBox.el, ctx.ui.msgline(S.autoGeocodeHint));

    const numberField = (
      host: HTMLElement,
      key: 'latitude' | 'longitude',
      label: string,
      min: number,
      max: number,
    ): HTMLInputElement => {
      const input = ctx.ui.input({
        type: 'number',
        value: String(state[key] ?? ''),
        onChange: async (value) => {
          const n = Number(value);
          if (value.trim() === '' || !Number.isFinite(n) || n < min || n > max) {
            status.textContent = S.badCoordinate;
            status.classList.add('bad');
            input.value = String(state[key] ?? '');
            return;
          }
          beginSave();
          if (!(await writeConfig(key, n))) input.value = String(state[key] ?? '');
        },
      });
      input.min = String(min);
      input.max = String(max);
      input.step = '0.0001';
      host.append(ctx.ui.field(label, input));
      return input;
    };
    const latitudeInput = numberField(regionCard.body, 'latitude', S.latitude, -90, 90);
    const longitudeInput = numberField(regionCard.body, 'longitude', S.longitude, -180, 180);
    textField(regionCard.body, 'nmcStationId', S.station, S.stationHint);
    textField(regionCard.body, 'qweatherHost', S.qhost, S.qhostHint);

    for (const key of CRED_KEYS) textField(credsCard.body, key, S.credLabels[key]);

    // 面板打开着的时候，可能有人在配置页改了省市或经纬度。
    const applyState = (next: State) => {
      state = next;
      if (document.activeElement !== providerSelect) providerSelect.value = next.provider;
      if (geocodeBox.checked !== (next.autoGeocode === true)) geocodeBox.setChecked(next.autoGeocode === true);
      if (document.activeElement !== latitudeInput) latitudeInput.value = String(next.latitude ?? '');
      if (document.activeElement !== longitudeInput) longitudeInput.value = String(next.longitude ?? '');
      for (const key of TEXT_KEYS) {
        const input = textInputs[key];
        if (input && document.activeElement !== input) input.value = String(next[key] ?? '');
      }
    };
    ctx.interval(() => {
      void ctx
        .invoke<State>('state')
        .then(applyState)
        .catch(() => {
          // 轮询失败不覆盖面板上已有的值。
        });
    }, 5_000);
  },
};

export default { panels: { settings: settingsPanel, source: sourcePanel } };