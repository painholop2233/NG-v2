import fs from 'fs';
import https from 'https';
import path from 'path';
import tls from 'tls';
import { fileURLToPath } from 'url';
import type {
  HorizonForecast,
  MarketTechnicals,
  TermStructureMetrics,
  TInvestContractQuote,
  TInvestExtrapolatedHorizon,
  TInvestForecastPayload,
} from '../types.ts';
import { cachedFetch } from './cache.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const ROLLOVER_THRESHOLD_DAYS = 5;
const TINVEST_HOST = 'invest-public-api.tbank.ru';

interface Quotation {
  units?: string | number;
  nano?: number;
}

interface TInvestFutureRaw {
  figi?: string;
  uid?: string;
  ticker?: string;
  classCode?: string;
  name?: string;
  basicAsset?: string;
  expirationDate?: string;
  minPriceIncrement?: Quotation;
  currency?: string;
}

interface TInvestFuturesResponse {
  instruments?: TInvestFutureRaw[];
}

interface TInvestLastPriceRaw {
  figi?: string;
  instrumentUid?: string;
  price?: Quotation;
  time?: string;
}

interface TInvestLastPricesResponse {
  lastPrices?: TInvestLastPriceRaw[];
}

function quotationToNumber(q?: Quotation): number | null {
  if (!q) return null;
  const units = Number(q.units ?? 0);
  const nano = Number(q.nano ?? 0);
  if (!Number.isFinite(units) || !Number.isFinite(nano)) return null;
  const val = units + nano / 1e9;
  return val > 0 ? Number(val.toFixed(4)) : null;
}

function roundToTick(val: number, tick: number): number {
  const safeTick = tick > 0 ? tick : 0.001;
  const rounded = Math.round(val / safeTick) * safeTick;
  return Number(rounded.toFixed(4));
}

function loadTInvestCaBundle(): string[] {
  const certPath = path.resolve(__dirname, '../certs/russian_trusted_root_ca.pem');
  const roots = [...tls.rootCertificates];
  if (fs.existsSync(certPath)) {
    roots.push(fs.readFileSync(certPath, 'utf8'));
  }
  return roots;
}

const CA_BUNDLE = loadTInvestCaBundle();

function callTInvestRpc<T>(endpointPath: string, token: string, body: Record<string, unknown>): Promise<T> {
  return new Promise((resolve, reject) => {
    const payload = JSON.stringify(body);
    let settled = false;

    const finish = (err: Error | null, result?: T) => {
      if (settled) return;
      settled = true;
      clearTimeout(hardTimer);
      if (err) reject(err);
      else resolve(result as T);
    };

    const req = https.request(
      {
        hostname: TINVEST_HOST,
        port: 443,
        path: endpointPath,
        method: 'POST',
        ca: CA_BUNDLE,
        timeout: 8000,
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          Authorization: `Bearer ${token}`,
          'Content-Length': Buffer.byteLength(payload),
        },
      },
      (res) => {
        let raw = '';
        res.on('data', (chunk) => {
          raw += chunk;
        });
        res.on('end', () => {
          if (res.statusCode && res.statusCode >= 200 && res.statusCode < 300) {
            try {
              finish(null, JSON.parse(raw) as T);
            } catch {
              finish(new Error('Invalid JSON from T-Investments API'));
            }
          } else {
            finish(new Error(`T-Investments HTTP ${res.statusCode ?? 500}`));
          }
        });
        res.on('error', (err) => finish(err));
      },
    );

    const hardTimer = setTimeout(() => {
      req.destroy(new Error('T-Investments API hard timeout (9s)'));
      finish(new Error('T-Investments API hard timeout (9s)'));
    }, 9000);

    req.on('timeout', () => {
      req.destroy(new Error('T-Investments API request timed out'));
      finish(new Error('T-Investments API request timed out'));
    });
    req.on('error', (err) => finish(err));
    req.write(payload);
    req.end();
  });
}

function getTInvestToken(): string | null {
  const token =
    process.env.TINVEST_API_TOKEN?.trim() ||
    process.env.TBANK_INVEST_TOKEN?.trim() ||
    process.env.TINKOFF_INVEST_TOKEN?.trim() ||
    '';
  return token.length > 0 ? token : null;
}

