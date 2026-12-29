import type {
  BacktestPoint,
  BacktestSummary,
  ForecastFactor,
  FullQuantTerminalPayload,
  FundamentalsPayload,
  HorizonForecast,
  MarketTechnicals,
  ScenarioOverrides,
  TermStructureMetrics,
  TInvestForecastPayload,
  WeatherCompositePayload,
} from '../types.ts';
import { extrapolateForecastsToTInvest } from './tinvestService.ts';

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function classifySeason(date: Date): FullQuantTerminalPayload['regime']['seasonalPhase'] {
  const m = date.getUTCMonth(); // 0=Jan .. 11=Dec
  if (m === 10 || m === 11 || m === 0 || m === 1 || m === 2) return 'Зимний отбор';
  if (m === 3 || m === 4) return 'Весеннее межсезонье';
  if (m === 5 || m === 6 || m === 7 || m === 8) return 'Летняя закачка';
  return 'Осеннее межсезонье';
}

function computeWeatherElasticity(
  seasonalPhase: FullQuantTerminalPayload['regime']['seasonalPhase'],
  surplusBcf: number,
): number {
  const seasonBase =
    seasonalPhase === 'Зимний отбор'
      ? 1.15
      : seasonalPhase === 'Летняя закачка'
        ? 0.95
        : 0.8;
  const storageAdj = clamp(1 - surplusBcf / 900, 0.72, 1.45);
  return Number((seasonBase * storageAdj).toFixed(2));
}

function fitRidgeLinear(X: number[][], y: number[], lambda = 8.0): number[] {
  const n = X.length;
  const p = X[0]?.length ?? 0;
  if (n < 15 || p === 0) return Array(p).fill(0);

  const XtX: number[][] = Array.from({ length: p }, () => Array(p).fill(0));
  const Xty: number[] = Array(p).fill(0);

  for (let i = 0; i < n; i++) {
    for (let j = 0; j < p; j++) {
      Xty[j] += X[i][j] * y[i];
      for (let k = 0; k < p; k++) {
        XtX[j][k] += X[i][j] * X[i][k];
      }
    }
  }
  for (let j = 0; j < p; j++) {
    XtX[j][j] += lambda;
  }

  const A = XtX.map((row, idx) => [...row, Xty[idx]]);
  for (let col = 0; col < p; col++) {
    let pivotRow = col;
    for (let r = col + 1; r < p; r++) {
      if (Math.abs(A[r][col]) > Math.abs(A[pivotRow][col])) pivotRow = r;
    }
    const tmp = A[col];
    A[col] = A[pivotRow];
    A[pivotRow] = tmp;

    const div = Math.abs(A[col][col]) < 1e-8 ? 1e-8 : A[col][col];
    for (let c = col; c <= p; c++) A[col][c] /= div;

    for (let r = 0; r < p; r++) {
      if (r === col) continue;
      const factor = A[r][col];
      for (let c = col; c <= p; c++) {
        A[r][c] -= factor * A[col][c];
      }
    }
  }

  return A.map((row) => row[p]);
}

