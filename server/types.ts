export interface CandleBar {
  time: number; // Unix timestamp in seconds
  iso: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  vwap: number;
  ema9: number;
  ema21: number;
}

export interface ForwardContract {
  symbol: string;
  label: string;
  monthCode: string;
  deliveryLabel: string;
  price: number;
  prevClose: number;
  change: number;
  changePercent: number;
  volume: number;
  isFront: boolean;
}

export interface TermStructureMetrics {
  contracts: ForwardContract[];
  frontMonth: ForwardContract;
  promptSpread: number; // M1 - M2 ($/MMBtu)
  promptSpreadLabel: string;
  widowMakerSpread: number | null; // March - April ($/MMBtu)
  widowMakerLabel: string;
  curveSlope1to6: number; // M6 - M1 ($/MMBtu)
  regime: 'Бэквордация (дефицит)' | 'Плоская кривая' | 'Контанго (избыток)';
  ttfUsdMmbtu: number | null;
  wtiCrudeUsdBbl: number | null;
  gasToOilRatio: number | null; // WTI / NG
}

export interface MarketTechnicals {
  symbol: string;
  lastPrice: number;
  prevClose: number;
  change: number;
  changePercent: number;
  atr14: number;
  atrPercent: number;
  rsi14: number;
  vwap: number;
  ema9: number;
  ema21: number;
  candleFlowDeltaPercent: number; // 16-bar High-low close-location volume imbalance
  scalpFlow4BarPercent: number; // Last 1h (4 x 15m bars) CLV flow imbalance
  ema9SlopePercent: number; // 1h slope of EMA9
  scalpReturn1hPercent: number; // 1h price return
  volatilityRegime: 'Сжатая' | 'Нормальная' | 'Повышенная';
  trendRegime: 'Бычий тренд' | 'Консолидация' | 'Медвежий тренд';
  candles15m: CandleBar[];
  candles1h: CandleBar[];
  candles1d: CandleBar[];
  updatedAt: string;
  usMarketOpen: boolean;
  lastBarAgeMinutes: number;
  sourceStatus: 'live' | 'cached' | 'fallback';
}

export interface RegionWeatherDay {
  date: string;
  dayOffset: number;
  normalMeanF: number;
  gfsMeanF: number;
  gfsMinF: number;
  gfsMaxF: number;
  ecmwfMeanF: number;
  ecmwfMinF: number;
  ecmwfMaxF: number;
  gfsHdd: number;
  gfsCdd: number;
  ecmwfHdd: number;
  ecmwfCdd: number;
  ensembleMeanF: number;
  ensembleP10F: number;
  ensembleP90F: number;
  ensembleSpreadF: number;
  windMaxMph: number;
  anomalyF: number; // Consensus mean vs 10Y daily normal
  tddAnomaly: number; // Consensus TDD vs normal TDD
}

export interface RegionWeatherSummary {
  regionId: string;
  regionName: string;
  hubName: string;
  lat: number;
  lon: number;
  demandWeight: number;
  normalSource: 'Архив ERA5 (5 лет)' | 'Климатическая норма';
  days: RegionWeatherDay[];
  days1to5GwddAnomaly: number;
  days6to10GwddAnomaly: number;
  days11to15GwddAnomaly: number;
  ecmwfVsGfsTempSpreadF: number;
}

export interface WeatherCompositePayload {
  regions: RegionWeatherSummary[];
  nationalDays: RegionWeatherDay[]; // Demand-weighted 15-day composite
  horizonSummary: {
    days1to5Tdd: number;
    days1to5NormalTdd: number;
    days1to5AnomalyTdd: number;
    days6to10Tdd: number;
    days6to10NormalTdd: number;
    days6to10AnomalyTdd: number;
    days11to15Tdd: number;
    days11to15NormalTdd: number;
    days11to15AnomalyTdd: number;
    total15DayTddAnomaly: number;
    ecmwfVsGfs15DaySpreadF: number;
    avgEnsembleSpreadF: number;
    avgWindMph: number;
    consensusSignal: 'Бычий (холоднее / высокий спрос)' | 'Нейтральный (около нормы)' | 'Медвежий (теплее / низкий спрос)';
  };
  historicalDailyWeather: Array<{ date: string; weightedTempF: number; normalTempF: number; tddAnomaly: number }>;
  updatedAt: string;
  sourceStatus: 'live' | 'cached' | 'fallback';
}

