import type {
  CandleBar,
  ForwardContract,
  MarketTechnicals,
  TermStructureMetrics,
} from '../types.ts';
import { cachedFetch } from './cache.ts';

const YAHOO_HEADERS = {
  'User-Agent': 'Mozilla/5.0 (compatible; HenryHubQuant/1.0)',
};

const MONTH_CODES = ['F', 'G', 'H', 'J', 'K', 'M', 'N', 'Q', 'U', 'V', 'X', 'Z'] as const;
const MONTH_NAMES = ['Янв', 'Фев', 'Мар', 'Апр', 'Май', 'Июн', 'Июл', 'Авг', 'Сен', 'Окт', 'Ноя', 'Дек'] as const;

interface YahooChartResponse {
  chart?: {
    result?: Array<{
      meta?: {
        symbol?: string;
        currency?: string;
        regularMarketPrice?: number;
        chartPreviousClose?: number;
        previousClose?: number;
      };
      timestamp?: number[];
      indicators?: {
        quote?: Array<{
          open?: Array<number | null>;
          high?: Array<number | null>;
          low?: Array<number | null>;
          close?: Array<number | null>;
          volume?: Array<number | null>;
        }>;
      };
    }>;
  };
}

async function fetchYahooChart(symbol: string, range: string, interval: string): Promise<YahooChartResponse | null> {
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?range=${encodeURIComponent(range)}&interval=${encodeURIComponent(interval)}`;
  const res = await fetch(url, {
    headers: YAHOO_HEADERS,
    signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) return null;
  return (await res.json()) as YahooChartResponse;
}

function buildCandleBars(chart: YahooChartResponse | null, maxBars: number): CandleBar[] {
  const result = chart?.chart?.result?.[0];
  if (!result || !result.timestamp || !result.indicators?.quote?.[0]) return [];

  const timestamps = result.timestamp;
  const q = result.indicators.quote[0];
  const opens = q.open ?? [];
  const highs = q.high ?? [];
  const lows = q.low ?? [];
  const closes = q.close ?? [];
  const volumes = q.volume ?? [];

  const raw: Array<{ time: number; open: number; high: number; low: number; close: number; volume: number }> = [];
  for (let i = 0; i < timestamps.length; i++) {
    const o = opens[i];
    const h = highs[i];
    const l = lows[i];
    const c = closes[i];
    if (o == null || h == null || l == null || c == null) continue;
    if (!Number.isFinite(o) || !Number.isFinite(h) || !Number.isFinite(l) || !Number.isFinite(c)) continue;
    const v = volumes[i] != null && Number.isFinite(volumes[i]!) ? Math.max(0, volumes[i]!) : 0;
    raw.push({
      time: timestamps[i],
      open: Number(o.toFixed(4)),
      high: Number(h.toFixed(4)),
      low: Number(l.toFixed(4)),
      close: Number(c.toFixed(4)),
      volume: v,
    });
  }

  const sliced = raw.slice(-maxBars);
  if (sliced.length === 0) return [];

  let cumPV = 0;
  let cumVol = 0;
  let ema9 = sliced[0].close;
  let ema21 = sliced[0].close;
  const k9 = 2 / (9 + 1);
  const k21 = 2 / (21 + 1);

  return sliced.map((bar, idx) => {
    const typical = (bar.high + bar.low + bar.close) / 3;
    const effVol = bar.volume > 0 ? bar.volume : 1;
    cumPV += typical * effVol;
    cumVol += effVol;
    if (idx > 0) {
      ema9 = bar.close * k9 + ema9 * (1 - k9);
      ema21 = bar.close * k21 + ema21 * (1 - k21);
    }
    return {
      time: bar.time,
      iso: new Date(bar.time * 1000).toISOString(),
      open: bar.open,
      high: bar.high,
      low: bar.low,
      close: bar.close,
      volume: bar.volume,
      vwap: Number((cumPV / cumVol).toFixed(4)),
      ema9: Number(ema9.toFixed(4)),
      ema21: Number(ema21.toFixed(4)),
    };
  });
}

function computeRsi14(closes: number[]): number {
  if (closes.length < 15) return 50;
  let gains = 0;
  let losses = 0;
  const start = closes.length - 14;
  for (let i = start; i < closes.length; i++) {
    const diff = closes[i] - closes[i - 1];
    if (diff >= 0) gains += diff;
    else losses += Math.abs(diff);
  }
  const avgGain = gains / 14;
  const avgLoss = losses / 14;
  if (avgLoss === 0) return 100;
  const rs = avgGain / avgLoss;
  return Number((100 - 100 / (1 + rs)).toFixed(1));
}

function computeAtr14(bars: CandleBar[]): number {
  if (bars.length < 2) return 0.04;
  const trs: number[] = [];
  for (let i = 1; i < bars.length; i++) {
    const prevClose = bars[i - 1].close;
    const tr = Math.max(
      bars[i].high - bars[i].low,
      Math.abs(bars[i].high - prevClose),
      Math.abs(bars[i].low - prevClose),
    );
    trs.push(tr);
  }
  const window = trs.slice(-14);
  const avg = window.reduce((s, v) => s + v, 0) / window.length;
  return Number(avg.toFixed(4));
}

function computeCandleFlowDeltaPercent(bars: CandleBar[], windowSize = 16): number {
  const recent = bars.slice(-windowSize);
  if (recent.length === 0) return 0;
  let netFlow = 0;
  let totalVol = 0;
  for (const b of recent) {
    const range = Math.max(b.high - b.low, 0.0005);
    // Close Location Value in [-1, +1] weighted by volume
    const clv = ((b.close - b.low) - (b.high - b.close)) / range;
    const vol = b.volume > 0 ? b.volume : 100;
    netFlow += clv * vol;
    totalVol += vol;
  }
  if (totalVol === 0) return 0;
  return Number(((netFlow / totalVol) * 100).toFixed(1));
}

function getUpcomingContractSpecs(now: Date, count = 8): Array<{ symbol: string; label: string; monthCode: string; deliveryLabel: string; monthIndex: number; year: number }> {
  const specs: Array<{ symbol: string; label: string; monthCode: string; deliveryLabel: string; monthIndex: number; year: number }> = [];
  // NYMEX NG prompt month transitions ~3 business days before end of prior month
  let m = now.getUTCMonth();
  let y = now.getUTCFullYear();
  if (now.getUTCDate() >= 25) {
    m += 1;
  }
  // Start from current calendar month+1 (e.g. Nov -> Dec contract Z)
  let deliveryMonth = m + 1;
  let deliveryYear = y;
  while (specs.length < count) {
    const idx = ((deliveryMonth % 12) + 12) % 12;
    const yrOffset = Math.floor(deliveryMonth / 12);
    const actualYear = deliveryYear + yrOffset;
    const yy = String(actualYear).slice(-2);
    const code = MONTH_CODES[idx];
    const name = MONTH_NAMES[idx];
    specs.push({
      symbol: `NG${code}${yy}.NYM`,
      label: `NG${code}${yy}`,
      monthCode: code,
      deliveryLabel: `${name} '${yy}`,
      monthIndex: idx,
      year: actualYear,
    });
    deliveryMonth += 1;
  }
  return specs;
}

