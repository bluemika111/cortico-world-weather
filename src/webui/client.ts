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
  shiftPush?: boolean;
  shiftDropC?: number;
  shiftRiseC?: number;
  shiftGapMinutes?: number;
  shiftPollEvery?: number;
  quietPush?: boolean;
  quietFromHour?: number;
  quietToHour?: number;
  quietAlerts?: boolean;
  quietNow?: boolean;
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
  requestEvery?: number;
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

type NumberKey =
  | 'requestEvery'
  | 'alertEvery'
  | 'shiftPollEvery'
  | 'shiftDropC'
  | 'shiftRiseC'
  | 'shiftGapMinutes'
  | 'quietFromHour'
  | 'quietToHour';

/** 中英文案结构相同，只差字面量，所以统一放宽成两者的联合。 */
type Strings = (typeof TEXT)['zh'] | (typeof TEXT)['en'];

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
  requestEvery: 'world:weather.fetch',
  alertEvery: 'world:weather.fetch',
  shiftPollEvery: 'world:weather.fetch',
  nightlyPush: 'world:weather.push',
  nightlyPushTime: 'world:weather.push',
  quietPush: 'world:weather.push',
  quietFromHour: 'world:weather.push',
  quietToHour: 'world:weather.push',
  quietAlerts: 'world:weather.push',
  shiftPush: 'world:weather.push',
  shiftDropC: 'world:weather.push',
  shiftRiseC: 'world:weather.push',
  shiftGapMinutes: 'world:weather.push',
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
    // ---- 推送设置 ----
    quietTitle: '免打扰时段',
    quietDesc: '时段内不投递现在天气、未来天气与温度骤变；按操作者所在时区算，起止相同表示不启用。',
    quietPush: '免打扰',
    quietPushNote: '打开后按时段不投递现在天气、未来天气与温度骤变；数据照常更新，时段结束不补播。',
    quietDisabled: '免打扰关着，任何时间都投递。',
    quietFrom: '从（整点）',
    quietTo: '到（整点）',
    quietAlertsLabel: '免打扰也压掉天气预警',
    quietAlertsNote: '默认不压：夜里生效中的预警时间敏感，仍会投递，即时通知也照旧。',
    quietOff: '未启用',
    quietActive: (span: string) => `现在是免打扰（${span}），只更新比对照，不投递。`,
    quietIdle: (span: string) => `现在是正常投递（免打扰 ${span}）。`,
    shiftTitle: '温度骤变',
    shiftDesc: '相对「上一次取数（3 小时内）」或「当天第一次取数」涨跌超过阈值时投递一次；它只是温度变化，不代表官方预警。',
    shiftPush: '投递温度骤变',
    shiftPushNote: '打开后会按「拉取设置」里的实况轮询间隔额外取一次实况，只更新比对照，不投递现在天气。',
    shiftDrop: '骤降阈值（°C）',
    shiftRise: '骤升阈值（°C）',
    shiftGap: '最小间隔（分钟）',
    shiftOn: '阈值与冷却已生效；静音期间不投递，也不消耗冷却。',
    shiftOff: '打开后才会检测，同时启动「拉取设置」里的实况轮询。',
    nightlyDesc: '到点递一条「明天天气 + 当前生效预警」，一天一次；不受免打扰影响。',
    // ---- 拉取设置 ----
    fullTitle: '整轮取数',
    fullDesc: '按本地凌晨 00:00 起算的整点时次取一次，取到就投递现在天气与未来天气。',
    requestEvery: '取数间隔（小时）',
    requestEveryNote: '1–48，默认 6。6 小时即 00:00、06:00、12:00、18:00；改完立即重排。',
    alertEveryTitle: '预警即时通知',
    alertEveryDesc: '开关在「天气开关」页的预警卡片上；这里只定多久取一次。',
    alertEveryLabel: '取预警的间隔（分钟）',
    alertEveryNote: '只请求预警端点，比整轮取数便宜得多。',
    alertEveryOn: '即时通知已打开，会按上面的间隔取预警。',
    alertEveryOff: '即时通知关着，这项不起作用；打开后按上面的间隔取。',
    shiftPollTitle: '实况轮询',
    shiftPollDesc: '开关在「推送设置」页的温度骤变卡片上；这里只定多久取一次实况。',
    shiftPollLabel: '取实况的间隔（分钟）',
    shiftPollNote: '只用来更新气温比对照，不投递现在天气。',
    shiftPollOn: '温度骤变已打开，会按上面的间隔取实况。',
    shiftPollOff: '温度骤变关着，这项不起作用。',
    badRange: (min: number, max: number) => `要写成 ${min}–${max} 的整数。`,
    badTime: '时刻要写成 HH:mm，例如 20:00。',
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
    // ---- push settings ----
    quietTitle: 'Quiet hours',
    quietDesc: 'Current weather, forecast and shift events are not delivered inside this window, in your timezone. Equal start and end disables it.',
    quietPush: 'Quiet hours',
    quietPushNote: 'Current weather, forecast and shift events are not delivered inside the window; data still updates and nothing is replayed when the window ends.',
    quietDisabled: 'Quiet hours are off, so everything is delivered around the clock.',
    quietFrom: 'From (hour)',
    quietTo: 'Until (hour)',
    quietAlertsLabel: 'Quiet hours also silence alerts',
    quietAlertsNote: 'Off by default: an alert in force overnight is time-sensitive and still delivered, instant notifications included.',
    quietOff: 'off',
    quietActive: (span: string) => `Quiet now (${span}): only the reference updates, nothing is delivered.`,
    quietIdle: (span: string) => `Delivering normally (quiet hours ${span}).`,
    shiftTitle: 'Sharp temperature shift',
    shiftDesc: 'Deliver once when the temperature moves past the threshold against the previous fetch (within 3 hours) or the first fetch of the day. It is a measurement, not an official alert.',
    shiftPush: 'Deliver sharp shifts',
    shiftPushNote: 'Turning this on adds an observation poll at the interval set under Fetch settings; it only refreshes the reference and never delivers current weather.',
    shiftDrop: 'Drop threshold (°C)',
    shiftRise: 'Rise threshold (°C)',
    shiftGap: 'Minimum gap (minutes)',
    shiftOn: 'Thresholds and gap are active; quiet hours neither deliver nor consume the gap.',
    shiftOff: 'Off. Turning it on also starts the observation poll under Fetch settings.',
    nightlyDesc: 'Delivers tomorrow weather plus the alerts in force once a day; not affected by quiet hours.',
    // ---- fetch settings ----
    fullTitle: 'Full fetch',
    fullDesc: 'One fetch on the slots counted from local midnight; what it returns is delivered as current weather and forecast.',
    requestEvery: 'Fetch interval (hours)',
    requestEveryNote: '1–48, default 6. Every 6 hours means 00:00, 06:00, 12:00 and 18:00; changes re-arm the schedule immediately.',
    alertEveryTitle: 'Instant alert notifications',
    alertEveryDesc: 'The switch lives on the alert card under Weather switches; this only sets how often alerts are fetched.',
    alertEveryLabel: 'Alert fetch interval (minutes)',
    alertEveryNote: 'Hits the alert endpoint only, far cheaper than a full fetch.',
    alertEveryOn: 'Instant notifications are on; alerts are fetched at that interval.',
    alertEveryOff: 'Instant notifications are off, so this has no effect.',
    shiftPollTitle: 'Observation poll',
    shiftPollDesc: 'The switch lives on the shift card under Push settings; this only sets how often the observation is fetched.',
    shiftPollLabel: 'Observation interval (minutes)',
    shiftPollNote: 'Only refreshes the temperature reference; current weather is not delivered from it.',
    shiftPollOn: 'Sharp shifts are on; the observation is fetched at that interval.',
    shiftPollOff: 'Sharp shifts are off, so this has no effect.',
    badRange: (min: number, max: number) => `Write a whole number from ${min} to ${max}.`,
    badTime: 'Write the time as HH:mm, for example 20:00.',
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
/**
 * 三个面板共用的脚手架：读一次状态、写配置、5 秒轮询同步。
 * 每个面板自己决定卡片怎么摆，状态与写入路径保持一致。
 */
