import { useCallback, useEffect, useRef, useState } from 'react';
import { Pause, Play, RefreshCw, RotateCcw } from 'lucide-react';
import type { FullQuantTerminalPayload, HorizonForecast, ScenarioOverrides } from '../server/types.ts';
import { PriceAndCurveCharts } from './components/PriceAndCurveCharts.tsx';
import { WeatherEnsemblePanel } from './components/WeatherEnsemblePanel.tsx';
import { FundamentalsAndCotPanel } from './components/FundamentalsAndCotPanel.tsx';
import { BacktestAndCalibrationPanel } from './components/BacktestAndCalibrationPanel.tsx';
import { TInvestForecastSection } from './components/TInvestForecastSection.tsx';

type NavTab = 'overview' | 'weather' | 'fundamentals' | 'backtest';
type HorizonKey = 'scalp' | 'intraday' | 'swing' | 'weather_cycle';

const AUTO_REFRESH_SECONDS = 60;

const DEFAULT_SCENARIO: ScenarioOverrides = {
  tempShiftF: 0,
  powerAndLngShiftBcfd: 0,
  storageSurpriseBcf: 0,
  curveSpreadShiftUsd: 0,
};

const SOURCE_STATUS_LABELS: Record<'live' | 'cached' | 'fallback', string> = {
  live: 'онлайн',
  cached: 'кэш',
  fallback: 'резерв',
};