export async function getMarketData(forceRefresh = false): Promise<{
  market: MarketTechnicals;
  termStructure: TermStructureMetrics;
}> {
  const { data, fromCache } = await cachedFetch(
    'market_data_v1',
    60 * 1000, // 1-minute live cache
    async () => {
      const now = new Date();
      const contractSpecs = getUpcomingContractSpecs(now, 8);

      const [c15mRes, c1hRes, c1dRes, ttfRes, clRes, eurUsdRes, ...curveCharts] = await Promise.all([
        fetchYahooChart('NG=F', '5d', '15m').catch(() => null),
        fetchYahooChart('NG=F', '1mo', '1h').catch(() => null),
        fetchYahooChart('NG=F', '1y', '1d').catch(() => null),
        fetchYahooChart('TTF=F', '5d', '1d').catch(() => null),
        fetchYahooChart('CL=F', '5d', '1d').catch(() => null),
        fetchYahooChart('EURUSD=X', '5d', '1d').catch(() => null),
        ...contractSpecs.map((spec) => fetchYahooChart(spec.symbol, '5d', '1d').catch(() => null)),
      ]);

      const candles15m = buildCandleBars(c15mRes, 120);
      const candles1h = buildCandleBars(c1hRes, 120);
      const candles1d = buildCandleBars(c1dRes, 250);

      const frontMeta = c1dRes?.chart?.result?.[0]?.meta ?? c15mRes?.chart?.result?.[0]?.meta;
      const lastBar = candles15m[candles15m.length - 1] ?? candles1d[candles1d.length - 1];
      const prevDayClose =
        candles1d.length >= 2
          ? candles1d[candles1d.length - 2].close
          : frontMeta?.chartPreviousClose ?? lastBar?.close ?? 3.45;
      const lastPrice = frontMeta?.regularMarketPrice ?? lastBar?.close ?? prevDayClose;
      const change = Number((lastPrice - prevDayClose).toFixed(4));
      const changePercent = prevDayClose > 0 ? Number(((change / prevDayClose) * 100).toFixed(2)) : 0;

      const intradayRef = candles15m.length >= 20 ? candles15m : candles1h;
      const atr14 = computeAtr14(intradayRef.length >= 15 ? intradayRef : candles1d);
      const rsi14 = computeRsi14((intradayRef.length >= 15 ? intradayRef : candles1d).map((b) => b.close));
      const vwap = intradayRef[intradayRef.length - 1]?.vwap ?? lastPrice;
      const ema9 = intradayRef[intradayRef.length - 1]?.ema9 ?? lastPrice;
      const ema21 = intradayRef[intradayRef.length - 1]?.ema21 ?? lastPrice;
      const candleFlowDeltaPercent = computeCandleFlowDeltaPercent(intradayRef, 16);
      const scalpFlow4BarPercent = computeCandleFlowDeltaPercent(intradayRef, 4);
      const ref4Ago = intradayRef.length >= 5 ? intradayRef[intradayRef.length - 5] : intradayRef[0];
      const ema9SlopePercent =
        ref4Ago && ref4Ago.ema9 > 0
          ? Number((((ema9 - ref4Ago.ema9) / ref4Ago.ema9) * 100).toFixed(3))
          : 0;
      const scalpReturn1hPercent =
        ref4Ago && ref4Ago.close > 0
          ? Number((((lastPrice - ref4Ago.close) / ref4Ago.close) * 100).toFixed(3))
          : 0;

      const atrPercent = lastPrice > 0 ? Number(((atr14 / lastPrice) * 100).toFixed(2)) : 1.0;
      const volatilityRegime: MarketTechnicals['volatilityRegime'] =
        atrPercent < 0.45 ? 'Сжатая' : atrPercent > 1.05 ? 'Повышенная' : 'Нормальная';

      const trendRegime: MarketTechnicals['trendRegime'] =
        lastPrice > vwap && ema9 > ema21 && rsi14 > 52
          ? 'Бычий тренд'
          : lastPrice < vwap && ema9 < ema21 && rsi14 < 48
            ? 'Медвежий тренд'
            : 'Консолидация';

      // Build forward curve
      const contracts: ForwardContract[] = [];
      for (let i = 0; i < contractSpecs.length; i++) {
        const spec = contractSpecs[i];
        const chart = curveCharts[i];
        const meta = chart?.chart?.result?.[0]?.meta;
        const bars = buildCandleBars(chart, 5);
        const px = meta?.regularMarketPrice ?? bars[bars.length - 1]?.close;
        if (px == null || !Number.isFinite(px)) continue;
        const prev = meta?.chartPreviousClose ?? bars[bars.length - 2]?.close ?? px;
        const chg = Number((px - prev).toFixed(3));
        const chgPct = prev > 0 ? Number(((chg / prev) * 100).toFixed(2)) : 0;
        const vol = bars[bars.length - 1]?.volume ?? 0;
        contracts.push({
          symbol: spec.symbol,
          label: spec.label,
          monthCode: spec.monthCode,
          deliveryLabel: spec.deliveryLabel,
          price: Number(px.toFixed(3)),
          prevClose: Number(prev.toFixed(3)),
          change: chg,
          changePercent: chgPct,
          volume: vol,
          isFront: contracts.length === 0,
        });
      }

      if (contracts.length === 0) {
        contracts.push({
          symbol: 'NG=F',
          label: 'NG Prompt',
          monthCode: 'F',
          deliveryLabel: 'Front Month',
          price: Number(lastPrice.toFixed(3)),
          prevClose: Number(prevDayClose.toFixed(3)),
          change: Number(change.toFixed(3)),
          changePercent,
          volume: lastBar?.volume ?? 0,
          isFront: true,
        });
      }

      const m1 = contracts[0];
      const m2 = contracts[1] ?? m1;
      const m6 = contracts[Math.min(5, contracts.length - 1)] ?? m1;
      const promptSpread = Number((m1.price - m2.price).toFixed(3));
      const curveSlope1to6 = Number((m6.price - m1.price).toFixed(3));

      // Widow-maker spread: March (H) minus April (J)
      const marContract = contracts.find((c) => c.monthCode === 'H');
      const aprContract = contracts.find((c) => c.monthCode === 'J');
      const widowMakerSpread =
        marContract && aprContract ? Number((marContract.price - aprContract.price).toFixed(3)) : null;

      const regime: TermStructureMetrics['regime'] =
        promptSpread > 0.05
          ? 'Бэквордация (дефицит)'
          : promptSpread < -0.05
            ? 'Контанго (избыток)'
            : 'Плоская кривая';

      // Cross-commodity TTF ($/MMBtu) & WTI
      const ttfMeta = ttfRes?.chart?.result?.[0]?.meta;
      const eurUsd = eurUsdRes?.chart?.result?.[0]?.meta?.regularMarketPrice ?? 1.06;
      let ttfUsdMmbtu: number | null = null;
      if (ttfMeta?.regularMarketPrice) {
        ttfUsdMmbtu =
          ttfMeta.currency === 'EUR'
            ? Number(((ttfMeta.regularMarketPrice * eurUsd) / 3.41214).toFixed(2))
            : Number(ttfMeta.regularMarketPrice.toFixed(2));
      }

      const wtiCrudeUsdBbl = clRes?.chart?.result?.[0]?.meta?.regularMarketPrice
        ? Number(clRes.chart.result[0].meta.regularMarketPrice.toFixed(2))
        : null;
      const gasToOilRatio =
        wtiCrudeUsdBbl && lastPrice > 0 ? Number((wtiCrudeUsdBbl / lastPrice).toFixed(1)) : null;

      const last15mBar = candles15m[candles15m.length - 1];
      const lastBarAgeMinutes = last15mBar
        ? Math.max(0, Math.round((Date.now() - last15mBar.time * 1000) / 60000))
        : 9999;
      const usMarketOpen = candles15m.length >= 10 && lastBarAgeMinutes <= 120;

      const market: MarketTechnicals = {
        symbol: 'NG=F',
        lastPrice: Number(lastPrice.toFixed(3)),
        prevClose: Number(prevDayClose.toFixed(3)),
        change: Number(change.toFixed(3)),
        changePercent,
        atr14,
        atrPercent,
        rsi14,
        vwap,
        ema9,
        ema21,
        candleFlowDeltaPercent,
        scalpFlow4BarPercent,
        ema9SlopePercent,
        scalpReturn1hPercent,
        volatilityRegime,
        trendRegime,
        candles15m,
        candles1h,
        candles1d,
        updatedAt: new Date().toISOString(),
        usMarketOpen,
        lastBarAgeMinutes,
        sourceStatus: candles1d.length > 0 ? 'live' : 'fallback',
      };

      const termStructure: TermStructureMetrics = {
        contracts,
        frontMonth: m1,
        promptSpread,
        promptSpreadLabel: `${m1.label} − ${m2.label}`,
        widowMakerSpread,
        widowMakerLabel: marContract && aprContract ? `${marContract.label} − ${aprContract.label}` : 'Мар − Апр',
        curveSlope1to6,
        regime,
        ttfUsdMmbtu,
        wtiCrudeUsdBbl,
        gasToOilRatio,
      };

      return { market, termStructure };
    },
    forceRefresh,
  );

  if (fromCache && data.market.sourceStatus === 'live') {
    return {
      market: { ...data.market, sourceStatus: 'cached' },
      termStructure: data.termStructure,
    };
  }
  return data;
}