interface PanelKit {
  status: HTMLDivElement;
  state: State;
  writeConfig(key: string, value: string | number | boolean): Promise<boolean>;
  beginSave(): void;
  reject(text: string, input?: HTMLInputElement, restore?: string): void;
  watch(apply: (next: State) => void): void;
}

async function mountKit(ctx: WebUiPanelContext, S: Strings): Promise<PanelKit | null> {
  const status = ctx.ui.msgline(S.loading);
  let state: State;
  try {
    state = await ctx.invoke<State>('state');
  } catch (error) {
    status.textContent = `${S.failed}: ${String(error)}`;
    status.classList.add('bad');
    return null;
  }
  status.textContent = S.ready;
  status.classList.remove('bad');

  const kit: PanelKit = {
    status,
    state,
    async writeConfig(key, value) {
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
    },
    beginSave() {
      status.classList.remove('bad');
      status.textContent = S.saving;
    },
    reject(text, input, restore) {
      status.textContent = text;
      status.classList.add('bad');
      if (input && restore !== undefined) input.value = restore;
    },
    watch(apply) {
      ctx.interval(() => {
        void ctx
          .invoke<State>('state')
          .then((next) => {
            kit.state = next;
            apply(next);
          })
          .catch(() => {
            // 轮询失败不覆盖面板上已有的值。
          });
      }, 5_000);
    },
  };
  return kit;
}