export interface StorageWeekRecord {
  period: string;
  workingGasBcf: number;
  netChangeBcf: number;
  fiveYearAvgBcf: number;
  fiveYearMinBcf: number;
  fiveYearMaxBcf: number;
  surplusVs5YrBcf: number;
}

export interface PowerBurnHourRecord {
  period: string;
  ngMwh: number;
  windMwh: number;
  solarMwh: number;
  impliedBcfd: number;
}

export interface CotWeekRecord {
  reportDate: string;
  openInterest: number;
  changeInOpenInterest: number;
  managedMoneyLong: number;
  managedMoneyShort: number;
  managedMoneyNet: number;
  managedMoneyNetPctOi: number;
  producerNet: number;
}

export interface FundamentalsPayload {
  storage: {
    latestPeriod: string;
    workingGasBcf: number;
    netChangeBcf: number;
    fiveYearAvgBcf: number;
    surplusVs5YrBcf: number;
    surplusPercent: number;
    cushionRegime: 'Острый дефицит' | 'Сбалансированный запас' | 'Устойчивый профицит';
    weatherImpliedNextChangeBcf: number;
    fiveYearAvgNextChangeBcf: number;
    impliedSurpriseBcf: number;
    projectedEosMarchBcf: number;
    fiveYearEosMarchBcf: number;
    history: StorageWeekRecord[];
    sourceStatus: 'live' | 'cached' | 'fallback';
  };
  powerBurn: {
    latestPeriod: string;
    currentBcfd: number;
    avg48hBcfd: number;
    windSharePercent: number;
    solarSharePercent: number;
    hourlySeries: PowerBurnHourRecord[];
    sourceStatus: 'live' | 'cached' | 'fallback';
  };
  cot: {
    latestDate: string;
    openInterest: number;
    changeInOpenInterest: number;
    managedMoneyNet: number;
    managedMoneyNetPctOi: number;
    net52WeekPercentile: number;
    squeezeRisk: 'Высокий риск шорт-сквиза' | 'Перегруженность лонгами' | 'Сбалансированное позиционирование';
    history: CotWeekRecord[];
    sourceStatus: 'live' | 'cached' | 'fallback';
  };
  updatedAt: string;
}

export interface ForecastFactor {
  id: string;
  name: string;
  category: 'Погода' | 'Кривая фьючерсов' | 'Фундаментал' | 'Позиционирование' | 'Микроструктура';
  weightPercent: number;
  rawScore: number; // -100 to +100
  weightedContribution: number;
  status: string;
  detail: string;
}

export interface HorizonForecast {
  horizonId: 'scalp' | 'intraday' | 'swing' | 'weather_cycle';
  label: string;
  timeframe: string;
  signal: 'BULLISH' | 'NEUTRAL' | 'BEARISH';
  signalLabel: string;
  compositeScore: number; // -100 to +100
  calibratedBullishProb: number; // 0 to 100 empirically calibrated
  expectedReturnPercent: number;
  targetPrice: number;
  bandLow: number;
  bandHigh: number;
  tradePlan: {
    action: 'BUY' | 'WAIT' | 'SELL';
    actionLabel: string;
    isTradeable: boolean;
    noTradeReason: string | null;
    entryPrice: number;
    entryLow: number;
    entryHigh: number;
    stopLoss: number;
    takeProfit1: number;
    takeProfit2: number;
    riskReward: number;
    atrMultiplierSl: number;
    atrMultiplierTp: number;
    rationale: string;
  };
  factors: ForecastFactor[];
}

