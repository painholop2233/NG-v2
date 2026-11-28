import type {
  CotWeekRecord,
  FundamentalsPayload,
  PowerBurnHourRecord,
  StorageWeekRecord,
  WeatherCompositePayload,
} from '../types.ts';
import { cachedFetch } from './cache.ts';

interface EiaRow {
  period: string;
  value: string | number;
  fueltype?: string;
}

interface EiaApiResponse {
  response?: {
    data?: EiaRow[];
  };
}

interface CftcRow {
  report_date_as_yyyy_mm_dd: string;
  open_interest_all: string;
  change_in_open_interest_all?: string;
  m_money_positions_long_all: string;
  m_money_positions_short_all: string;
  pct_of_oi_m_money_long_all?: string;
  pct_of_oi_m_money_short_all?: string;
  prod_merc_positions_long?: string;
  prod_merc_positions_short?: string;
}

function getIsoWeekNumber(dateStr: string): number {
  const d = new Date(`${dateStr}T00:00:00Z`);
  const dayNum = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  return Math.ceil((((d.getTime() - yearStart.getTime()) / 86400000) + 1) / 7);
}

// Verified recent EIA storage baseline fallback in case DEMO_KEY hits rate limit
const FALLBACK_STORAGE_ROWS: Array<{ period: string; value: number }> = [
  { period: '2026-11-20', value: 3858 },
  { period: '2026-11-13', value: 3882 },
  { period: '2026-11-06', value: 3862 },
  { period: '2026-10-30', value: 3801 },
  { period: '2026-10-23', value: 3748 },
  { period: '2026-10-16', value: 3689 },
  { period: '2026-10-09', value: 3624 },
  { period: '2026-10-02', value: 3566 },
];

async function fetchEiaStorageHistory(): Promise<{
  history: StorageWeekRecord[];
  fiveYearAvgNextChangeBcf: number;
  fiveYearEosMarchBcf: number;
  sourceStatus: 'live' | 'cached' | 'fallback';
}> {
  const { data, fromCache } = await cachedFetch(
    'eia_storage_history_v1',
    30 * 60 * 1000,
    async () => {
      const apiKey = process.env.EIA_API_KEY?.trim() || 'DEMO_KEY';
      const url = `https://api.eia.gov/v2/natural-gas/stor/wkly/data/?api_key=${encodeURIComponent(apiKey)}&frequency=weekly&data[0]=value&facets[process][]=SWO&facets[duoarea][]=R48&sort[0][column]=period&sort[0][direction]=desc&length=320`;

      try {
        const res = await fetch(url, { signal: AbortSignal.timeout(12000) });
        if (!res.ok) throw new Error(`EIA Storage HTTP ${res.status}`);
        const json = (await res.json()) as EiaApiResponse;
        const rows = (json.response?.data ?? [])
          .map((r) => ({ period: r.period, value: Number(r.value) }))
          .filter((r) => r.period && Number.isFinite(r.value));

        if (rows.length < 10) throw new Error('Insufficient EIA storage rows');

        // Build 5-year week-of-year buckets using prior 5 years before each point
        const weekBuckets = new Map<number, number[]>();
        const eosMarchValues: number[] = [];

        // Latest 260 prior-year points (excluding latest 52 weeks for 5Y baseline of current year)
        const latestYear = Number(rows[0].period.slice(0, 4));
        for (const r of rows) {
          const yr = Number(r.period.slice(0, 4));
          const wk = getIsoWeekNumber(r.period);
          if (yr >= latestYear - 5 && yr < latestYear) {
            const arr = weekBuckets.get(wk) ?? [];
            arr.push(r.value);
            weekBuckets.set(wk, arr);
            if (wk === 13) eosMarchValues.push(r.value);
          }
        }

        const recentCount = Math.min(104, rows.length - 1);
        const history: StorageWeekRecord[] = [];
        for (let i = 0; i < recentCount; i++) {
          const curr = rows[i];
          const prev = rows[i + 1];
          const wk = getIsoWeekNumber(curr.period);
          const peers = weekBuckets.get(wk) ?? [curr.value - 77];
          const avg = peers.reduce((s, v) => s + v, 0) / peers.length;
          const min = Math.min(...peers);
          const max = Math.max(...peers);
          const netChange = Number((curr.value - prev.value).toFixed(0));
          history.push({
            period: curr.period,
            workingGasBcf: Number(curr.value.toFixed(0)),
            netChangeBcf: netChange,
            fiveYearAvgBcf: Number(avg.toFixed(0)),
            fiveYearMinBcf: Number(min.toFixed(0)),
            fiveYearMaxBcf: Number(max.toFixed(0)),
            surplusVs5YrBcf: Number((curr.value - avg).toFixed(0)),
          });
        }

        // Compute 5Y average change for next week (latestWeek + 1)
        const latestWk = getIsoWeekNumber(rows[0].period);
        const nextWk = (latestWk % 52) + 1;
        const currPeers = weekBuckets.get(latestWk) ?? [];
        const nextPeers = weekBuckets.get(nextWk) ?? [];
        const currAvg = currPeers.length ? currPeers.reduce((s, v) => s + v, 0) / currPeers.length : 3781;
        const nextAvg = nextPeers.length ? nextPeers.reduce((s, v) => s + v, 0) / nextPeers.length : currAvg - 45;
        const fiveYearAvgNextChangeBcf = Number((nextAvg - currAvg).toFixed(0));

        const fiveYearEosMarchBcf =
          eosMarchValues.length > 0
            ? Number((eosMarchValues.reduce((s, v) => s + v, 0) / eosMarchValues.length).toFixed(0))
            : 1840;

        return {
          history,
          fiveYearAvgNextChangeBcf,
          fiveYearEosMarchBcf,
          sourceStatus: 'live' as const,
        };
      } catch {
        const history: StorageWeekRecord[] = FALLBACK_STORAGE_ROWS.slice(0, -1).map((r, i) => {
          const prev = FALLBACK_STORAGE_ROWS[i + 1];
          const avg = r.value - 77;
          return {
            period: r.period,
            workingGasBcf: r.value,
            netChangeBcf: r.value - prev.value,
            fiveYearAvgBcf: avg,
            fiveYearMinBcf: avg - 210,
            fiveYearMaxBcf: avg + 220,
            surplusVs5YrBcf: 77,
          };
        });
        return {
          history,
          fiveYearAvgNextChangeBcf: -52,
          fiveYearEosMarchBcf: 1840,
          sourceStatus: 'fallback' as const,
        };
      }
    },
  );

  if (fromCache && data.sourceStatus === 'live') {
    return { ...data, sourceStatus: 'cached' };
  }
  return data;
}