/** 数字输入：越界就拒绝、还原，并说明范围。 */
function numberField(
  ctx: WebUiPanelContext,
  kit: PanelKit,
  S: Strings,
  host: HTMLElement,
  args: {
    label: string;
    key: NumberKey;
    min: number;
    max: number;
    note?: string;
    integer?: boolean;
  },
): HTMLInputElement {
  const current = String(kit.state[args.key] ?? '');
  const input = ctx.ui.input({
    type: 'number',
    value: current,
    onChange: async (value) => {
      const n = Number(value);
      const ok =
        value.trim() !== '' &&
        Number.isFinite(n) &&
        n >= args.min &&
        n <= args.max &&
        (args.integer === false || Number.isInteger(n));
      if (!ok) {
        kit.reject(S.badRange(args.min, args.max), input, String(kit.state[args.key] ?? ''));
        return;
      }
      if (n === kit.state[args.key]) return;
      kit.beginSave();
      if (!(await kit.writeConfig(args.key, n))) input.value = String(kit.state[args.key] ?? '');
    },
  });
  input.min = String(args.min);
  input.max = String(args.max);
  if (args.integer !== false) input.step = '1';
  host.append(ctx.ui.field(args.label, input));
  if (args.note) host.append(ctx.ui.msgline(args.note));
  return input;
}