function runWalkForwardBacktest(
  market: MarketTechnicals,
  weather: WeatherCompositePayload,
  fundamentals: FundamentalsPayload,
): BacktestSummary {
  const bars = market.candles1d;
  const weatherByDate = new Map(weather.historicalDailyWeather.map((w) => [w.date, w]));
  const storageHist = fundamentals.storage.history;
  const cotHist = fundamentals.cot.history;

  const getStorageSurplusOnDate = (dateStr: string): number => {
    for (const s of storageHist) {
      if (s.period <= dateStr) return s.surplusVs5YrBcf;
    }
    return fundamentals.storage.surplusVs5YrBcf;
  };

  const getCotPctOnDate = (dateStr: string): number => {
    for (const c of cotHist) {
      if (c.reportDate <= dateStr) return c.managedMoneyNetPctOi;
    }
    return fundamentals.cot.managedMoneyNetPctOi;
  };

  interface SampleRow {
    date: string;
    price: number;
    features: number[];
    ret2d: number;
    ret5d: number;
  }

  const samples: SampleRow[] = [];
  for (let i = 10; i < bars.length - 5; i++) {
    const b = bars[i];
    const dateStr = b.iso.slice(0, 10);
    const w = weatherByDate.get(dateStr);
    const prevW = weatherByDate.get(bars[i - 1].iso.slice(0, 10));
    const tddAnom = w?.tddAnomaly ?? 0;
    const tddShift = w && prevW ? w.tddAnomaly - prevW.tddAnomaly : 0;
    const surplus = getStorageSurplusOnDate(dateStr);
    const cotPct = getCotPctOnDate(dateStr);

    const ret5Prior = (b.close - bars[i - 5].close) / Math.max(0.1, bars[i - 5].close);
    const weatherFeat = clamp((tddAnom * 0.7 + tddShift * 1.4) / 10, -2.5, 2.5);
    const storageFeat = clamp(-surplus / 250, -2.5, 2.5);
    const cotFeat = clamp(-cotPct / 12, -2.5, 2.5);
    const momFeat = clamp(-ret5Prior * 8, -2.5, 2.5);

    const ret2d = (bars[i + 2].close - b.close) / Math.max(0.1, b.close);
    const ret5d = (bars[i + 5].close - b.close) / Math.max(0.1, b.close);

    samples.push({
      date: dateStr,
      price: b.close,
      features: [weatherFeat, storageFeat, cotFeat, momFeat],
      ret2d,
      ret5d,
    });
  }

  const recentSamples = samples.slice(-180);
  const minTrain = 45;
  const series: BacktestPoint[] = [];
  let equity = 100;
  let benchmark = 100;
  let peakEquity = 100;
  let maxDd = 0;

  let hits2d = 0;
  let active2d = 0;
  let hits5d = 0;
  let active5d = 0;
  let absErrSum = 0;
  let sqErrSum = 0;
  const dailyStrategyRets: number[] = [];

  for (let i = minTrain; i < recentSamples.length; i++) {
    const trainX = recentSamples.slice(0, i).map((s) => s.features);
    const trainY = recentSamples.slice(0, i).map((s) => s.ret2d);
    const betas = fitRidgeLinear(trainX, trainY, 12.0);

    const curr = recentSamples[i];
    const predRet2d = curr.features.reduce((acc, f, idx) => acc + f * betas[idx], 0);
    const structuralScore =
      curr.features[0] * 0.45 + curr.features[1] * 0.25 + curr.features[2] * 0.15 + curr.features[3] * 0.15;
    const blendedPredRet = 0.45 * predRet2d + 0.55 * (structuralScore * 0.022);
    const compositeScore = Number(clamp((blendedPredRet / 0.03) * 50, -100, 100).toFixed(1));

    const predictedDir: 1 | 0 | -1 = compositeScore >= 8 ? 1 : compositeScore <= -8 ? -1 : 0;
    const actual2d = curr.ret2d;
    const actual5d = curr.ret5d;

    if (predictedDir !== 0) {
      active2d += 1;
      if ((predictedDir > 0 && actual2d > 0) || (predictedDir < 0 && actual2d < 0)) hits2d += 1;
      active5d += 1;
      if ((predictedDir > 0 && actual5d > 0) || (predictedDir < 0 && actual5d < 0)) hits5d += 1;
    }

    const predPrice = curr.price * (1 + clamp(blendedPredRet, -0.08, 0.08));
    const actualPrice2d = curr.price * (1 + actual2d);
    const err = predPrice - actualPrice2d;
    absErrSum += Math.abs(err);
    sqErrSum += err * err;

    const stepRet = predictedDir === 0 ? 0 : predictedDir * (actual2d * 0.5) - 0.0004;
    dailyStrategyRets.push(stepRet);
    equity *= 1 + stepRet;
    const benchRet = actual2d * 0.5;
    benchmark *= 1 + benchRet;

    if (equity > peakEquity) peakEquity = equity;
    const dd = ((peakEquity - equity) / peakEquity) * 100;
    if (dd > maxDd) maxDd = dd;

    series.push({
      date: curr.date,
      actualPrice: Number(curr.price.toFixed(3)),
      predictedDir,
      actualReturn2dPct: Number((actual2d * 100).toFixed(2)),
      strategyEquity: Number(equity.toFixed(2)),
      benchmarkEquity: Number(benchmark.toFixed(2)),
      compositeScore,
    });
  }

  const count = Math.max(1, series.length);
  const meanRet = dailyStrategyRets.reduce((s, v) => s + v, 0) / Math.max(1, dailyStrategyRets.length);
  const stdRet = Math.sqrt(
    dailyStrategyRets.reduce((s, v) => s + (v - meanRet) ** 2, 0) / Math.max(1, dailyStrategyRets.length),
  );
  const sharpe = stdRet > 0 ? Number(((meanRet / stdRet) * Math.sqrt(252)).toFixed(2)) : 0;

  const bucketDefs = [
    { id: 'sb', label: 'Сильный медвежий (≤ -25)', test: (s: number) => s <= -25 },
    { id: 'mb', label: 'Умеренный медвежий (-25 .. -8)', test: (s: number) => s > -25 && s <= -8 },
    { id: 'nt', label: 'Нейтральный (-8 .. +8)', test: (s: number) => s > -8 && s < 8 },
    { id: 'ml', label: 'Умеренный бычий (+8 .. +25)', test: (s: number) => s >= 8 && s < 25 },
    { id: 'sl', label: 'Сильный бычий (≥ +25)', test: (s: number) => s >= 25 },
  ];

  const calibrationBuckets = bucketDefs.map((b) => {
    const rows = series.filter((pt) => b.test(pt.compositeScore));
    const bullishRate =
      rows.length > 0 ? (rows.filter((r) => r.actualReturn2dPct > 0).length / rows.length) * 100 : 50;
    const avgRet =
      rows.length > 0 ? rows.reduce((s, r) => s + r.actualReturn2dPct, 0) / rows.length : 0;
    return {
      bucketLabel: b.label,
      sampleCount: rows.length,
      empiricalBullishRatePct: Number(bullishRate.toFixed(1)),
      avg2dReturnPct: Number(avgRet.toFixed(2)),
    };
  });

  const finalBetas = fitRidgeLinear(
    recentSamples.map((s) => s.features),
    recentSamples.map((s) => s.ret2d),
    10.0,
  );
  const featureNames = [
    'Аномалия и сдвиг GWDD',
    'Буфер запасов EIA',
    'Сжатие позиций CFTC COT',
    '5-дн. возврат к среднему / Поток',
  ];

  return {
    sampleDays: series.length,
    startDate: series[0]?.date ?? '',
    endDate: series[series.length - 1]?.date ?? '',
    hitRate2dPercent: active2d > 0 ? Number(((hits2d / active2d) * 100).toFixed(1)) : 50,
    hitRate5dPercent: active5d > 0 ? Number(((hits5d / active5d) * 100).toFixed(1)) : 50,
    maeUsdMmbtu: Number((absErrSum / count).toFixed(3)),
    rmseUsdMmbtu: Number(Math.sqrt(sqErrSum / count).toFixed(3)),
    strategySharpe: sharpe,
    strategyTotalReturnPct: Number((equity - 100).toFixed(1)),
    benchmarkTotalReturnPct: Number((benchmark - 100).toFixed(1)),
    maxDrawdownPct: Number(maxDd.toFixed(1)),
    calibrationBuckets,
    learnedWeights: featureNames.map((name, idx) => ({
      feature: name,
      standardizedBeta: Number(((finalBetas[idx] ?? 0) * 100).toFixed(2)),
      tStat: Number((((finalBetas[idx] ?? 0) * Math.sqrt(recentSamples.length)) / 0.04).toFixed(2)),
    })),
    series,
  };
}