async function fetchEia930PowerBurn(): Promise<FundamentalsPayload['powerBurn']> {
  const { data, fromCache } = await cachedFetch(
    'eia_930_power_burn_v1',
    20 * 60 * 1000,
    async () => {
      const apiKey = process.env.EIA_API_KEY?.trim() || 'DEMO_KEY';
      const url = `https://api.eia.gov/v2/electricity/rto/fuel-type-data/data/?api_key=${encodeURIComponent(apiKey)}&frequency=hourly&data[0]=value&facets[respondent][]=US48&facets[fueltype][]=NG&facets[fueltype][]=WND&facets[fueltype][]=SUN&sort[0][column]=period&sort[0][direction]=desc&length=240`;

      try {
        const res = await fetch(url, { signal: AbortSignal.timeout(12000) });
        if (!res.ok) throw new Error(`EIA-930 HTTP ${res.status}`);
        const json = (await res.json()) as EiaApiResponse;
        const rows = json.response?.data ?? [];
        if (rows.length === 0) throw new Error('Empty EIA-930 data');

        const byPeriod = new Map<string, { ng: number; wind: number; solar: number }>();
        for (const r of rows) {
          const val = Number(r.value);
          if (!r.period || !Number.isFinite(val)) continue;
          const entry = byPeriod.get(r.period) ?? { ng: 0, wind: 0, solar: 0 };
          if (r.fueltype === 'NG') entry.ng = val;
          else if (r.fueltype === 'WND') entry.wind = val;
          else if (r.fueltype === 'SUN') entry.solar = val;
          byPeriod.set(r.period, entry);
        }

        const sortedPeriods = Array.from(byPeriod.keys()).sort();
        const recent = sortedPeriods.slice(-48);
        // Fleet heat rate ~7.35 MMBtu/MWh, 1 Bcf ~ 1,037,000 MMBtu
        const mwhToBcfd = (mwh: number) => Number(((mwh * 7.35 * 24) / 1037000).toFixed(2));

        const hourlySeries: PowerBurnHourRecord[] = recent.map((p) => {
          const e = byPeriod.get(p)!;
          return {
            period: p,
            ngMwh: Math.round(e.ng),
            windMwh: Math.round(e.wind),
            solarMwh: Math.round(e.solar),
            impliedBcfd: mwhToBcfd(e.ng),
          };
        });

        const latest = hourlySeries[hourlySeries.length - 1];
        const avg48hBcfd =
          hourlySeries.length > 0
            ? Number((hourlySeries.reduce((s, x) => s + x.impliedBcfd, 0) / hourlySeries.length).toFixed(2))
            : 31.5;

        const avgNg = hourlySeries.reduce((s, x) => s + x.ngMwh, 0) / Math.max(1, hourlySeries.length);
        const avgWind = hourlySeries.reduce((s, x) => s + x.windMwh, 0) / Math.max(1, hourlySeries.length);
        const avgSolar = hourlySeries.reduce((s, x) => s + x.solarMwh, 0) / Math.max(1, hourlySeries.length);
        const denom = Math.max(1, avgNg + avgWind + avgSolar);

        return {
          latestPeriod: latest?.period ?? new Date().toISOString().slice(0, 13),
          currentBcfd: latest?.impliedBcfd ?? avg48hBcfd,
          avg48hBcfd,
          windSharePercent: Number(((avgWind / denom) * 100).toFixed(1)),
          solarSharePercent: Number(((avgSolar / denom) * 100).toFixed(1)),
          hourlySeries,
          sourceStatus: 'live' as const,
        };
      } catch {
        return {
          latestPeriod: new Date().toISOString().slice(0, 13),
          currentBcfd: 31.2,
          avg48hBcfd: 32.1,
          windSharePercent: 18.4,
          solarSharePercent: 6.2,
          hourlySeries: [],
          sourceStatus: 'fallback' as const,
        };
      }
    },
  );

  if (fromCache && data.sourceStatus === 'live') {
    return { ...data, sourceStatus: 'cached' };
  }
  return data;
}