/** 天气开关：三张卡片，各带自己的开关与选项；下方是上一次获取。 */
export const settingsPanel: WebUiPanel = {
  mount: async (ctx: WebUiPanelContext) => {
    const S = ctx.language === 'en' ? TEXT.en : TEXT.zh;
    const kit = await mountKit(ctx, S);
    if (!kit) {
      ctx.root.append(kitPlaceholder(ctx, S));
      return;
    }
    ctx.root.append(kit.status);
    let state = kit.state;

    const boxes = {} as Record<SectionKey, WebUiCheckbox>;
    const blocked = (key: SectionKey): boolean => !KEYS.some((other) => other !== key && boxes[other]?.checked);
    const horizonBoxes = {} as Record<HorizonKey, WebUiCheckbox>;
    const blockedHorizon = (key: HorizonKey): boolean =>
      !HORIZON_KEYS.some((other) => other !== key && horizonBoxes[other]?.checked);

    const updateDisabled = () => {
      for (const key of KEYS) {
        const box = boxes[key];
        if (box) box.input.disabled = box.checked && blocked(key);
      }
      for (const key of HORIZON_KEYS) {
        const box = horizonBoxes[key];
        if (box) box.input.disabled = box.checked && blockedHorizon(key);
      }
    };

    const persist = async (key: SectionKey, checked: boolean) => {
      if (!checked && blocked(key)) {
        boxes[key].setChecked(true);
        kit.reject(S.blocked);
        updateDisabled();
        return;
      }
      kit.beginSave();
      if (!(await kit.writeConfig(key, checked))) boxes[key].setChecked(!checked);
      updateDisabled();
    };

    const nowCard = ctx.ui.sheet({ title: S.nowTitle, desc: S.nowDesc });
    const forecastCard = ctx.ui.sheet({ title: S.forecastTitle, desc: S.forecastDesc });
    const alertsCard = ctx.ui.sheet({ title: S.alertsTitle, desc: S.alertsDesc });
    ctx.root.append(nowCard.el, forecastCard.el, alertsCard.el);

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
          kit.beginSave();
          if (!(await kit.writeConfig(key, value))) select.value = detailValue(key, kit.state);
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
        kit.reject(S.horizonBlocked);
        updateDisabled();
        return;
      }
      kit.beginSave();
      if (!(await kit.writeConfig(key, checked))) horizonBoxes[key].setChecked(!checked);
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

    // 「即时通知」开关留在预警卡片上；间隔在「拉取设置」里。
    const instantBox = ctx.ui.checkbox(S.instant, {
      checked: state.alertPush === true,
      title: S.instantTitle,
      onChange: async (checked) => {
        kit.beginSave();
        if (!(await kit.writeConfig('alertPush', checked))) instantBox.setChecked(!checked);
        updateDisabled();
      },
    });
    const instantNote = ctx.ui.msgline('');
    alertsCard.body.append(instantBox.el, instantNote);

    const updateInstant = () => {
      const supported = providerHasAlerts(state.provider);
      instantBox.input.disabled = !supported;
      instantNote.textContent = !supported
        ? S.instantUnsupported
        : instantBox.checked
          ? S.instantOn(state.alertEvery ?? 5)
          : S.instantOff;
    };
    updateInstant();
    updateDisabled();

    // ---- 上一次获取 ----
    const lastCard = ctx.ui.sheet({ title: S.lastTitle, desc: S.lastDesc });
    const refreshButton = ctx.ui.button(S.refresh, { variant: 'primary' });
    const lastMeta = ctx.ui.msgline(S.lastLoading);
    const lastBody = ctx.ui.h('pre', 'mono');
    lastBody.style.whiteSpace = 'pre-wrap';
    lastBody.style.overflow = 'auto';
    lastBody.style.maxHeight = '420px';
    lastCard.body.append(refreshButton, lastMeta, lastBody);
    ctx.root.append(lastCard.el);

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
        kit.status.classList.remove('bad');
        kit.status.textContent = S.saved;
      } catch (error) {
        lastMeta.textContent = `${S.refreshFailed}: ${String(error)}`;
        lastMeta.classList.add('bad');
      } finally {
        refreshButton.disabled = false;
      }
    };

    refreshButton.addEventListener('click', () => void refresh(), { signal: ctx.signal });

    void loadPreview();
    ctx.interval(() => void loadPreview(), 15_000);

    kit.watch((next) => {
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
      if (instantBox.checked !== (next.alertPush === true)) instantBox.setChecked(next.alertPush === true);
      updateInstant();
      updateDisabled();
    });
  },
};