function calibratedProbabilityFromScore(score: number, backtest: BacktestSummary): number {
  const logistic = 50 + 42 * Math.tanh(score / 42);
  let idxMatch = 2;
  if (score <= -25) idxMatch = 0;
  else if (score <= -8) idxMatch = 1;
  else if (score < 8) idxMatch = 2;
  else if (score < 25) idxMatch = 3;
  else idxMatch = 4;

  const matching = backtest.calibrationBuckets[idxMatch];
  if (matching && matching.sampleCount >= 8) {
    return Number((0.45 * matching.empiricalBullishRatePct + 0.55 * logistic).toFixed(1));
  }
  return Number(logistic.toFixed(1));
}

function buildHorizonForecast(
  horizonId: HorizonForecast['horizonId'],
  label: string,
  timeframe: string,
  factors: ForecastFactor[],
  market: MarketTechnicals,
  backtest: BacktestSummary,
  atrMultiplierSl: number,
  atrMultiplierTp: number,
  horizonPriceScale: number,
): HorizonForecast {
  const compositeScore = Number(
    clamp(factors.reduce((sum, f) => sum + f.weightedContribution, 0), -100, 100).toFixed(1),
  );

  const marketOpen = market.usMarketOpen ?? true;
  const rawSignal: HorizonForecast['signal'] =
    compositeScore >= 16 ? 'BULLISH' : compositeScore <= -16 ? 'BEARISH' : 'NEUTRAL';

  const rawProb = calibratedProbabilityFromScore(compositeScore, backtest);
  const calibratedBullishProb = marketOpen
    ? rawProb
    : Number((50 + (rawProb - 50) * 0.2).toFixed(1));

  const signal: HorizonForecast['signal'] = marketOpen ? rawSignal : 'NEUTRAL';
  const signalLabel =
    signal === 'BULLISH'
      ? 'Бычий сигнал'
      : signal === 'BEARISH'
        ? 'Медвежий сигнал'
        : !marketOpen
          ? 'Нейтрально (CME закрыт)'
          : 'Нейтрально / Коридор';

  const price = market.lastPrice;
  const atr = Math.max(0.015, market.atr14);
  const slDist = Number((atr * atrMultiplierSl).toFixed(3));
  const tp1Dist = Number((atr * atrMultiplierTp).toFixed(3));
  const tp2Dist = Number((atr * atrMultiplierTp * 1.65).toFixed(3));

  const rawExpectedPct = (compositeScore / 100) * horizonPriceScale;
  const rawTargetDist = Math.abs(price * (rawExpectedPct / 100));

  let action: HorizonForecast['tradePlan']['action'] =
    signal === 'BULLISH' ? 'BUY' : signal === 'BEARISH' ? 'SELL' : 'WAIT';
  let isTradeable = action !== 'WAIT' && marketOpen;
  let noTradeReason: string | null = !marketOpen
    ? `Биржа CME (NG=F) закрыта / котировки не обновляются (${market.lastBarAgeMinutes} мин.)`
    : action === 'WAIT'
      ? `Слабый сигнал (индекс ${compositeScore > 0 ? '+' : ''}${compositeScore} в зоне ±16)`
      : null;

  const isBearishSide = action === 'SELL' || (action === 'WAIT' && calibratedBullishProb < 50);

  // Ensure directional targets maintain >= 1.25:1 R:R vs Stop Loss (capped at TP1)
  const targetDist =
    action !== 'WAIT'
      ? Math.min(Math.max(tp1Dist, slDist * 1.25), Math.max(rawTargetDist, slDist * 1.25))
      : rawTargetDist;

  const signedTargetDist = isBearishSide ? -targetDist : targetDist;
  const targetPrice = Number((price + signedTargetDist).toFixed(3));
  const expectedReturnPercent = Number(((signedTargetDist / Math.max(0.1, price)) * 100).toFixed(2));

  if (isTradeable && targetDist < 0.008) {
    isTradeable = false;
    action = 'WAIT';
    noTradeReason = 'Слишком малый ход до цели (< 8 пт): съедается спредом и комиссией';
  }

  const actionLabel =
    action === 'BUY'
      ? 'Покупка (Long)'
      : action === 'SELL'
        ? 'Продажа (Short)'
        : !marketOpen
          ? 'Вне рынка (CME закрыт)'
          : 'Вне рынка / От границ';

  const bandHalf = Number((atr * atrMultiplierTp * 0.85).toFixed(3));
  const bandLow = Number((targetPrice - bandHalf).toFixed(3));
  const bandHigh = Number((targetPrice + bandHalf).toFixed(3));

  const stopLoss = isBearishSide
    ? Number((price + slDist).toFixed(3))
    : Number((price - slDist).toFixed(3));
  const takeProfit1 = isBearishSide
    ? Number((price - tp1Dist).toFixed(3))
    : Number((price + tp1Dist).toFixed(3));
  const takeProfit2 = isBearishSide
    ? Number((price - tp2Dist).toFixed(3))
    : Number((price + tp2Dist).toFixed(3));

  const entryHalf = Number((atr * (horizonId === 'scalp' ? 0.25 : 0.4)).toFixed(3));
  const topDriver = [...factors].sort(
    (a, b) => Math.abs(b.weightedContribution) - Math.abs(a.weightedContribution),
  )[0];

  const rationale = !isTradeable
    ? `${noTradeReason}. Ориентир VWAP: $${market.vwap.toFixed(3)}.`
    : `Ключевой драйвер: ${topDriver.name} (${topDriver.rawScore > 0 ? '+' : ''}${topDriver.rawScore}). Стоп ${atrMultiplierSl}× ATR(14) ($${slDist.toFixed(3)}), TP1 ${atrMultiplierTp}× ATR ($${tp1Dist.toFixed(3)}), цель ≥ 1.25:1, TP1 R:R ${(tp1Dist / slDist).toFixed(2)}:1.`;

  return {
    horizonId,
    label,
    timeframe,
    signal,
    signalLabel,
    compositeScore,
    calibratedBullishProb,
    expectedReturnPercent,
    targetPrice,
    bandLow,
    bandHigh,
    tradePlan: {
      action,
      actionLabel,
      isTradeable,
      noTradeReason,
      entryPrice: price,
      entryLow: Number((price - entryHalf).toFixed(3)),
      entryHigh: Number((price + entryHalf).toFixed(3)),
      stopLoss,
      takeProfit1,
      takeProfit2,
      riskReward: Number((tp1Dist / Math.max(0.001, slDist)).toFixed(2)),
      atrMultiplierSl,
      atrMultiplierTp,
      rationale,
    },
    factors,
  };
}

