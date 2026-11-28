import type {
  RegionWeatherDay,
  RegionWeatherSummary,
  WeatherCompositePayload,
} from '../types.ts';
import { cachedFetch } from './cache.ts';

interface RegionSpec {
  id: string;
  name: string;
  hub: string;
  lat: number;
  lon: number;
  weight: number;
  fallbackWinterNormalF: number;
}

const US_GAS_REGIONS: RegionSpec[] = [
  { id: 'northeast', name: 'Северо-Восток (NYC / PJM)', hub: 'Tetco M3 / Transco Z6', lat: 40.71, lon: -74.01, weight: 0.26, fallbackWinterNormalF: 42 },
  { id: 'midwest', name: 'Средний Запад (Чикаго / MichCon)', hub: 'Chicago Citygate', lat: 41.88, lon: -87.63, weight: 0.27, fallbackWinterNormalF: 36 },
  { id: 'south_central', name: 'Юг и Залив (Хьюстон / ERCOT)', hub: 'Henry Hub / Katy', lat: 29.76, lon: -95.37, weight: 0.22, fallbackWinterNormalF: 60 },
  { id: 'southeast', name: 'Юго-Восток (Атланта / Transco Z4)', hub: 'Transco Zone 4', lat: 33.75, lon: -84.39, weight: 0.14, fallbackWinterNormalF: 50 },
  { id: 'pacific', name: 'Тихоокеанский Запад (LA / SoCal)', hub: 'SoCal Citygate', lat: 34.05, lon: -118.24, weight: 0.11, fallbackWinterNormalF: 59 },
];

interface OpenMeteoForecastItem {
  daily?: {
    time?: string[];
    temperature_2m_mean_gfs_seamless?: Array<number | null>;
    temperature_2m_max_gfs_seamless?: Array<number | null>;
    temperature_2m_min_gfs_seamless?: Array<number | null>;
    temperature_2m_mean_ecmwf_ifs025?: Array<number | null>;
    temperature_2m_max_ecmwf_ifs025?: Array<number | null>;
    temperature_2m_min_ecmwf_ifs025?: Array<number | null>;
    wind_speed_10m_max_gfs_seamless?: Array<number | null>;
    wind_speed_10m_max_ecmwf_ifs025?: Array<number | null>;
  };
}

interface OpenMeteoEnsembleItem {
  daily?: Record<string, Array<number | null> | string[]>;
}

interface OpenMeteoArchiveItem {
  daily?: {
    time?: string[];
    temperature_2m_mean?: Array<number | null>;
  };
}

function calcHdd(tempF: number): number {
  return Number(Math.max(0, 65 - tempF).toFixed(2));
}

function calcCdd(tempF: number): number {
  return Number(Math.max(0, tempF - 65).toFixed(2));
}

function calcTdd(tempF: number): number {
  // Gas burn weights heating ~1.0x HDD and cooling power burn ~0.55x CDD
  return Number((calcHdd(tempF) + 0.55 * calcCdd(tempF)).toFixed(2));
}

function dayOfYearKey(dateStr: string): string {
  // Returns MM-DD
  return dateStr.slice(5, 10);
}

function extractEnsembleStats(
  item: OpenMeteoEnsembleItem | undefined,
  dayCount: number,
): Array<{ mean: number | null; p10: number | null; p90: number | null; spread: number | null }> {
  const daily = item?.daily;
  if (!daily) return Array.from({ length: dayCount }, () => ({ mean: null, p10: null, p90: null, spread: null }));

  const memberKeys = Object.keys(daily).filter(
    (k) => k !== 'time' && k.startsWith('temperature_2m_mean') && Array.isArray(daily[k]),
  );

  const out: Array<{ mean: number | null; p10: number | null; p90: number | null; spread: number | null }> = [];
  for (let d = 0; d < dayCount; d++) {
    const vals: number[] = [];
    for (const k of memberKeys) {
      const arr = daily[k] as Array<number | null>;
      const v = arr[d];
      if (typeof v === 'number' && Number.isFinite(v)) vals.push(v);
    }
    if (vals.length === 0) {
      out.push({ mean: null, p10: null, p90: null, spread: null });
      continue;
    }
    vals.sort((a, b) => a - b);
    const mean = vals.reduce((s, v) => s + v, 0) / vals.length;
    const p10 = vals[Math.floor(vals.length * 0.1)];
    const p90 = vals[Math.min(vals.length - 1, Math.floor(vals.length * 0.9))];
    const variance = vals.reduce((s, v) => s + (v - mean) ** 2, 0) / vals.length;
    out.push({
      mean: Number(mean.toFixed(1)),
      p10: Number(p10.toFixed(1)),
      p90: Number(p90.toFixed(1)),
      spread: Number(Math.sqrt(variance).toFixed(2)),
    });
  }
  return out;
}

