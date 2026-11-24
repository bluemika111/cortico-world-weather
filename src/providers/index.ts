/** 按配置里的 provider 分发到各家适配器。 */
import type { ProviderRequest, WeatherAlert, WeatherSnapshot } from '../types.ts';
import { parseProvider, providerHasAlerts, withTrimmedText } from '../config.ts';
import { providerName } from './shared.ts';
import { fetchNmc, fetchNmcAlerts } from './nmc.ts';
import { fetchCma } from './cma.ts';
import { fetchApihz } from './apihz.ts';
import { fetchTencent } from './tencent.ts';
import { fetchQWeather, fetchQWeatherAlerts } from './qweather.ts';
import { fetchOpenMeteo } from './openmeteo.ts';
import { fetchPirate } from './pirate.ts';

export async function fetchWeather(input: ProviderRequest): Promise<WeatherSnapshot> {
  // 适配器统一看到去掉首尾空白的配置：多打一个空格不该让地名查不到。
  const req: ProviderRequest = { ...input, cfg: withTrimmedText(input.cfg) };
  switch (parseProvider(req.cfg.provider)) {
    case 'nmc':
      return fetchNmc(req);
    case 'cma':
      return fetchCma(req);
    case 'apihz':
      return fetchApihz(req);
    case 'tencent':
      return fetchTencent(req);
    case 'qweather':
      return fetchQWeather(req);
    case 'openmeteo':
      return fetchOpenMeteo(req);
    case 'pirate':
      return fetchPirate(req);
    default:
      throw new Error(`未知的天气数据源：${String(req.cfg.provider)}`);
  }
}

/** 「即时通知」取到的一次预警；正文排版只需要这几项。 */
export interface AlertPoll {
  alerts: WeatherAlert[];
  alertsNote?: string;
  providerName: string;
}

/**
 * 只拉预警，不取实况与预报。
 * 有单独预警端点的数据源只发那一个请求（中央气象台、和风天气）；
 * 其余数据源本来就在一次请求里带预警，直接复用整份快照。
 */
export async function fetchAlertsOnly(input: ProviderRequest): Promise<AlertPoll> {
  const req: ProviderRequest = { ...input, cfg: withTrimmedText(input.cfg) };
  const provider = parseProvider(req.cfg.provider);
  if (provider === 'nmc') {
    const result = await fetchNmcAlerts(req);
    return { ...result, providerName: providerName('nmc', 'zh') };
  }
  if (provider === 'qweather') {
    const result = await fetchQWeatherAlerts(req);
    return { ...result, providerName: providerName('qweather', 'zh') };
  }
  if (!providerHasAlerts(provider)) {
    throw new Error(`${providerName(provider, 'zh')} 不提供天气预警。`);
  }
  const snapshot = await fetchWeather({
    ...req,
    sections: { now: false, forecast: false, alerts: true, coerced: false },
  });
  return {
    alerts: snapshot.alerts,
    ...(snapshot.alertsNote ? { alertsNote: snapshot.alertsNote } : {}),
    providerName: snapshot.providerName,
  };
}