/** 推送设置：免打扰、温度骤变、每晚推送。 */
export const pushPanel: WebUiPanel = {
  mount: async (ctx: WebUiPanelContext) => {
    const S = ctx.language === 'en' ? TEXT.en : TEXT.zh;
    const kit = await mountKit(ctx, S);
    if (!kit) {
      ctx.root.append(kitPlaceholder(ctx, S));
      return;
    }
    ctx.root.append(kit.status);

    const quietCard = ctx.ui.sheet({ title: S.quietTitle, desc: S.quietDesc });
    const shiftCard = ctx.ui.sheet({ title: S.shiftTitle, desc: S.shiftDesc });
    const nightlyCard = ctx.ui.sheet({ title: S.nightlyTitle, desc: S.nightlyDesc });
    ctx.root.append(quietCard.el, shiftCard.el, nightlyCard.el);

    // ---- 免打扰：先有总开关，关着时下面的整点设置不起作用 ----
    const quietBox = ctx.ui.checkbox(S.quietPush, {
      checked: kit.state.quietPush === true,
      title: S.quietPushNote,
      onChange: async (checked) => {
        kit.beginSave();
        if (!(await kit.writeConfig('quietPush', checked))) quietBox.setChecked(!checked);
        syncQuiet();
      },
    });
    quietCard.body.append(quietBox.el, ctx.ui.msgline(S.quietPushNote));

    const quietFrom = numberField(ctx, kit, S, quietCard.body, {
      label: S.quietFrom,
      key: 'quietFromHour',
      min: 0,
      max: 23,
    });
    const quietTo = numberField(ctx, kit, S, quietCard.body, {
      label: S.quietTo,
      key: 'quietToHour',
      min: 0,
      max: 23,
    });
    const quietAlertsBox = ctx.ui.checkbox(S.quietAlertsLabel, {
      checked: kit.state.quietAlerts === true,
      title: S.quietAlertsNote,
      onChange: async (checked) => {
        kit.beginSave();
        if (!(await kit.writeConfig('quietAlerts', checked))) quietAlertsBox.setChecked(!checked);
      },
    });
    const quietStatus = ctx.ui.msgline('');
    quietCard.body.append(quietAlertsBox.el, ctx.ui.msgline(S.quietAlertsNote), quietStatus);

    let quietState: State = kit.state;
    const renderQuiet = (next: State): void => {
      quietState = next;
      if (next.quietPush !== true) {
        quietStatus.textContent = S.quietDisabled;
        return;
      }
      const span =
        next.quietFromHour === next.quietToHour ? S.quietOff : `${next.quietFromHour}:00 → ${next.quietToHour}:00`;
      quietStatus.textContent = next.quietNow ? S.quietActive(span) : S.quietIdle(span);
    };
    const syncQuiet = (): void => {
      const on = quietBox.checked;
      quietFrom.disabled = !on;
      quietTo.disabled = !on;
      quietAlertsBox.input.disabled = !on;
      renderQuiet(quietState);
    };
    syncQuiet();

    // ---- 温度骤变 ----
    const shiftBox = ctx.ui.checkbox(S.shiftPush, {
      checked: kit.state.shiftPush === true,
      title: S.shiftPushNote,
      onChange: async (checked) => {
        kit.beginSave();
        if (!(await kit.writeConfig('shiftPush', checked))) shiftBox.setChecked(!checked);
        syncShift();
      },
    });
    shiftCard.body.append(shiftBox.el, ctx.ui.msgline(S.shiftPushNote));
    const dropInput = numberField(ctx, kit, S, shiftCard.body, {
      label: S.shiftDrop,
      key: 'shiftDropC',
      min: 1,
      max: 30,
      integer: false,
    });
    const riseInput = numberField(ctx, kit, S, shiftCard.body, {
      label: S.shiftRise,
      key: 'shiftRiseC',
      min: 1,
      max: 30,
      integer: false,
    });
    const gapInput = numberField(ctx, kit, S, shiftCard.body, {
      label: S.shiftGap,
      key: 'shiftGapMinutes',
      min: 10,
      max: 1440,
    });
    const shiftNote = ctx.ui.msgline('');
    shiftCard.body.append(shiftNote);
    const syncShift = (): void => {
      const on = shiftBox.checked;
      for (const input of [dropInput, riseInput, gapInput]) input.disabled = !on;
      shiftNote.textContent = on ? S.shiftOn : S.shiftOff;
    };
    syncShift();

    // ---- 每晚推送 ----
    const nightlyBox = ctx.ui.checkbox(S.nightly, {
      checked: kit.state.nightlyPush === true,
      title: S.nightlyTitle,
      onChange: async (checked) => {
        kit.beginSave();
        if (!(await kit.writeConfig('nightlyPush', checked))) nightlyBox.setChecked(!checked);
      },
    });
    const nightlyTime = ctx.ui.input({
      type: 'text',
      value: kit.state.nightlyPushTime ?? '20:00',
      placeholder: '20:00',
      onCommit: async (value) => {
        const text = value.trim();
        if (!/^\d{1,2}:\d{2}$/.test(text)) {
          kit.reject(S.badTime, nightlyTime, kit.state.nightlyPushTime ?? '20:00');
          return;
        }
        kit.beginSave();
        if (!(await kit.writeConfig('nightlyPushTime', text))) nightlyTime.value = kit.state.nightlyPushTime ?? '20:00';
      },
    });
    nightlyCard.body.append(nightlyBox.el, ctx.ui.field(S.nightlyTime, nightlyTime), ctx.ui.msgline(S.nightlyDesc));

    kit.watch((next) => {
      if (quietBox.checked !== (next.quietPush === true)) quietBox.setChecked(next.quietPush === true);
      if (quietFrom !== document.activeElement) quietFrom.value = String(next.quietFromHour);
      if (quietTo !== document.activeElement) quietTo.value = String(next.quietToHour);
      if (quietAlertsBox.checked !== (next.quietAlerts === true)) quietAlertsBox.setChecked(next.quietAlerts === true);
      if (shiftBox.checked !== (next.shiftPush === true)) shiftBox.setChecked(next.shiftPush === true);
      if (dropInput !== document.activeElement) dropInput.value = String(next.shiftDropC);
      if (riseInput !== document.activeElement) riseInput.value = String(next.shiftRiseC);
      if (gapInput !== document.activeElement) gapInput.value = String(next.shiftGapMinutes);
      if (nightlyBox.checked !== (next.nightlyPush === true)) nightlyBox.setChecked(next.nightlyPush === true);
      if (document.activeElement !== nightlyTime) nightlyTime.value = next.nightlyPushTime ?? '20:00';
      renderQuiet(next);
      syncQuiet();
      syncShift();
    });
  },
};