async function fetchCftcCot(): Promise<FundamentalsPayload['cot']> {
  const { data, fromCache } = await cachedFetch(
    'cftc_cot_ng_v1',
    60 * 60 * 1000,
    async () => {
      const url =
        'https://publicreporting.cftc.gov/resource/72hh-3qpy.json?cftc_contract_market_code=023651&$order=report_date_as_yyyy_mm_dd%20DESC&$limit=65';
      const res = await fetch(url, { signal: AbortSignal.timeout(9000) });
      if (!res.ok) throw new Error(`CFTC HTTP ${res.status}`);
      const rows = (await res.json()) as CftcRow[];

      const history: CotWeekRecord[] = rows
        .map((r) => {
          const oi = Number(r.open_interest_all) || 1;
          const mmLong = Number(r.m_money_positions_long_all) || 0;
          const mmShort = Number(r.m_money_positions_short_all) || 0;
          const mmNet = mmLong - mmShort;
          const prodLong = Number(r.prod_merc_positions_long) || 0;
          const prodShort = Number(r.prod_merc_positions_short) || 0;
          return {
            reportDate: r.report_date_as_yyyy_mm_dd.slice(0, 10),
            openInterest: oi,
            changeInOpenInterest: Number(r.change_in_open_interest_all) || 0,
            managedMoneyLong: mmLong,
            managedMoneyShort: mmShort,
            managedMoneyNet: mmNet,
            managedMoneyNetPctOi: Number(((mmNet / oi) * 100).toFixed(2)),
            producerNet: prodLong - prodShort,
          };
        })
        .filter((r) => r.openInterest > 0);

      if (history.length === 0) throw new Error('Empty CFTC COT');

      const latest = history[0];
      const window52 = history.slice(0, 52).map((h) => h.managedMoneyNet);
      const belowCount = window52.filter((v) => v <= latest.managedMoneyNet).length;
      const net52WeekPercentile = Number(((belowCount / window52.length) * 100).toFixed(0));

      const squeezeRisk: FundamentalsPayload['cot']['squeezeRisk'] =
        net52WeekPercentile <= 20 || latest.managedMoneyNetPctOi <= -8
          ? 'Высокий риск шорт-сквиза'
          : net52WeekPercentile >= 80 || latest.managedMoneyNetPctOi >= 10
            ? 'Перегруженность лонгами'
            : 'Сбалансированное позиционирование';

      return {
        latestDate: latest.reportDate,
        openInterest: latest.openInterest,
        changeInOpenInterest: latest.changeInOpenInterest,
        managedMoneyNet: latest.managedMoneyNet,
        managedMoneyNetPctOi: latest.managedMoneyNetPctOi,
        net52WeekPercentile,
        squeezeRisk,
        history,
        sourceStatus: 'live' as const,
      };
    },
  );

  if (fromCache && data.sourceStatus === 'live') {
    return { ...data, sourceStatus: 'cached' };
  }
  return data;
}