async function fetchClimateNormalsAndHistory(): Promise<{
  normalsByRegion: Map<string, Map<string, number>>;
  historicalDailyWeather: Array<{ date: string; weightedTempF: number; normalTempF: number; tddAnomaly: number }>;
  hasArchive: boolean;
}> {
  const { data } = await cachedFetch(
    'weather_archive_normals_v1',
    12 * 60 * 60 * 1000, // 12h cache for historical archive & 5y/10y daily normals
    async () => {
      const lats = US_GAS_REGIONS.map((r) => r.lat).join(',');
      const lons = US_GAS_REGIONS.map((r) => r.lon).join(',');
      const end = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000);
      const start = new Date(end);
      start.setUTCFullYear(start.getUTCFullYear() - 5);
      const startStr = start.toISOString().slice(0, 10);
      const endStr = end.toISOString().slice(0, 10);

      const url = `https://archive-api.open-meteo.com/v1/archive?latitude=${lats}&longitude=${lons}&start_date=${startStr}&end_date=${endStr}&daily=temperature_2m_mean&temperature_unit=fahrenheit`;
      const res = await fetch(url, { signal: AbortSignal.timeout(10000) });
      if (!res.ok) throw new Error(`Archive HTTP ${res.status}`);
      const json = (await res.json()) as OpenMeteoArchiveItem | OpenMeteoArchiveItem[];
      const items = Array.isArray(json) ? json : [json];

      const normalsByRegion = new Map<string, Map<string, number>>();
      const regionDateTemp = new Map<string, Map<string, number>>();

      items.forEach((item, idx) => {
        const reg = US_GAS_REGIONS[idx];
        if (!reg || !item?.daily?.time || !item.daily.temperature_2m_mean) return;
        const times = item.daily.time;
        const temps = item.daily.temperature_2m_mean;

        const mmddBuckets = new Map<string, number[]>();
        const dateMap = new Map<string, number>();

        for (let i = 0; i < times.length; i++) {
          const t = temps[i];
          if (typeof t !== 'number' || !Number.isFinite(t)) continue;
          const dateStr = times[i];
          dateMap.set(dateStr, t);
          const mmdd = dayOfYearKey(dateStr);
          const list = mmddBuckets.get(mmdd) ?? [];
          list.push(t);
          mmddBuckets.set(mmdd, list);
        }

        // Smooth each calendar day across +-3 neighboring days for clean 35-sample climatology
        const orderedMmdd = Array.from(mmddBuckets.keys()).sort();
        const regionNormalMap = new Map<string, number>();
        for (let k = 0; k < orderedMmdd.length; k++) {
          const pooled: number[] = [];
          for (let offset = -3; offset <= 3; offset++) {
            const idxWrap = (k + offset + orderedMmdd.length) % orderedMmdd.length;
            const bucket = mmddBuckets.get(orderedMmdd[idxWrap]);
            if (bucket) pooled.push(...bucket);
          }
          if (pooled.length > 0) {
            const avg = pooled.reduce((s, v) => s + v, 0) / pooled.length;
            regionNormalMap.set(orderedMmdd[k], Number(avg.toFixed(1)));
          }
        }
        normalsByRegion.set(reg.id, regionNormalMap);
        regionDateTemp.set(reg.id, dateMap);
      });

      // Build last 260 days of population-weighted historical weather & anomalies for backtest
      const firstRegDates = items[0]?.daily?.time ?? [];
      const recentDates = firstRegDates.slice(-260);
      const historicalDailyWeather: Array<{ date: string; weightedTempF: number; normalTempF: number; tddAnomaly: number }> = [];

      for (const d of recentDates) {
        let weightedTemp = 0;
        let weightedNormal = 0;
        let weightSum = 0;
        let weightedTdd = 0;
        let weightedNormalTdd = 0;

        for (const reg of US_GAS_REGIONS) {
          const actual = regionDateTemp.get(reg.id)?.get(d);
          const norm = normalsByRegion.get(reg.id)?.get(dayOfYearKey(d)) ?? reg.fallbackWinterNormalF;
          if (actual == null) continue;
          weightedTemp += actual * reg.weight;
          weightedNormal += norm * reg.weight;
          weightedTdd += calcTdd(actual) * reg.weight;
          weightedNormalTdd += calcTdd(norm) * reg.weight;
          weightSum += reg.weight;
        }
        if (weightSum > 0.5) {
          historicalDailyWeather.push({
            date: d,
            weightedTempF: Number((weightedTemp / weightSum).toFixed(1)),
            normalTempF: Number((weightedNormal / weightSum).toFixed(1)),
            tddAnomaly: Number(((weightedTdd - weightedNormalTdd) / weightSum).toFixed(2)),
          });
        }
      }

      return {
        normalsByRegion,
        historicalDailyWeather,
        hasArchive: normalsByRegion.size > 0,
      };
    },
  );

  return data;
}