/** 拉取设置：整轮取数、即时通知、实况轮询三条频率。 */
export const fetchPanel: WebUiPanel = {
  mount: async (ctx: WebUiPanelContext) => {
    const S = ctx.language === 'en' ? TEXT.en : TEXT.zh;
    const kit = await mountKit(ctx, S);
    if (!kit) {
      ctx.root.append(kitPlaceholder(ctx, S));
      return;
    }
    ctx.root.append(kit.status);

    const fullCard = ctx.ui.sheet({ title: S.fullTitle, desc: S.fullDesc });
    const alertCard = ctx.ui.sheet({ title: S.alertEveryTitle, desc: S.alertEveryDesc });
    const observeCard = ctx.ui.sheet({ title: S.shiftPollTitle, desc: S.shiftPollDesc });
    ctx.root.append(fullCard.el, alertCard.el, observeCard.el);

    const nextFetchLine = ctx.ui.msgline('');
    const renderNext = (next: State): void => {
      nextFetchLine.textContent = next.nextFetchAt ? `${S.nextFetch}: ${next.nextFetchAt}` : '';
    };
    renderNext(kit.state);

    numberField(ctx, kit, S, fullCard.body, {
      label: S.requestEvery,
      key: 'requestEvery',
      min: 1,
      max: 48,
      note: S.requestEveryNote,
    });
    fullCard.body.append(nextFetchLine);

    const alertEvery = numberField(ctx, kit, S, alertCard.body, {
      label: S.alertEveryLabel,
      key: 'alertEvery',
      min: 1,
      max: 60,
      note: S.alertEveryNote,
    });
    const alertNote = ctx.ui.msgline('');
    alertCard.body.append(alertNote);

    const pollEvery = numberField(ctx, kit, S, observeCard.body, {
      label: S.shiftPollLabel,
      key: 'shiftPollEvery',
      min: 5,
      max: 120,
      note: S.shiftPollNote,
    });
    const pollNote = ctx.ui.msgline('');
    observeCard.body.append(pollNote);

    const syncGates = (next: State): void => {
      alertEvery.disabled = next.alertPush !== true;
      alertNote.textContent = next.alertPush === true ? S.alertEveryOn : S.alertEveryOff;
      pollEvery.disabled = next.shiftPush !== true;
      pollNote.textContent = next.shiftPush === true ? S.shiftPollOn : S.shiftPollOff;
    };
    syncGates(kit.state);

    kit.watch((next) => {
      renderNext(next);
      syncGates(next);
    });
  },
};