const CME_MONTH_ORDER = ['F', 'G', 'H', 'J', 'K', 'M', 'N', 'Q', 'U', 'V', 'X', 'Z'] as const;

function matchCmeContract(
  tinvestTicker: string,
  termStructure: TermStructureMetrics,
  fallbackPrice: number,
): { symbol: string; price: number | null } {
  // MOEX NG contracts expire at end of named month (e.g. NGZ6 exp Dec 30 tracks NYMEX NGF27)
  const m = /^NG([FGHJKMNQUVXZ])(\d{1,2})$/i.exec(tinvestTicker.trim());
  if (m) {
    const code = m[1].toUpperCase();
    const yrDigit = Number(m[2].slice(-1));
    const idx = CME_MONTH_ORDER.indexOf(code as (typeof CME_MONTH_ORDER)[number]);
    if (idx !== -1) {
      const targetIdx = (idx + 1) % 12;
      const targetCode = CME_MONTH_ORDER[targetIdx];
      const targetYrDigit = targetIdx === 0 ? (yrDigit + 1) % 10 : yrDigit;
      const matched = termStructure.contracts.find(
        (c) => c.monthCode === targetCode && c.label.endsWith(String(targetYrDigit)),
      );
      if (matched) {
        return { symbol: matched.symbol, price: matched.price };
      }
    }
  }
  return {
    symbol: termStructure.frontMonth?.symbol ?? 'NG=F',
    price: termStructure.frontMonth?.price ?? fallbackPrice,
  };
}

export function extrapolateForecastsToTInvest(
  payload: Omit<TInvestForecastPayload, 'basis' | 'extrapolatedHorizons'>,
  forecasts: {
    scalp: HorizonForecast;
    intraday: HorizonForecast;
    swing: HorizonForecast;
    weather_cycle: HorizonForecast;
  },
  market: MarketTechnicals,
  termStructure: TermStructureMetrics,
): TInvestForecastPayload {
  const active = payload.activeContract;
  if (!active || active.price == null) {
    return {
      ...payload,
      basis: {
        matchedCmeSymbol: termStructure.frontMonth?.symbol ?? 'NG=F',
        matchedCmePrice: termStructure.frontMonth?.price ?? market.lastPrice,
        basisUsdMmbtu: null,
        basisPercent: null,
      },
      extrapolatedHorizons: [],
    };
  }

  const matchedCme = matchCmeContract(active.ticker, termStructure, market.lastPrice);
  const cmePrice = matchedCme.price ?? market.lastPrice;
  const basisUsdMmbtu = Number((active.price - cmePrice).toFixed(4));
  const basisPercent = cmePrice > 0 ? Number(((basisUsdMmbtu / cmePrice) * 100).toFixed(2)) : null;

  const tick = active.minPriceIncrement || 0.001;
  const scale = active.price / Math.max(0.1, market.lastPrice);

  const horizonList: HorizonForecast[] = [
    forecasts.scalp,
    forecasts.intraday,
    forecasts.swing,
    forecasts.weather_cycle,
  ];

  const extrapolatedHorizons: TInvestExtrapolatedHorizon[] = horizonList.map((h) => {
    const entry = roundToTick(active.price!, tick);
    const slDist = Math.max(tick * 2, Math.abs(h.tradePlan.entryPrice - h.tradePlan.stopLoss) * scale);
    const tp1Dist = Math.max(tick * 3, Math.abs(h.tradePlan.takeProfit1 - h.tradePlan.entryPrice) * scale);
    const tp2Dist = Math.max(tick * 5, Math.abs(h.tradePlan.takeProfit2 - h.tradePlan.entryPrice) * scale);

    const isBearishSide =
      h.tradePlan.action === 'SELL' ||
      (h.tradePlan.action === 'WAIT' && h.calibratedBullishProb < 50);

    const rawTargetDist = Math.abs(entry * (h.expectedReturnPercent / 100));
    const targetDist =
      h.tradePlan.action !== 'WAIT'
        ? Math.min(Math.max(tp1Dist, slDist * 1.25), Math.max(rawTargetDist, slDist * 1.25, tick * 8))
        : rawTargetDist;

    const targetPrice = roundToTick(isBearishSide ? entry - targetDist : entry + targetDist, tick);
    const expectedReturnPercent = Number((((targetPrice - entry) / Math.max(0.1, entry)) * 100).toFixed(2));
    const halfBand = Math.max(tick * 2, ((h.bandHigh - h.bandLow) / 2) * scale);
    const bandLow = roundToTick(targetPrice - halfBand, tick);
    const bandHigh = roundToTick(targetPrice + halfBand, tick);

    const stopLoss = roundToTick(isBearishSide ? entry + slDist : entry - slDist, tick);
    const takeProfit1 = roundToTick(isBearishSide ? entry - tp1Dist : entry + tp1Dist, tick);
    const takeProfit2 = roundToTick(isBearishSide ? entry - tp2Dist : entry + tp2Dist, tick);

    return {
      horizonId: h.horizonId,
      label: h.label,
      signal: h.signal,
      signalLabel: h.signalLabel,
      compositeScore: h.compositeScore,
      calibratedBullishProb: h.calibratedBullishProb,
      expectedReturnPercent,
      targetPrice,
      bandLow,
      bandHigh,
      action: h.tradePlan.action,
      actionLabel: h.tradePlan.actionLabel,
      isTradeable: h.tradePlan.isTradeable,
      noTradeReason: h.tradePlan.noTradeReason,
      entryPrice: entry,
      stopLoss,
      takeProfit1,
      takeProfit2,
      riskReward: h.tradePlan.riskReward,
    };
  });

  return {
    ...payload,
    basis: {
      matchedCmeSymbol: matchedCme.symbol,
      matchedCmePrice: cmePrice,
      basisUsdMmbtu,
      basisPercent,
    },
    extrapolatedHorizons,
  };
}