export async function getWeatherComposite(forceRefresh = false): Promise<WeatherCompositePayload> {
  const { data, fromCache } = await cachedFetch(
    'weather_composite_v1',
    15 * 60 * 1000, // 15-min weather cache
    async () => {
      const lats = US_GAS_REGIONS.map((r) => r.lat).join(',');
      const lons = US_GAS_REGIONS.map((r) => r.lon).join(',');

      const forecastUrl = `https://api.open-meteo.com/v1/forecast?latitude=${lats}&longitude=${lons}&daily=temperature_2m_mean,temperature_2m_max,temperature_2m_min,wind_speed_10m_max&temperature_unit=fahrenheit&wind_speed_unit=mph&forecast_days=16&models=gfs_seamless,ecmwf_ifs025`;
      const ensembleUrl = `https://ensemble-api.open-meteo.com/v1/ensemble?latitude=${lats}&longitude=${lons}&daily=temperature_2m_mean&temperature_unit=fahrenheit&forecast_days=15&models=gfs_seamless,ecmwf_ifs025`;

      const [archiveRes, forecastRes, ensembleRes] = await Promise.all([
        fetchClimateNormalsAndHistory().catch(() => ({
          normalsByRegion: new Map<string, Map<string, number>>(),
          historicalDailyWeather: [],
          hasArchive: false,
        })),
        fetch(forecastUrl, { signal: AbortSignal.timeout(9000) }).then((r) => r.json() as Promise<OpenMeteoForecastItem | OpenMeteoForecastItem[]>),
        fetch(ensembleUrl, { signal: AbortSignal.timeout(9000) }).then((r) => r.json() as Promise<OpenMeteoEnsembleItem | OpenMeteoEnsembleItem[]>).catch(() => null),
      ]);

      const forecastItems = Array.isArray(forecastRes) ? forecastRes : [forecastRes];
      const ensembleItems = ensembleRes ? (Array.isArray(ensembleRes) ? ensembleRes : [ensembleRes]) : [];

      const regions: RegionWeatherSummary[] = [];

      US_GAS_REGIONS.forEach((spec, idx) => {
        const fItem = forecastItems[idx];
        const eItem = ensembleItems[idx];
        const daily = fItem?.daily;
        const times = (daily?.time ?? []).slice(0, 15);
        const ensStats = extractEnsembleStats(eItem, times.length);
        const regionNormals = archiveRes.normalsByRegion.get(spec.id);

        const days: RegionWeatherDay[] = times.map((dateStr, dIdx) => {
          const normalMeanF = regionNormals?.get(dayOfYearKey(dateStr)) ?? spec.fallbackWinterNormalF;
          const gfsMeanF = Number((daily?.temperature_2m_mean_gfs_seamless?.[dIdx] ?? normalMeanF).toFixed(1));
          const gfsMinF = Number((daily?.temperature_2m_min_gfs_seamless?.[dIdx] ?? gfsMeanF - 7).toFixed(1));
          const gfsMaxF = Number((daily?.temperature_2m_max_gfs_seamless?.[dIdx] ?? gfsMeanF + 7).toFixed(1));

          const ecmwfMeanRaw = daily?.temperature_2m_mean_ecmwf_ifs025?.[dIdx];
          const ecmwfMeanF = Number((ecmwfMeanRaw ?? gfsMeanF).toFixed(1));
          const ecmwfMinF = Number((daily?.temperature_2m_min_ecmwf_ifs025?.[dIdx] ?? ecmwfMeanF - 7).toFixed(1));
          const ecmwfMaxF = Number((daily?.temperature_2m_max_ecmwf_ifs025?.[dIdx] ?? ecmwfMeanF + 7).toFixed(1));

          const ens = ensStats[dIdx];
          const deterministicConsensus = 0.55 * ecmwfMeanF + 0.45 * gfsMeanF;
          const ensembleMeanF = ens?.mean ?? Number(deterministicConsensus.toFixed(1));
          const ensembleSpreadF = ens?.spread ?? Number(Math.abs(ecmwfMeanF - gfsMeanF).toFixed(2));
          const ensembleP10F = ens?.p10 ?? Number((ensembleMeanF - Math.max(1.5, ensembleSpreadF)).toFixed(1));
          const ensembleP90F = ens?.p90 ?? Number((ensembleMeanF + Math.max(1.5, ensembleSpreadF)).toFixed(1));

          const windGfs = daily?.wind_speed_10m_max_gfs_seamless?.[dIdx] ?? 10;
          const windEc = daily?.wind_speed_10m_max_ecmwf_ifs025?.[dIdx] ?? windGfs;
          const windMaxMph = Number(((windGfs + windEc) / 2).toFixed(1));

          const consensusTdd = calcTdd(ensembleMeanF);
          const normalTdd = calcTdd(normalMeanF);

          return {
            date: dateStr,
            dayOffset: dIdx,
            normalMeanF,
            gfsMeanF,
            gfsMinF,
            gfsMaxF,
            ecmwfMeanF,
            ecmwfMinF,
            ecmwfMaxF,
            gfsHdd: calcHdd(gfsMeanF),
            gfsCdd: calcCdd(gfsMeanF),
            ecmwfHdd: calcHdd(ecmwfMeanF),
            ecmwfCdd: calcCdd(ecmwfMeanF),
            ensembleMeanF,
            ensembleP10F,
            ensembleP90F,
            ensembleSpreadF,
            windMaxMph,
            anomalyF: Number((ensembleMeanF - normalMeanF).toFixed(1)),
            tddAnomaly: Number((consensusTdd - normalTdd).toFixed(2)),
          };
        });

        const sumTddAnom = (slice: RegionWeatherDay[]) =>
          Number(slice.reduce((s, d) => s + d.tddAnomaly, 0).toFixed(1));

        const ecmwfVsGfsTempSpreadF =
          days.length > 0
            ? Number((days.reduce((s, d) => s + (d.ecmwfMeanF - d.gfsMeanF), 0) / days.length).toFixed(2))
            : 0;

        regions.push({
          regionId: spec.id,
          regionName: spec.name,
          hubName: spec.hub,
          lat: spec.lat,
          lon: spec.lon,
          demandWeight: spec.weight,
          normalSource: archiveRes.hasArchive ? 'Архив ERA5 (5 лет)' : 'Климатическая норма',
          days,
          days1to5GwddAnomaly: sumTddAnom(days.slice(0, 5)),
          days6to10GwddAnomaly: sumTddAnom(days.slice(5, 10)),
          days11to15GwddAnomaly: sumTddAnom(days.slice(10, 15)),
          ecmwfVsGfsTempSpreadF,
        });
      });

      // Compute demand-weighted US national 15-day series
      const dayLen = regions[0]?.days.length ?? 0;
      const nationalDays: RegionWeatherDay[] = [];
      for (let dIdx = 0; dIdx < dayLen; dIdx++) {
        let normalMeanF = 0;
        let gfsMeanF = 0;
        let gfsMinF = 0;
        let gfsMaxF = 0;
        let ecmwfMeanF = 0;
        let ecmwfMinF = 0;
        let ecmwfMaxF = 0;
        let ensembleMeanF = 0;
        let ensembleP10F = 0;
        let ensembleP90F = 0;
        let ensembleSpreadF = 0;
        let windMaxMph = 0;
        let tddAnomaly = 0;

        for (const reg of regions) {
          const d = reg.days[dIdx];
          if (!d) continue;
          const w = reg.demandWeight;
          normalMeanF += d.normalMeanF * w;
          gfsMeanF += d.gfsMeanF * w;
          gfsMinF += d.gfsMinF * w;
          gfsMaxF += d.gfsMaxF * w;
          ecmwfMeanF += d.ecmwfMeanF * w;
          ecmwfMinF += d.ecmwfMinF * w;
          ecmwfMaxF += d.ecmwfMaxF * w;
          ensembleMeanF += d.ensembleMeanF * w;
          ensembleP10F += d.ensembleP10F * w;
          ensembleP90F += d.ensembleP90F * w;
          ensembleSpreadF += d.ensembleSpreadF * w;
          windMaxMph += d.windMaxMph * w;
          tddAnomaly += d.tddAnomaly * w;
        }

        const dateStr = regions[0].days[dIdx].date;
        nationalDays.push({
          date: dateStr,
          dayOffset: dIdx,
          normalMeanF: Number(normalMeanF.toFixed(1)),
          gfsMeanF: Number(gfsMeanF.toFixed(1)),
          gfsMinF: Number(gfsMinF.toFixed(1)),
          gfsMaxF: Number(gfsMaxF.toFixed(1)),
          ecmwfMeanF: Number(ecmwfMeanF.toFixed(1)),
          ecmwfMinF: Number(ecmwfMinF.toFixed(1)),
          ecmwfMaxF: Number(ecmwfMaxF.toFixed(1)),
          gfsHdd: calcHdd(gfsMeanF),
          gfsCdd: calcCdd(gfsMeanF),
          ecmwfHdd: calcHdd(ecmwfMeanF),
          ecmwfCdd: calcCdd(ecmwfMeanF),
          ensembleMeanF: Number(ensembleMeanF.toFixed(1)),
          ensembleP10F: Number(ensembleP10F.toFixed(1)),
          ensembleP90F: Number(ensembleP90F.toFixed(1)),
          ensembleSpreadF: Number(ensembleSpreadF.toFixed(2)),
          windMaxMph: Number(windMaxMph.toFixed(1)),
          anomalyF: Number((ensembleMeanF - normalMeanF).toFixed(1)),
          tddAnomaly: Number(tddAnomaly.toFixed(2)),
        });
      }

      const sumRange = (slice: RegionWeatherDay[]) => ({
        tdd: Number(slice.reduce((s, d) => s + calcTdd(d.ensembleMeanF), 0).toFixed(1)),
        normal: Number(slice.reduce((s, d) => s + calcTdd(d.normalMeanF), 0).toFixed(1)),
        anom: Number(slice.reduce((s, d) => s + d.tddAnomaly, 0).toFixed(1)),
      });

      const r1to5 = sumRange(nationalDays.slice(0, 5));
      const r6to10 = sumRange(nationalDays.slice(5, 10));
      const r11to15 = sumRange(nationalDays.slice(10, 15));
      const total15DayTddAnomaly = Number((r1to5.anom + r6to10.anom + r11to15.anom).toFixed(1));

      const ecmwfVsGfs15DaySpreadF =
        nationalDays.length > 0
          ? Number(
              (nationalDays.reduce((s, d) => s + (d.ecmwfMeanF - d.gfsMeanF), 0) / nationalDays.length).toFixed(2),
            )
          : 0;
      const avgEnsembleSpreadF =
        nationalDays.length > 0
          ? Number((nationalDays.reduce((s, d) => s + d.ensembleSpreadF, 0) / nationalDays.length).toFixed(2))
          : 0;
      const avgWindMph =
        nationalDays.length > 0
          ? Number((nationalDays.reduce((s, d) => s + d.windMaxMph, 0) / nationalDays.length).toFixed(1))
          : 0;

      const consensusSignal: WeatherCompositePayload['horizonSummary']['consensusSignal'] =
        total15DayTddAnomaly >= 12
          ? 'Бычий (холоднее / высокий спрос)'
          : total15DayTddAnomaly <= -12
            ? 'Медвежий (теплее / низкий спрос)'
            : 'Нейтральный (около нормы)';

      return {
        regions,
        nationalDays,
        horizonSummary: {
          days1to5Tdd: r1to5.tdd,
          days1to5NormalTdd: r1to5.normal,
          days1to5AnomalyTdd: r1to5.anom,
          days6to10Tdd: r6to10.tdd,
          days6to10NormalTdd: r6to10.normal,
          days6to10AnomalyTdd: r6to10.anom,
          days11to15Tdd: r11to15.tdd,
          days11to15NormalTdd: r11to15.normal,
          days11to15AnomalyTdd: r11to15.anom,
          total15DayTddAnomaly,
          ecmwfVsGfs15DaySpreadF,
          avgEnsembleSpreadF,
          avgWindMph,
          consensusSignal,
        },
        historicalDailyWeather: archiveRes.historicalDailyWeather,
        updatedAt: new Date().toISOString(),
        sourceStatus: 'live' as const,
      };
    },
    forceRefresh,
  );

  if (fromCache) {
    return { ...data, sourceStatus: 'cached' };
  }
  return data;
}