export function buildQuantTerminalPayload(
  market: MarketTechnicals,
  termStructure: TermStructureMetrics,
  weather: WeatherCompositePayload,
  fundamentals: FundamentalsPayload,
  scenario: ScenarioOverrides,
  tinvestRaw: Omit<TInvestForecastPayload, 'basis' | 'extrapolatedHorizons'>,
): FullQuantTerminalPayload {
  const now = new Date();
  const seasonalPhase = classifySeason(now);
  const elasticity = computeWeatherElasticity(seasonalPhase, fundamentals.storage.surplusVs5YrBcf);

  const backtest = runWalkForwardBacktest(market, weather, fundamentals);

  const adjTdd1to5 = weather.horizonSummary.days1to5AnomalyTdd - scenario.tempShiftF * 4.5;
  const adjTdd6to15 =
    weather.horizonSummary.days6to10AnomalyTdd +
    weather.horizonSummary.days11to15AnomalyTdd -
    scenario.tempShiftF * 9.0;
  const adjPowerBurnBcfd = fundamentals.powerBurn.currentBcfd + scenario.powerAndLngShiftBcfd;
  const adjStorageSurplus = fundamentals.storage.surplusVs5YrBcf + scenario.storageSurpriseBcf;
  const adjPromptSpread = termStructure.promptSpread + scenario.curveSpreadShiftUsd;

  const microFlowScore = clamp(market.candleFlowDeltaPercent * 2.2, -100, 100);
  const scalp1hFlowScore = Number(
    clamp(market.scalpFlow4BarPercent * 1.8 + market.scalpReturn1hPercent * 35, -100, 100).toFixed(1),
  );

  const vwapDistPct = ((market.lastPrice - market.vwap) / Math.max(0.1, market.vwap)) * 100;
  const emaDistPct = ((market.ema9 - market.ema21) / Math.max(0.1, market.ema21)) * 100;
  // Only dampen genuine RSI extremes (>74 / <26) instead of fighting mid-range trend (RSI 30..70)
  const rsiExhaustion =
    market.rsi14 > 74 ? -(market.rsi14 - 74) * 1.5 : market.rsi14 < 26 ? (26 - market.rsi14) * 1.5 : 0;
  const overextDampener = Math.abs(vwapDistPct) > 2.0 ? 0.72 : 1.0;

  const techMomentumScore = Number(
    clamp((vwapDistPct * 28 + emaDistPct * 35 + rsiExhaustion) * overextDampener, -100, 100).toFixed(1),
  );

  const scalpPullbackScore = Number(
    clamp(
      (market.ema9SlopePercent * 95 +
        (market.lastPrice >= market.vwap ? 18 : -18) +
        (market.ema9 >= market.ema21 ? 12 : -12) +
        rsiExhaustion) *
        overextDampener,
      -100,
      100,
    ).toFixed(1),
  );

  const scalpVolatilityScore = Number(
    clamp(
      (market.atrPercent >= 0.45 ? 1 : 0.4) *
        Math.sign(market.scalpFlow4BarPercent || vwapDistPct) *
        Math.min(100, Math.abs(vwapDistPct) * 40 + 25),
      -100,
      100,
    ).toFixed(1),
  );

  const gwdd1to5Score = Number(clamp((adjTdd1to5 / 22) * 100 * elasticity, -100, 100).toFixed(1));
  const gwdd6to15Score = Number(clamp((adjTdd6to15 / 40) * 100 * elasticity, -100, 100).toFixed(1));

  const ecmwfSpreadF = weather.horizonSummary.ecmwfVsGfs15DaySpreadF;
  const modelSpreadScore = Number(clamp(-ecmwfSpreadF * 24, -100, 100).toFixed(1));

  const widowMakerBoost = termStructure.widowMakerSpread != null ? termStructure.widowMakerSpread * 35 : 0;
  const curveScore = Number(clamp(adjPromptSpread * 110 + widowMakerBoost, -100, 100).toFixed(1));

  const storageSurplusScore = Number(
    clamp((-adjStorageSurplus / 280) * 100 + -fundamentals.storage.impliedSurpriseBcf * 1.4, -100, 100).toFixed(1),
  );

  const powerBurnScore = Number(
    clamp((adjPowerBurnBcfd - 31.0) * 12 + (18 - fundamentals.powerBurn.windSharePercent) * 1.8, -100, 100).toFixed(1),
  );

  const cotPctOi = fundamentals.cot.managedMoneyNetPctOi;
  const cotScore = Number(clamp(-cotPctOi * 5.8, -100, 100).toFixed(1));

  const makeFactor = (
    id: string,
    name: string,
    category: ForecastFactor['category'],
    weightPercent: number,
    rawScore: number,
    status: string,
    detail: string,
  ): ForecastFactor => ({
    id,
    name,
    category,
    weightPercent,
    rawScore,
    weightedContribution: Number(((rawScore * weightPercent) / 100).toFixed(2)),
    status,
    detail,
  });

  // 0. СКАЛЬП ГОРИЗОНТ (1 ЧАС · M15)
  const scalpFactors: ForecastFactor[] = [
    makeFactor(
      'scalp_flow_1h',
      'Импульс потока объёма за 1 час (4 × M15 CLV)',
      'Микроструктура',
      40,
      scalp1hFlowScore,
      market.scalpFlow4BarPercent >= 0 ? 'Покупательская агрессия' : 'Давление продавцов',
      `Дельта последних 4 свечей: ${market.scalpFlow4BarPercent > 0 ? '+' : ''}${market.scalpFlow4BarPercent}% · Изменение за 1 ч: ${market.scalpReturn1hPercent > 0 ? '+' : ''}${market.scalpReturn1hPercent}%`,
    ),
    makeFactor(
      'scalp_ema9_vwap',
      'Наклон EMA-9 и положение к VWAP / RSI(14)',
      'Микроструктура',
      30,
      scalpPullbackScore,
      market.lastPrice >= market.vwap ? 'Выше сессионного VWAP' : 'Ниже сессионного VWAP',
      `Наклон EMA9: ${market.ema9SlopePercent > 0 ? '+' : ''}${market.ema9SlopePercent}% · VWAP $${market.vwap.toFixed(3)} · RSI ${market.rsi14}`,
    ),
    makeFactor(
      'scalp_atr_break',
      'Режим волатильности M15 и пробой ATR(14)',
      'Микроструктура',
      15,
      scalpVolatilityScore,
      `Волатильность: ${market.volatilityRegime}`,
      `ATR(14): $${market.atr14.toFixed(3)} (${market.atrPercent}%) · Тренд: ${market.trendRegime}`,
    ),
    makeFactor(
      'scalp_macro_bias',
      'Фоновый спрос: EIA-930 и погода (дни 1–5)',
      'Фундаментал',
      15,
      Number(((powerBurnScore * 0.5 + gwdd1to5Score * 0.5)).toFixed(1)),
      adjPowerBurnBcfd >= 31 ? 'Поддержка генерации' : 'Спокойный фон',
      `Генерация США: ${adjPowerBurnBcfd.toFixed(1)} Bcf/d · Аномалия TDD 1–5 дн.: ${adjTdd1to5 > 0 ? '+' : ''}${adjTdd1to5.toFixed(1)}`,
    ),
  ];

  // 1. ИНТРАДЕЙ (1–6 ЧАСОВ)
  const intradayFactors: ForecastFactor[] = [
    makeFactor(
      'tech_momentum',
      'Структура цены (VWAP, EMA 9/21, RSI 14)',
      'Микроструктура',
      30,
      techMomentumScore,
      market.lastPrice >= market.vwap ? 'Выше сессионного VWAP' : 'Ниже сессионного VWAP',
      `VWAP $${market.vwap.toFixed(3)} · EMA9 $${market.ema9.toFixed(3)} · EMA21 $${market.ema21.toFixed(3)} · RSI ${market.rsi14}`,
    ),
    makeFactor(
      'micro_flow',
      'Дисбаланс объёмов по свечам (16 баров CLV)',
      'Микроструктура',
      20,
      Number(microFlowScore.toFixed(1)),
      market.candleFlowDeltaPercent >= 0 ? 'Чистый спрос покупателей' : 'Преобладание продаж',
      `Дельта объёмов (16 свечей): ${market.candleFlowDeltaPercent > 0 ? '+' : ''}${market.candleFlowDeltaPercent}%`,
    ),
    makeFactor(
      'power_burn',
      'Почасовой спрос электростанций EIA-930 и ветер',
      'Фундаментал',
      20,
      powerBurnScore,
      adjPowerBurnBcfd >= 31 ? 'Повышенный расход на генерацию' : 'Умеренный расход на генерацию',
      `Спрос US48: ${adjPowerBurnBcfd.toFixed(1)} Bcf/d экв. · Доля ветра: ${fundamentals.powerBurn.windSharePercent}%`,
    ),
    makeFactor(
      'gwdd_short',
      'Аномалия GWDD на дни 1–5 (5 регионов США)',
      'Погода',
      20,
      gwdd1to5Score,
      adjTdd1to5 >= 5 ? 'Холоднее 5-летней нормы' : adjTdd1to5 <= -5 ? 'Теплее 5-летней нормы' : 'Около нормы',
      `Аномалия TDD: ${adjTdd1to5 > 0 ? '+' : ''}${adjTdd1to5.toFixed(1)} TDD · Эластичность ${elasticity}×`,
    ),
    makeFactor(
      'curve_prompt',
      'Спред ближних фьючерсов (срочная структура)',
      'Кривая фьючерсов',
      10,
      curveScore,
      adjPromptSpread >= 0 ? 'Бэквордация' : 'Контанго',
      `${termStructure.promptSpreadLabel}: ${adjPromptSpread >= 0 ? '+' : ''}$${adjPromptSpread.toFixed(3)}/MMBtu`,
    ),
  ];

  const dailyBars = market.candles1d;
  const dailyRet5Pct =
    dailyBars.length >= 6 && dailyBars[dailyBars.length - 6].close > 0
      ? ((market.lastPrice - dailyBars[dailyBars.length - 6].close) / dailyBars[dailyBars.length - 6].close) * 100
      : 0;
  const lastDaily = dailyBars[dailyBars.length - 1];
  const dailyEmaScore = lastDaily ? (lastDaily.close >= lastDaily.ema21 ? 25 : -25) : 0;
  const swingPriceTrendScore = Number(
    clamp(dailyRet5Pct * 9 + dailyEmaScore + techMomentumScore * 0.35, -100, 100).toFixed(1),
  );

  // 2. СВИНГ (24–48 ЧАСОВ)
  const swingFactors: ForecastFactor[] = [
    makeFactor(
      'gwdd_ens_6_15',
      'Ансамбль GWDD на дни 6–15 (GEFS + ECMWF)',
      'Погода',
      25,
      gwdd6to15Score,
      adjTdd6to15 >= 10 ? 'Сдвиг в сторону холода' : adjTdd6to15 <= -10 ? 'Сдвиг в сторону тепла' : 'Около нормы',
      `Аномалия TDD 6–15 дн.: ${adjTdd6to15 > 0 ? '+' : ''}${adjTdd6to15.toFixed(1)} · Разброс ансамбля ±${weather.horizonSummary.avgEnsembleSpreadF}°F`,
    ),
    makeFactor(
      'ecmwf_gfs_div',
      'Расхождение моделей ECMWF vs GFS',
      'Погода',
      15,
      modelSpreadScore,
      ecmwfSpreadF < -0.5 ? 'ECMWF холоднее GFS' : ecmwfSpreadF > 0.5 ? 'ECMWF теплее GFS' : 'Модели согласованы',
      `Средний спред ECMWF − GFS (15 дн.): ${ecmwfSpreadF > 0 ? '+' : ''}${ecmwfSpreadF}°F`,
    ),
    makeFactor(
      'curve_structure',
      'Форвардная кривая CME и спред Mar–Apr',
      'Кривая фьючерсов',
      15,
      curveScore,
      termStructure.regime,
      `Ближний спред $${adjPromptSpread.toFixed(3)} · Наклон M1–M6 $${termStructure.curveSlope1to6.toFixed(3)}`,
    ),
    makeFactor(
      'eia_storage',
      'Запасы в ПХГ EIA и расчётный сюрприз недели',
      'Фундаментал',
      15,
      storageSurplusScore,
      fundamentals.storage.cushionRegime,
      `Отклонение от 5Y: ${adjStorageSurplus > 0 ? '+' : ''}${adjStorageSurplus} Bcf · Прогноз отчёта: ${fundamentals.storage.weatherImpliedNextChangeBcf} Bcf`,
    ),
    makeFactor(
      'cftc_cot',
      'Позиционирование фондов CFTC COT (Managed Money)',
      'Позиционирование',
      15,
      cotScore,
      fundamentals.cot.squeezeRisk,
      `Чистая позиция MM: ${fundamentals.cot.managedMoneyNet.toLocaleString()} (${cotPctOi}% OI · ${fundamentals.cot.net52WeekPercentile}-й перц.)`,
    ),
    makeFactor(
      'swing_price_trend',
      'Ценовой тренд D1 и фильтр импульса',
      'Микроструктура',
      15,
      swingPriceTrendScore,
      swingPriceTrendScore >= 15 ? 'Подтверждение роста' : swingPriceTrendScore <= -15 ? 'Давление вниз' : 'Нейтральный тренд',
      `5-дн. ход: ${dailyRet5Pct > 0 ? '+' : ''}${dailyRet5Pct.toFixed(2)}% · Техн. импульс ${techMomentumScore > 0 ? '+' : ''}${techMomentumScore}`,
    ),
  ];

  // 3. ПОГОДНЫЙ ЦИКЛ (5–15 ДНЕЙ)
  const weatherCycleFactors: ForecastFactor[] = [
    makeFactor(
      'gwdd_15d_total',
      'Совокупный 15-дневный ансамбль GWDD (5 регионов)',
      'Погода',
      40,
      Number(((gwdd1to5Score * 0.35 + gwdd6to15Score * 0.65)).toFixed(1)),
      weather.horizonSummary.consensusSignal,
      `Аномалия 15 дн.: ${(adjTdd1to5 + adjTdd6to15).toFixed(1)} TDD по 5 регионам США`,
    ),
    makeFactor(
      'eos_storage',
      'Траектория запасов к концу зимы (31 марта)',
      'Фундаментал',
      25,
      storageSurplusScore,
      `Прогноз EOS: ${fundamentals.storage.projectedEosMarchBcf} Bcf`,
      `vs 5Y норма EOS ${fundamentals.storage.fiveYearEosMarchBcf} Bcf · Текущее откл. ${adjStorageSurplus > 0 ? '+' : ''}${adjStorageSurplus} Bcf`,
    ),
    makeFactor(
      'cot_cycle',
      'Экстремумы спекулятивного позиционирования CFTC COT',
      'Позиционирование',
      20,
      cotScore,
      fundamentals.cot.squeezeRisk,
      `MM Net ${cotPctOi}% от OI · Изменение OI ${fundamentals.cot.changeInOpenInterest.toLocaleString()}`,
    ),
    makeFactor(
      'curve_cycle',
      'Зимне-весенний наклон форвардной кривой',
      'Кривая фьючерсов',
      15,
      curveScore,
      termStructure.regime,
      `${termStructure.widowMakerLabel}: ${termStructure.widowMakerSpread != null ? `$${termStructure.widowMakerSpread.toFixed(3)}` : 'н/д'}`,
    ),
  ];

  const scalp = buildHorizonForecast(
    'scalp',
    'Скальп (1 час)',
    'Таймфрейм M15 · Быстрая отработка',
    scalpFactors,
    market,
    backtest,
    0.85,
    1.35,
    0.75,
  );

  const intraday = buildHorizonForecast(
    'intraday',
    'Интрадей (1–6 часов)',
    'Исполнение M15 / H1',
    intradayFactors,
    market,
    backtest,
    1.35,
    2.15,
    1.4,
  );

  const swing = buildHorizonForecast(
    'swing',
    'Свинг (24–48 часов)',
    'Позиционный H4 / D1',
    swingFactors,
    market,
    backtest,
    2.0,
    3.4,
    3.2,
  );

  const weather_cycle = buildHorizonForecast(
    'weather_cycle',
    'Цикл (5–15 дней)',
    'Погодный ансамбль и ПХГ',
    weatherCycleFactors,
    market,
    backtest,
    2.8,
    5.0,
    6.5,
  );

  const forecasts = {
    scalp,
    intraday,
    swing,
    weather_cycle,
  };

  const tinvest = extrapolateForecastsToTInvest(tinvestRaw, forecasts, market, termStructure);

  return {
    market,
    termStructure,
    weather,
    fundamentals,
    regime: {
      seasonalPhase,
      storageCushion: fundamentals.storage.cushionRegime,
      weatherElasticityMultiplier: elasticity,
      summary: `${seasonalPhase} при режиме «${fundamentals.storage.cushionRegime}» (${fundamentals.storage.surplusVs5YrBcf >= 0 ? '+' : ''}${fundamentals.storage.surplusVs5YrBcf} Bcf к 5Y норме) применяет коэффициент погодной чувствительности ${elasticity}×.`,
    },
    forecasts,
    tinvest,
    backtest,
    scenario,
    generatedAt: new Date().toISOString(),
  };
}