export async function getTInvestGasContracts(
  forceRefresh = false,
): Promise<Omit<TInvestForecastPayload, 'basis' | 'extrapolatedHorizons'>> {
  const token = getTInvestToken();
  if (!token) {
    return {
      status: 'unconfigured',
      statusMessage:
        'Добавьте TINVEST_API_TOKEN в Secrets, чтобы получать котировки фьючерсов на газ MOEX из API Т‑Инвестиций с автозаменой за 5 дней до экспирации.',
      rolloverThresholdDays: ROLLOVER_THRESHOLD_DAYS,
      activeContract: null,
      rolledFromContract: null,
      nextContract: null,
      contracts: [],
      updatedAt: new Date().toISOString(),
    };
  }

  const { data, fromCache } = await cachedFetch(
    'tinvest_ng_futures_v1',
    60 * 1000,
    async () => {
      try {
        const futuresRes = await callTInvestRpc<TInvestFuturesResponse>(
          '/rest/tinkoff.public.invest.api.contract.v1.InstrumentsService/Futures',
          token,
          { instrumentStatus: 'INSTRUMENT_STATUS_BASE' },
        );

        const nowMs = Date.now();
        const ngContracts = (futuresRes.instruments ?? [])
          .filter((inst) => {
            const ticker = (inst.ticker ?? '').trim();
            const isNgTicker = /^NG[FGHJKMNQUVXZ]\d{1,2}$/i.test(ticker);
            const isSpbFut = inst.classCode === 'SPBFUT';
            const isNgAsset = (inst.basicAsset ?? '').toUpperCase() === 'NG';
            return isSpbFut && isNgTicker && (isNgAsset || ticker.toUpperCase().startsWith('NG')) && Boolean(inst.expirationDate);
          })
          .map((inst) => {
            const expMs = new Date(inst.expirationDate!).getTime();
            const daysToExp = Number(((expMs - nowMs) / (1000 * 60 * 60 * 24)).toFixed(2));
            return {
              raw: inst,
              daysToExp,
            };
          })
          .filter((item) => Number.isFinite(item.daysToExp) && item.daysToExp > 0)
          .sort((a, b) => a.daysToExp - b.daysToExp)
          .slice(0, 8);

        if (ngContracts.length === 0) {
          return {
            status: 'error' as const,
            statusMessage: 'No active MOEX NG futures contracts returned by T-Investments API.',
            rolloverThresholdDays: ROLLOVER_THRESHOLD_DAYS,
            activeContract: null,
            rolledFromContract: null,
            nextContract: null,
            contracts: [],
            updatedAt: new Date().toISOString(),
          };
        }

        const uids = ngContracts
          .map((c) => c.raw.uid || c.raw.figi || '')
          .filter((id) => id.length > 0);

        const pricesRes = await callTInvestRpc<TInvestLastPricesResponse>(
          '/rest/tinkoff.public.invest.api.contract.v1.MarketDataService/GetLastPrices',
          token,
          { instrumentId: uids },
        );

        const priceMap = new Map<string, { price: number | null; time: string | null }>();
        for (const lp of pricesRes.lastPrices ?? []) {
          const px = quotationToNumber(lp.price);
          if (lp.instrumentUid) priceMap.set(lp.instrumentUid, { price: px, time: lp.time ?? null });
          if (lp.figi) priceMap.set(lp.figi, { price: px, time: lp.time ?? null });
        }

        // Apply 5-day pre-expiration automatic rollover
        let activeIdx = ngContracts.findIndex((c) => c.daysToExp > ROLLOVER_THRESHOLD_DAYS);
        if (activeIdx === -1) activeIdx = ngContracts.length - 1;

        const contracts: TInvestContractQuote[] = ngContracts.map((item, idx) => {
          const uid = item.raw.uid ?? '';
          const figi = item.raw.figi ?? '';
          const quote = priceMap.get(uid) ?? priceMap.get(figi);
          const tick = quotationToNumber(item.raw.minPriceIncrement) ?? 0.001;
          return {
            figi,
            uid,
            ticker: item.raw.ticker ?? '',
            name: item.raw.name ?? item.raw.ticker ?? 'NG Future',
            expirationDate: item.raw.expirationDate!,
            daysToExpiration: item.daysToExp,
            price: quote?.price ?? null,
            quoteTime: quote?.time ?? null,
            minPriceIncrement: tick,
            currency: item.raw.currency ?? 'rub',
            isRolledOut: item.daysToExp <= ROLLOVER_THRESHOLD_DAYS,
            isActiveTarget: idx === activeIdx,
          };
        });

        const activeContract = contracts[activeIdx] ?? null;
        const rolledFromContract =
          activeIdx > 0 && contracts[0]?.isRolledOut ? contracts[0] : null;
        const nextContract = contracts[activeIdx + 1] ?? null;

        const statusMessage = rolledFromContract && activeContract
          ? `Авторолловер за 5 дн.: ${rolledFromContract.ticker} (${rolledFromContract.daysToExpiration.toFixed(1)} дн. до экспирации) заменён на ${activeContract.ticker}.`
          : activeContract
            ? `Отслеживается ближайший контракт ${activeContract.ticker} (до экспирации ${activeContract.daysToExpiration.toFixed(1)} дн.; автозамена при ≤ ${ROLLOVER_THRESHOLD_DAYS}.0 дн.).`
            : 'Активный контракт не выбран.';

        return {
          status: 'live' as const,
          statusMessage,
          rolloverThresholdDays: ROLLOVER_THRESHOLD_DAYS,
          activeContract,
          rolledFromContract,
          nextContract,
          contracts,
          updatedAt: new Date().toISOString(),
        };
      } catch (err) {
        return {
          status: 'error' as const,
          statusMessage:
            err instanceof Error
              ? `API Т‑Инвестиций недоступно (${err.message}). Проверьте права токена TINVEST_API_TOKEN.`
              : 'API Т‑Инвестиций недоступно.',
          rolloverThresholdDays: ROLLOVER_THRESHOLD_DAYS,
          activeContract: null,
          rolledFromContract: null,
          nextContract: null,
          contracts: [],
          updatedAt: new Date().toISOString(),
        };
      }
    },
    forceRefresh,
  );

  if (fromCache && data.status === 'live') {
    return { ...data, status: 'cached' };
  }
  return data;
}