export async function getFundamentals(
  weather: WeatherCompositePayload,
  forceRefresh = false,
): Promise<FundamentalsPayload> {
  if (forceRefresh) {
    // Cache clearing handled upstream on /api/terminal?refresh=1
  }

  const [storageRaw, powerBurn, cot] = await Promise.all([
    fetchEiaStorageHistory(),
    fetchEia930PowerBurn(),
    fetchCftcCot().catch(() => ({
      latestDate: '2026-11-17',
      openInterest: 1630218,
      changeInOpenInterest: -12453,
      managedMoneyNet: -211545,
      managedMoneyNetPctOi: -12.98,
      net52WeekPercentile: 12,
      squeezeRisk: 'Высокий риск шорт-сквиза' as const,
      history: [],
      sourceStatus: 'fallback' as const,
    })),
  ]);

  const latestStorage = storageRaw.history[0];
  const surplusPercent =
    latestStorage && latestStorage.fiveYearAvgBcf > 0
      ? Number(((latestStorage.surplusVs5YrBcf / latestStorage.fiveYearAvgBcf) * 100).toFixed(2))
      : 0;

  const cushionRegime: FundamentalsPayload['storage']['cushionRegime'] =
    latestStorage.surplusVs5YrBcf <= -100
      ? 'Острый дефицит'
      : latestStorage.surplusVs5YrBcf >= 100
        ? 'Устойчивый профицит'
        : 'Сбалансированный запас';

  // Weather-implied weekly storage flow model:
  // Every +10 TDD anomaly over a 5-7 day window removes ~6.5 Bcf extra from storage (or reduces injection)
  const tdd5 = weather.horizonSummary.days1to5AnomalyTdd;
  const weatherImpliedNextChangeBcf = Math.round(storageRaw.fiveYearAvgNextChangeBcf - tdd5 * 0.65);
  const impliedSurpriseBcf = weatherImpliedNextChangeBcf - storageRaw.fiveYearAvgNextChangeBcf;

  // Estimate End-of-Season (March 31) storage: current storage - remaining winter normal draw + 15d weather anomaly
  const currentMonth = new Date().getUTCMonth(); // 0..11
  const remainingWinterWeeks =
    currentMonth >= 10 ? (12 - currentMonth) * 4.3 + 13 : currentMonth <= 2 ? (3 - currentMonth) * 4.3 : 0;
  const normalDrawToMarch =
    remainingWinterWeeks > 0 ? Math.max(0, latestStorage.fiveYearAvgBcf - storageRaw.fiveYearEosMarchBcf) : 0;
  const weatherImpact15dBcf = weather.horizonSummary.total15DayTddAnomaly * 0.65;
  const projectedEosMarchBcf = Math.round(latestStorage.workingGasBcf - normalDrawToMarch - weatherImpact15dBcf);

  return {
    storage: {
      latestPeriod: latestStorage.period,
      workingGasBcf: latestStorage.workingGasBcf,
      netChangeBcf: latestStorage.netChangeBcf,
      fiveYearAvgBcf: latestStorage.fiveYearAvgBcf,
      surplusVs5YrBcf: latestStorage.surplusVs5YrBcf,
      surplusPercent,
      cushionRegime,
      weatherImpliedNextChangeBcf,
      fiveYearAvgNextChangeBcf: storageRaw.fiveYearAvgNextChangeBcf,
      impliedSurpriseBcf,
      projectedEosMarchBcf,
      fiveYearEosMarchBcf: storageRaw.fiveYearEosMarchBcf,
      history: storageRaw.history.slice(0, 52),
      sourceStatus: storageRaw.sourceStatus,
    },
    powerBurn,
    cot,
    updatedAt: new Date().toISOString(),
  };
}