export default function App() {
  const [data, setData] = useState<FullQuantTerminalPayload | null>(null);
  const [activeTab, setActiveTab] = useState<NavTab>('overview');
  const [horizon, setHorizon] = useState<HorizonKey>('swing');
  const [scenario, setScenario] = useState<ScenarioOverrides>(DEFAULT_SCENARIO);
  const [loading, setLoading] = useState<boolean>(true);
  const [refreshing, setRefreshing] = useState<boolean>(false);
  const [autoRefreshing, setAutoRefreshing] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [autoRefreshEnabled, setAutoRefreshEnabled] = useState<boolean>(true);
  const [secondsUntilRefresh, setSecondsUntilRefresh] = useState<number>(AUTO_REFRESH_SECONDS);

  const reqIdRef = useRef(0);
  const scenarioRef = useRef<ScenarioOverrides>(DEFAULT_SCENARIO);
  const hasDataRef = useRef(false);
  const nextRefreshAtRef = useRef<number>(Date.now() + AUTO_REFRESH_SECONDS * 1000);
  const inFlightQuoteRef = useRef<boolean>(false);

  const loadTerminal = useCallback(
    async (refreshMode: false | 'quotes' | 'all' = false, nextScenario = scenarioRef.current) => {
      if (refreshMode === 'quotes' && inFlightQuoteRef.current) return;
      if (refreshMode === 'quotes') {
        inFlightQuoteRef.current = true;
        setAutoRefreshing(true);
      }

      const id = ++reqIdRef.current;
      if (refreshMode === 'all') setRefreshing(true);
      else if (refreshMode === false && !hasDataRef.current) setLoading(true);
      setError(null);

      const controller = new AbortController();
      const abortTimer = window.setTimeout(() => controller.abort(), 25000);

      try {
        const qs = new URLSearchParams({
          tempShiftF: String(nextScenario.tempShiftF),
          powerAndLngShiftBcfd: String(nextScenario.powerAndLngShiftBcfd),
          storageSurpriseBcf: String(nextScenario.storageSurpriseBcf),
          curveSpreadShiftUsd: String(nextScenario.curveSpreadShiftUsd),
        });
        if (refreshMode === 'all') qs.set('refresh', '1');
        else if (refreshMode === 'quotes') qs.set('refresh', 'quotes');

        const res = await fetch(`/api/terminal?${qs.toString()}`, {
          cache: 'no-store',
          signal: controller.signal,
        });
        if (!res.ok) throw new Error(`Сервер вернул код HTTP ${res.status}`);
        const json = (await res.json()) as FullQuantTerminalPayload;
        if (id === reqIdRef.current) {
          hasDataRef.current = true;
          setData(json);
        }
        nextRefreshAtRef.current = Date.now() + AUTO_REFRESH_SECONDS * 1000;
        setSecondsUntilRefresh(AUTO_REFRESH_SECONDS);
      } catch (err) {
        if (id === reqIdRef.current) {
          const msg =
            err instanceof DOMException && err.name === 'AbortError'
              ? 'Тайм-аут запроса к серверу (25с) — повтор через минуту.'
              : err instanceof Error
                ? err.message
                : 'Не удалось загрузить потоки данных терминала.';
          setError(msg);
        }
      } finally {
        window.clearTimeout(abortTimer);
        if (refreshMode === 'quotes') {
          inFlightQuoteRef.current = false;
          setAutoRefreshing(false);
        }
        if (id === reqIdRef.current) {
          setLoading(false);
          setRefreshing(false);
        }
      }
    },
    []
  );

  const applyScenario = useCallback(async (next: ScenarioOverrides) => {
    scenarioRef.current = next;
    setScenario(next);
    const id = ++reqIdRef.current;
    try {
      const res = await fetch('/api/scenario', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        cache: 'no-store',
        body: JSON.stringify(next),
      });
      if (!res.ok) return;
      const json = (await res.json()) as FullQuantTerminalPayload;
      if (id === reqIdRef.current) {
        hasDataRef.current = true;
        setData(json);
      }
    } catch {
      // Сохраняем текущее состояние при кратковременном сетевом сбое во время перетаскивания слайдера
    }
  }, []);

  useEffect(() => {
    loadTerminal(false, DEFAULT_SCENARIO);
  }, [loadTerminal]);

  // Автоматическое обновление котировок и расчётов каждые 60 секунд по реальному времени
  useEffect(() => {
    if (!autoRefreshEnabled) return;

    nextRefreshAtRef.current = Date.now() + AUTO_REFRESH_SECONDS * 1000;
    setSecondsUntilRefresh(AUTO_REFRESH_SECONDS);

    const checkSchedule = () => {
      const remainingMs = nextRefreshAtRef.current - Date.now();
      if (remainingMs <= 0) {
        nextRefreshAtRef.current = Date.now() + AUTO_REFRESH_SECONDS * 1000;
        setSecondsUntilRefresh(AUTO_REFRESH_SECONDS);
        void loadTerminal('quotes', scenarioRef.current);
      } else {
        setSecondsUntilRefresh(Math.max(1, Math.ceil(remainingMs / 1000)));
      }
    };

    const intervalId = window.setInterval(checkSchedule, 1000);
    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        checkSchedule();
      }
    };
    document.addEventListener('visibilitychange', onVisibilityChange);

    return () => {
      window.clearInterval(intervalId);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, [autoRefreshEnabled, loadTerminal]);

  const activeForecast: HorizonForecast | null = data ? data.forecasts[horizon] : null;
  const isScenarioModified =
    scenario.tempShiftF !== 0 ||
    scenario.powerAndLngShiftBcfd !== 0 ||
    scenario.storageSurpriseBcf !== 0 ||
    scenario.curveSpreadShiftUsd !== 0;

  return (
    <div className="min-h-screen bg-[#0B0F17] text-slate-100 flex flex-col">
      {/* Строгая 3-зонная верхняя панель навигации */}
      <header className="border-b border-slate-800 bg-[#0D121C]">
        <div className="max-w-[1400px] mx-auto px-4 sm:px-6 lg:px-8 h-14 flex items-center justify-between gap-8">
          <a
            href="#overview"
            onClick={(e) => {
              e.preventDefault();
              setActiveTab('overview');
            }}
            className="text-base font-semibold tracking-tight text-slate-100 whitespace-nowrap shrink-0"
          >
            Henry Hub Quant
          </a>

          <nav className="hidden md:flex items-center gap-6 text-sm font-medium">
            {(
              [
                ['overview', 'Обзор'],
                ['weather', 'Погодные ансамбли'],
                ['fundamentals', 'Фундаментал и COT'],
                ['backtest', 'Бэктест и модель'],
              ] as Array<[NavTab, string]>
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setActiveTab(key)}
                className={`py-1 transition-colors whitespace-nowrap shrink-0 cursor-pointer border-b-2 ${
                  activeTab === key
                    ? 'border-sky-400 text-slate-100'
                    : 'border-transparent text-slate-400 hover:text-slate-200'
                }`}
              >
                {label}
              </button>
            ))}
          </nav>

          <div className="flex items-center shrink-0">
            <button
              type="button"
              onClick={() => loadTerminal('all', scenarioRef.current)}
              disabled={refreshing}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium bg-sky-500 hover:bg-sky-400 disabled:opacity-60 text-slate-950 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
              <span>{refreshing ? 'Обновление...' : 'Обновить данные'}</span>
            </button>
          </div>
        </div>

        {/* Мобильная навигация */}
        <div className="md:hidden border-t border-slate-800/80 px-4 py-2 flex items-center gap-4 overflow-x-auto text-xs font-medium">
          {(
            [
              ['overview', 'Обзор'],
              ['weather', 'Погодные ансамбли'],
              ['fundamentals', 'Фундаментал и COT'],
              ['backtest', 'Бэктест и модель'],
            ] as Array<[NavTab, string]>
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setActiveTab(key)}
              className={`py-1 whitespace-nowrap shrink-0 cursor-pointer ${
                activeTab === key ? 'text-sky-300 font-semibold' : 'text-slate-400'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </header>

      <main className="flex-1 max-w-[1400px] w-full mx-auto px-4 sm:px-6 lg:px-8 py-6 space-y-6">
        {/* Чистая строка источников данных и автообновления (Zero-Pill) */}
        {data && (
          <div className="flex flex-wrap items-center justify-between gap-3 text-xs text-slate-400 pb-3 border-b border-slate-800/80">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 font-mono tabular-nums">
              <span className="text-slate-200 font-medium">
                {data.termStructure.frontMonth.label} ${data.market.lastPrice.toFixed(3)}/MMBtu ({data.market.change >= 0 ? '+' : ''}{data.market.changePercent}%)
              </span>
              <span aria-hidden="true">·</span>
              <span>CME {SOURCE_STATUS_LABELS[data.market.sourceStatus]}</span>
              <span aria-hidden="true">·</span>
              <span>Погода 5 рег. {SOURCE_STATUS_LABELS[data.weather.sourceStatus]}</span>
              <span aria-hidden="true">·</span>
              <span>Запасы EIA {SOURCE_STATUS_LABELS[data.fundamentals.storage.sourceStatus]}</span>
              <span aria-hidden="true">·</span>
              <span>EIA-930 {SOURCE_STATUS_LABELS[data.fundamentals.powerBurn.sourceStatus]}</span>
              <span aria-hidden="true">·</span>
              <span>CFTC COT {SOURCE_STATUS_LABELS[data.fundamentals.cot.sourceStatus]}</span>
            </div>
            <div className="flex items-center gap-3 font-mono tabular-nums text-slate-500">
              <span>
                Обновлено {new Date(data.generatedAt).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit', second: '2-digit' })}
              </span>
              <span aria-hidden="true">·</span>
              <button
                type="button"
                onClick={() => {
                  setAutoRefreshEnabled((prev) => !prev);
                  setSecondsUntilRefresh(AUTO_REFRESH_SECONDS);
                }}
                className="inline-flex items-center gap-1.5 text-slate-400 hover:text-sky-300 transition-colors cursor-pointer"
                title="Включить или приостановить автообновление раз в минуту"
              >
                {autoRefreshEnabled ? (
                  <>
                    {autoRefreshing ? (
                      <RefreshCw className="w-3 h-3 text-sky-400 animate-spin" />
                    ) : (
                      <Pause className="w-3 h-3 text-sky-400" />
                    )}
                    <span>{autoRefreshing ? 'Авто: обновление...' : `Авто (1 мин): ${secondsUntilRefresh}с`}</span>
                  </>
                ) : (
                  <>
                    <Play className="w-3 h-3 text-slate-400" />
                    <span>Авто: пауза</span>
                  </>
                )}
              </button>
            </div>
          </div>
        )}

        {/* Баннер ошибки */}
        {error && (
          <div className="bg-rose-950/60 border border-rose-800/80 rounded-lg px-4 py-3 flex items-center justify-between gap-4 text-xs text-rose-200">
            <span>{error}</span>
            <button
              type="button"
              onClick={() => loadTerminal('all', scenarioRef.current)}
              className="px-3 py-1.5 bg-rose-900/70 hover:bg-rose-800 rounded text-rose-100 font-medium whitespace-nowrap shrink-0 cursor-pointer"
            >
              Повторить
            </button>
          </div>
        )}

        {/* Скелетон первичной загрузки */}
        {loading && !data && (
          <div className="space-y-6 animate-pulse">
            <div className="h-64 bg-[#111722] border border-slate-800 rounded-lg" />
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              <div className="h-72 bg-[#111722] border border-slate-800 rounded-lg" />
              <div className="h-72 bg-[#111722] border border-slate-800 rounded-lg" />
            </div>
          </div>
        )}

        {/* Основной контент */}
        {data && activeForecast && (
          <>
            {activeTab === 'overview' && (
              <div className="space-y-6">
                {/* Главный блок прогноза и рыночного режима */}
                <section className="bg-[#111722] border border-slate-800 rounded-lg p-5 sm:p-6">
                  <div className="flex flex-wrap items-start justify-between gap-4 pb-5 border-b border-slate-800/80">
                    <div>
                      <p className="text-xs text-slate-400 font-mono tabular-nums">
                        {data.regime.seasonalPhase} · {data.regime.storageCushion} · Эластичность к погоде {data.regime.weatherElasticityMultiplier}×
                      </p>
                      <h1 className="text-2xl sm:text-3xl font-bold text-slate-50 tracking-tight mt-1 text-balance">
                        Прогноз цены Henry Hub и торговый план
                      </h1>
                      <p className="text-sm text-slate-400 mt-1 max-w-3xl">
                        {data.regime.summary}
                      </p>
                    </div>

                    {/* Переключатель горизонтов (включая скальп на 1 час) */}
                    <div className="flex flex-wrap items-center gap-1 p-1 bg-[#0B0F17] border border-slate-800 rounded-md">
                      {(
                        [
                          ['scalp', 'Скальп 1 ч'],
                          ['intraday', 'Интрадей 1–6 ч'],
                          ['swing', 'Свинг 24–48 ч'],
                          ['weather_cycle', 'Цикл 5–15 д'],
                        ] as Array<[HorizonKey, string]>
                      ).map(([k, label]) => (
                        <button
                          key={k}
                          type="button"
                          onClick={() => setHorizon(k)}
                          className={`px-3 py-1.5 text-xs rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                            horizon === k
                              ? 'bg-sky-500/20 text-sky-300 font-medium'
                              : 'text-slate-400 hover:text-slate-200'
                          }`}
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Полоса ключевых KPI */}
                  <div className="grid grid-cols-2 lg:grid-cols-5 gap-6 py-5 border-b border-slate-800/80">
                    <div>
                      <div className="text-xs text-slate-400">Сигнал модели ({activeForecast.label})</div>
                      <div
                        className={`text-xl font-bold mt-1 ${
                          activeForecast.signal === 'BULLISH'
                            ? 'text-emerald-400'
                            : activeForecast.signal === 'BEARISH'
                              ? 'text-rose-400'
                              : 'text-amber-300'
                        }`}
                      >
                        {activeForecast.signalLabel}
                      </div>
                      <div className="text-xs font-mono tabular-nums text-slate-400 mt-0.5">
                        Индекс {activeForecast.compositeScore > 0 ? '+' : ''}{activeForecast.compositeScore} / 100
                      </div>
                    </div>

                    <div>
                      <div className="text-xs text-slate-400">Калиброванная вер. роста</div>
                      <div className="font-mono tabular-nums text-xl font-semibold text-sky-300 mt-1">
                        {activeForecast.calibratedBullishProb}%
                      </div>
                      <div className="text-xs text-slate-500 font-mono tabular-nums mt-0.5">
                        Walk-forward 2д точность: {data.backtest.hitRate2dPercent}%
                      </div>
                    </div>

                    <div>
                      <div className="text-xs text-slate-400">Целевой ориентир</div>
                      <div className="font-mono tabular-nums text-xl font-semibold text-slate-100 mt-1">
                        ${activeForecast.targetPrice.toFixed(3)}
                      </div>
                      <div className="text-xs text-slate-400 font-mono tabular-nums mt-0.5">
                        Коридор ${activeForecast.bandLow.toFixed(3)} – ${activeForecast.bandHigh.toFixed(3)} ({activeForecast.expectedReturnPercent > 0 ? '+' : ''}{activeForecast.expectedReturnPercent}%)
                      </div>
                    </div>

                    <div>
                      <div className="text-xs text-slate-400">Сетап по ATR(14)</div>
                      <div
                        className={`text-base font-semibold mt-1 ${
                          activeForecast.tradePlan.isTradeable ? 'text-slate-100' : 'text-amber-300'
                        }`}
                      >
                        {activeForecast.tradePlan.actionLabel}
                      </div>
                      <div className="text-xs text-slate-400 font-mono tabular-nums mt-0.5">
                        {activeForecast.tradePlan.isTradeable
                          ? `Вход $${activeForecast.tradePlan.entryLow.toFixed(3)}–$${activeForecast.tradePlan.entryHigh.toFixed(3)}`
                          : activeForecast.tradePlan.noTradeReason ?? 'Вне рынка'}
                      </div>
                    </div>

                    <div>
                      <div className="text-xs text-slate-400">Уровни риска и прибыли</div>
                      <div className="font-mono tabular-nums text-sm font-semibold text-slate-100 mt-1">
                        TP1 ${activeForecast.tradePlan.takeProfit1.toFixed(3)} · SL ${activeForecast.tradePlan.stopLoss.toFixed(3)}
                      </div>
                      <div className="text-xs text-slate-400 font-mono tabular-nums mt-0.5">
                        TP2 ${activeForecast.tradePlan.takeProfit2.toFixed(3)} · R:R {activeForecast.tradePlan.riskReward}:1
                      </div>
                    </div>
                  </div>

                  {!data.market.usMarketOpen && (
                    <div className="mt-4 rounded-md border border-amber-500/30 bg-amber-500/10 px-3.5 py-2 text-xs text-amber-200">
                      Внимание: свечи CME (NG=F) не обновлялись {data.market.lastBarAgeMinutes} мин. (выходной или праздник в США). Торговые сигналы переведены в режим ожидания («Вне рынка»).
                    </div>
                  )}

                  {/* Декомпозиция факторов и Сценарный стресс-тест */}
                  <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 pt-5">
                    {/* Таблица декомпозиции факторов */}
                    <div className="lg:col-span-7">
                      <div className="flex items-center justify-between mb-3">
                        <h2 className="text-sm font-semibold text-slate-100">
                          Декомпозиция факторов ({activeForecast.timeframe})
                        </h2>
                        <span className="text-xs text-slate-400 font-mono">
                          Вес × нормированный балл
                        </span>
                      </div>
                      <div className="divide-y divide-slate-800/70">
                        {activeForecast.factors.map((f) => (
                          <div key={f.id} className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                            <div className="min-w-0">
                              <div className="flex items-center gap-2 text-xs font-medium text-slate-200">
                                <span>{f.name}</span>
                                <span className="text-slate-500 font-mono">({f.weightPercent}%)</span>
                              </div>
                              <div className="text-xs text-slate-400 mt-0.5 font-mono tabular-nums">
                                {f.status} · {f.detail}
                              </div>
                            </div>
                            <div className="text-right font-mono tabular-nums shrink-0">
                              <div
                                className={`text-sm font-semibold ${
                                  f.rawScore >= 10
                                    ? 'text-emerald-400'
                                    : f.rawScore <= -10
                                      ? 'text-rose-400'
                                      : 'text-slate-300'
                                }`}
                              >
                                {f.rawScore > 0 ? '+' : ''}{f.rawScore}
                              </div>
                              <div className="text-[11px] text-slate-500">
                                {f.weightedContribution > 0 ? '+' : ''}{f.weightedContribution} пт.
                              </div>
                            </div>
                          </div>
                        ))}
                      </div>
                      <p className="mt-3 pt-3 border-t border-slate-800/70 text-xs text-slate-400 leading-relaxed">
                        {activeForecast.tradePlan.rationale}
                      </p>
                    </div>

                    {/* Интерактивный симулятор сценариев */}
                    <div className="lg:col-span-5 lg:border-l lg:border-slate-800/80 lg:pl-8">
                      <div className="flex items-center justify-between mb-4">
                        <div>
                          <h2 className="text-sm font-semibold text-slate-100">
                            Сценарный стресс-тест
                          </h2>
                          <p className="text-xs text-slate-400 mt-0.5">
                            Проверьте чувствительность прогноза к сдвигам драйверов
                          </p>
                        </div>
                        {isScenarioModified && (
                          <button
                            type="button"
                            onClick={() => applyScenario(DEFAULT_SCENARIO)}
                            className="inline-flex items-center gap-1.5 text-xs text-sky-300 hover:text-sky-200 cursor-pointer"
                          >
                            <RotateCcw className="w-3.5 h-3.5" />
                            Сбросить
                          </button>
                        )}
                      </div>

                      <div className="space-y-4">
                        <div>
                          <div className="flex justify-between text-xs mb-1">
                            <span className="text-slate-300">Сдвиг температуры по США (взвеш.)</span>
                            <span className="font-mono tabular-nums text-sky-300">
                              {scenario.tempShiftF > 0 ? '+' : ''}{scenario.tempShiftF}°F
                            </span>
                          </div>
                          <input
                            type="range"
                            min={-10}
                            max={10}
                            step={0.5}
                            value={scenario.tempShiftF}
                            onChange={(e) =>
                              applyScenario({ ...scenario, tempShiftF: Number(e.target.value) })
                            }
                            className="w-full accent-sky-400 cursor-pointer"
                          />
                          <div className="flex justify-between text-[11px] text-slate-500 font-mono">
                            <span>-10°F (Холод)</span>
                            <span>0°F</span>
                            <span>+10°F (Тепло)</span>
                          </div>
                        </div>

                        <div>
                          <div className="flex justify-between text-xs mb-1">
                            <span className="text-slate-300">Сдвиг электрогенерации / СПГ-спроса</span>
                            <span className="font-mono tabular-nums text-sky-300">
                              {scenario.powerAndLngShiftBcfd > 0 ? '+' : ''}{scenario.powerAndLngShiftBcfd} Bcf/д
                            </span>
                          </div>
                          <input
                            type="range"
                            min={-4}
                            max={4}
                            step={0.5}
                            value={scenario.powerAndLngShiftBcfd}
                            onChange={(e) =>
                              applyScenario({ ...scenario, powerAndLngShiftBcfd: Number(e.target.value) })
                            }
                            className="w-full accent-sky-400 cursor-pointer"
                          />
                          <div className="flex justify-between text-[11px] text-slate-500 font-mono">
                            <span>-4.0 Bcf/д</span>
                            <span>0</span>
                            <span>+4.0 Bcf/д</span>
                          </div>
                        </div>

                        <div>
                          <div className="flex justify-between text-xs mb-1">
                            <span className="text-slate-300">Сюрприз отчёта запасов EIA</span>
                            <span className="font-mono tabular-nums text-sky-300">
                              {scenario.storageSurpriseBcf > 0 ? '+' : ''}{scenario.storageSurpriseBcf} Bcf
                            </span>
                          </div>
                          <input
                            type="range"
                            min={-40}
                            max={40}
                            step={5}
                            value={scenario.storageSurpriseBcf}
                            onChange={(e) =>
                              applyScenario({ ...scenario, storageSurpriseBcf: Number(e.target.value) })
                            }
                            className="w-full accent-sky-400 cursor-pointer"
                          />
                          <div className="flex justify-between text-[11px] text-slate-500 font-mono">
                            <span>-40 Bcf (Бычий отбор)</span>
                            <span>0</span>
                            <span>+40 Bcf (Медвежий)</span>
                          </div>
                        </div>

                        <div>
                          <div className="flex justify-between text-xs mb-1">
                            <span className="text-slate-300">Сдвиг ближнего спреда кривой</span>
                            <span className="font-mono tabular-nums text-sky-300">
                              {scenario.curveSpreadShiftUsd >= 0 ? '+' : ''}${scenario.curveSpreadShiftUsd.toFixed(2)}
                            </span>
                          </div>
                          <input
                            type="range"
                            min={-0.25}
                            max={0.25}
                            step={0.05}
                            value={scenario.curveSpreadShiftUsd}
                            onChange={(e) =>
                              applyScenario({ ...scenario, curveSpreadShiftUsd: Number(e.target.value) })
                            }
                            className="w-full accent-sky-400 cursor-pointer"
                          />
                          <div className="flex justify-between text-[11px] text-slate-500 font-mono">
                            <span>-$0.25 (Контанго)</span>
                            <span>$0.00</span>
                            <span>+$0.25 (Дефицит)</span>
                          </div>
                        </div>
                      </div>
                    </div>
                  </div>
                </section>

                {/* Свечной график и форвардная кривая */}
                <PriceAndCurveCharts
                  market={data.market}
                  termStructure={data.termStructure}
                  activeForecast={activeForecast}
                />

                {/* Карточки перехода к углублённым разделам */}
                <section className="grid grid-cols-1 md:grid-cols-3 gap-6">
                  <button
                    type="button"
                    onClick={() => setActiveTab('weather')}
                    className="text-left bg-[#111722] hover:border-slate-700 border border-slate-800 rounded-lg p-5 transition-colors cursor-pointer"
                  >
                    <div className="text-xs text-slate-400">15-дневные ансамбли (5 регионов США)</div>
                    <div className="font-mono tabular-nums text-lg font-semibold text-slate-100 mt-1">
                      {data.weather.horizonSummary.total15DayTddAnomaly > 0 ? '+' : ''}
                      {data.weather.horizonSummary.total15DayTddAnomaly} TDD аномалия
                    </div>
                    <div className="text-xs text-slate-400 mt-1">
                      Дни 6–10: {data.weather.horizonSummary.days6to10AnomalyTdd > 0 ? '+' : ''}
                      {data.weather.horizonSummary.days6to10AnomalyTdd} TDD · Открыть по регионам →
                    </div>
                  </button>

                  <button
                    type="button"
                    onClick={() => setActiveTab('fundamentals')}
                    className="text-left bg-[#111722] hover:border-slate-700 border border-slate-800 rounded-lg p-5 transition-colors cursor-pointer"
                  >
                    <div className="text-xs text-slate-400">Генерация EIA и позиции CFTC COT</div>
                    <div className="font-mono tabular-nums text-lg font-semibold text-slate-100 mt-1">
                      {data.fundamentals.powerBurn.currentBcfd.toFixed(1)} Bcf/д · COT {data.fundamentals.cot.managedMoneyNetPctOi}% OI
                    </div>
                    <div className="text-xs text-slate-400 mt-1">
                      Прогноз EOS март: {data.fundamentals.storage.projectedEosMarchBcf.toLocaleString('ru-RU')} Bcf · Открыть фундаментал →
                    </div>
                  </button>

                  <button
                    type="button"
                    onClick={() => setActiveTab('backtest')}
                    className="text-left bg-[#111722] hover:border-slate-700 border border-slate-800 rounded-lg p-5 transition-colors cursor-pointer"
                  >
                    <div className="text-xs text-slate-400">Walk-Forward валидация модели</div>
                    <div className="font-mono tabular-nums text-lg font-semibold text-emerald-400 mt-1">
                      {data.backtest.hitRate2dPercent}% точность · Шарп {data.backtest.strategySharpe.toFixed(2)}
                    </div>
                    <div className="text-xs text-slate-400 mt-1">
                      {data.backtest.sampleDays} дней вне выборки · Открыть калибровку →
                    </div>
                  </button>
                </section>
              </div>
            )}

            {activeTab === 'weather' && <WeatherEnsemblePanel weather={data.weather} />}
            {activeTab === 'fundamentals' && <FundamentalsAndCotPanel fundamentals={data.fundamentals} />}
            {activeTab === 'backtest' && <BacktestAndCalibrationPanel backtest={data.backtest} />}

            {/* Прогноз на ближайший фьючерс Т-Инвестиций (авторолловер за 5 дней) */}
            <TInvestForecastSection
              tinvest={data.tinvest}
              termStructure={data.termStructure}
              forecasts={data.forecasts}
            />
          </>
        )}
      </main>

      <footer className="border-t border-slate-800/80 py-4 mt-8">
        <div className="max-w-[1400px] mx-auto px-4 sm:px-6 lg:px-8 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
          <span>Henry Hub Quant · Количественная аналитика и сценарное моделирование, не является индивидуальной инвестиционной рекомендацией.</span>
          <span className="font-mono">Источники: CME/Yahoo Finance · Open-Meteo GEFS/ECMWF/ERA5 · EIA API v2 · CFTC COT · Т-Инвестиции</span>
        </div>
      </footer>
    </div>
  );
}