/** 只负责数据源、推送地区与凭证。 */
export const sourcePanel: WebUiPanel = {
  mount: async (ctx: WebUiPanelContext) => {
    const S = ctx.language === 'en' ? TEXT.en : TEXT.zh;
    const kit = await mountKit(ctx, S);
    if (!kit) {
      ctx.root.append(kitPlaceholder(ctx, S));
      return;
    }
    ctx.root.append(kit.status);
    let state = kit.state;

    const sourceCard = ctx.ui.sheet({ title: S.sourceTitle, desc: S.sourceDesc });
    const regionCard = ctx.ui.sheet({ title: S.regionTitle, desc: S.regionDesc });
    const credsCard = ctx.ui.foldSheet('weather-credentials', { title: S.credsTitle, desc: S.credsDesc });
    ctx.root.append(sourceCard.el, regionCard.el, credsCard.el);

    const providerName = (id: string): string =>
      PROVIDER_NAMES[id]?.[ctx.language === 'en' ? 'en' : 'zh'] ?? id;

    const providerSelect = ctx.ui.select({
      value: state.provider,
      options: PROVIDER_ORDER.map((id) => ({ value: id, label: providerName(id) })),
      onChange: async (value) => {
        kit.beginSave();
        if (!(await kit.writeConfig('provider', value))) providerSelect.value = state.provider;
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
          kit.beginSave();
          if (!(await kit.writeConfig(key, next))) input.value = String(state[key] ?? '');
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
        kit.beginSave();
        if (!(await kit.writeConfig('autoGeocode', checked))) geocodeBox.setChecked(!checked);
      },
    });
    regionCard.body.append(geocodeBox.el, ctx.ui.msgline(S.autoGeocodeHint));

    const coordinate = (key: 'latitude' | 'longitude', label: string, min: number, max: number): HTMLInputElement => {
      const input = ctx.ui.input({
        type: 'number',
        value: String(state[key] ?? ''),
        onChange: async (value) => {
          const n = Number(value);
          if (value.trim() === '' || !Number.isFinite(n) || n < min || n > max) {
            kit.reject(S.badCoordinate, input, String(state[key] ?? ''));
            return;
          }
          kit.beginSave();
          if (!(await kit.writeConfig(key, n))) input.value = String(state[key] ?? '');
        },
      });
      input.min = String(min);
      input.max = String(max);
      input.step = '0.0001';
      regionCard.body.append(ctx.ui.field(label, input));
      return input;
    };
    const latitudeInput = coordinate('latitude', S.latitude, -90, 90);
    const longitudeInput = coordinate('longitude', S.longitude, -180, 180);
    textField(regionCard.body, 'nmcStationId', S.station, S.stationHint);
    textField(regionCard.body, 'qweatherHost', S.qhost, S.qhostHint);

    for (const key of CRED_KEYS) textField(credsCard.body, key, S.credLabels[key]);

    kit.watch((next) => {
      state = next;
      if (document.activeElement !== providerSelect) providerSelect.value = next.provider;
      if (geocodeBox.checked !== (next.autoGeocode === true)) geocodeBox.setChecked(next.autoGeocode === true);
      if (document.activeElement !== latitudeInput) latitudeInput.value = String(next.latitude ?? '');
      if (document.activeElement !== longitudeInput) longitudeInput.value = String(next.longitude ?? '');
      for (const key of TEXT_KEYS) {
        const input = textInputs[key];
        if (input && document.activeElement !== input) input.value = String(next[key] ?? '');
      }
    });
  },
};

/** 状态读不到时只留一行错误，不摆一排禁用控件。 */
function kitPlaceholder(ctx: WebUiPanelContext, S: Strings): HTMLElement {
  return ctx.ui.msgline(S.failed);
}

export default {
  panels: { settings: settingsPanel, push: pushPanel, fetch: fetchPanel, source: sourcePanel },
};