export interface BacktestPoint {
  date: string;
  actualPrice: number;
  predictedDir: 1 | 0 | -1;
  actualReturn2dPct: number;
  strategyEquity: number;
  benchmarkEquity: number;
  compositeScore: number;
}

export interface BacktestSummary {
  sampleDays: number;
  startDate: string;
  endDate: string;
  hitRate2dPercent: number;
  hitRate5dPercent: number;
  maeUsdMmbtu: number;
  rmseUsdMmbtu: number;
  strategySharpe: number;
  strategyTotalReturnPct: number;
  benchmarkTotalReturnPct: number;
  maxDrawdownPct: number;
  calibrationBuckets: Array<{
    bucketLabel: string;
    sampleCount: number;
    empiricalBullishRatePct: number;
    avg2dReturnPct: number;
  }>;
  learnedWeights: Array<{
    feature: string;
    standardizedBeta: number;
    tStat: number;
  }>;
  series: BacktestPoint[];
}

export interface ScenarioOverrides {
  tempShiftF: number; // -12 to +12 °F
  powerAndLngShiftBcfd: number; // -4 to +4 Bcf/d
  storageSurpriseBcf: number; // -40 to +40 Bcf
  curveSpreadShiftUsd: number; // -0.30 to +0.30 $/MMBtu
}

export interface TInvestContractQuote {
  figi: string;
  uid: string;
  ticker: string;
  name: string;
  expirationDate: string;
  daysToExpiration: number;
  price: number | null;
  quoteTime: string | null;
  minPriceIncrement: number;
  currency: string;
  isRolledOut: boolean;
  isActiveTarget: boolean;
}

export interface TInvestExtrapolatedHorizon {
  horizonId: 'scalp' | 'intraday' | 'swing' | 'weather_cycle';
  label: string;
  signal: 'BULLISH' | 'NEUTRAL' | 'BEARISH';
  signalLabel: string;
  compositeScore: number;
  calibratedBullishProb: number;
  expectedReturnPercent: number;
  targetPrice: number;
  bandLow: number;
  bandHigh: number;
  action: 'BUY' | 'WAIT' | 'SELL';
  actionLabel: string;
  isTradeable: boolean;
  noTradeReason: string | null;
  entryPrice: number;
  stopLoss: number;
  takeProfit1: number;
  takeProfit2: number;
  riskReward: number;
}

export interface TInvestForecastPayload {
  status: 'live' | 'cached' | 'unconfigured' | 'error';
  statusMessage: string;
  rolloverThresholdDays: number;
  activeContract: TInvestContractQuote | null;
  rolledFromContract: TInvestContractQuote | null;
  nextContract: TInvestContractQuote | null;
  contracts: TInvestContractQuote[];
  basis: {
    matchedCmeSymbol: string;
    matchedCmePrice: number | null;
    basisUsdMmbtu: number | null;
    basisPercent: number | null;
  };
  extrapolatedHorizons: TInvestExtrapolatedHorizon[];
  updatedAt: string;
}

export interface FullQuantTerminalPayload {
  market: MarketTechnicals;
  termStructure: TermStructureMetrics;
  weather: WeatherCompositePayload;
  fundamentals: FundamentalsPayload;
  regime: {
    seasonalPhase: 'Зимний отбор' | 'Весеннее межсезонье' | 'Летняя закачка' | 'Осеннее межсезонье';
    storageCushion: 'Острый дефицит' | 'Сбалансированный запас' | 'Устойчивый профицит';
    weatherElasticityMultiplier: number;
    summary: string;
  };
  forecasts: {
    scalp: HorizonForecast;
    intraday: HorizonForecast;
    swing: HorizonForecast;
    weather_cycle: HorizonForecast;
  };
  tinvest: TInvestForecastPayload;
  backtest: BacktestSummary;
  scenario: ScenarioOverrides;
  generatedAt: string;
}
