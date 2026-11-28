import { useState } from 'react';
import type { CandleBar, HorizonForecast, MarketTechnicals, TermStructureMetrics } from '../../server/types.ts';

interface PriceAndCurveChartsProps {
  market: MarketTechnicals;
  termStructure: TermStructureMetrics;
  activeForecast: HorizonForecast;
}

type TimeframeKey = '15m' | '1h' | '1d';

const TF_LABELS: Record<TimeframeKey, string> = {
  '15m': '15М',
  '1h': '1Ч',
  '1d': '1Д',
};

export function PriceAndCurveCharts({
  market,
  termStructure,
  activeForecast,
}: PriceAndCurveChartsProps) {
  const [tf, setTf] = useState<TimeframeKey>('15m');
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  const rawBars: CandleBar[] =
    tf === '15m'
      ? market.candles15m.slice(-64)
      : tf === '1h'
        ? market.candles1h.slice(-64)
        : market.candles1d.slice(-64);

  const bars = rawBars.length > 0 ? rawBars : market.candles1d.slice(-64);
  const hoveredBar = hoverIdx != null && bars[hoverIdx] ? bars[hoverIdx] : bars[bars.length - 1];

  const width = 760;
  const height = 290;
  const padL = 12;
  const padR = 62;
  const padT = 18;
  const padB = 28;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;

  const priceValues = bars.flatMap((b) => [b.high, b.low, b.vwap]);
  if (activeForecast.tradePlan.action !== 'WAIT') {
    priceValues.push(activeForecast.tradePlan.stopLoss, activeForecast.tradePlan.takeProfit1);
  }
  const minP = priceValues.length ? Math.min(...priceValues) : market.lastPrice * 0.97;
  const maxP = priceValues.length ? Math.max(...priceValues) : market.lastPrice * 1.03;
  const padRange = Math.max(0.02, (maxP - minP) * 0.12);
  const yMin = minP - padRange;
  const yMax = maxP + padRange;

  const yOf = (p: number) => padT + ((yMax - p) / Math.max(0.0001, yMax - yMin)) * plotH;
  const stepX = bars.length > 1 ? plotW / bars.length : plotW;
  const candleW = Math.max(3, Math.min(9, stepX * 0.62));

  const vwapPoints = bars.map((b, i) => `${(padL + i * stepX + stepX / 2).toFixed(1)},${yOf(b.vwap).toFixed(1)}`).join(' ');
  const ema9Points = bars.map((b, i) => `${(padL + i * stepX + stepX / 2).toFixed(1)},${yOf(b.ema9).toFixed(1)}`).join(' ');
  const ema21Points = bars.map((b, i) => `${(padL + i * stepX + stepX / 2).toFixed(1)},${yOf(b.ema21).toFixed(1)}`).join(' ');

  const yTicks = Array.from({ length: 5 }, (_, i) => yMin + ((yMax - yMin) * i) / 4);

  const formatBarTime = (iso: string) => {
    const d = new Date(iso);
    if (tf === '1d') return d.toLocaleDateString('ru-RU', { day: '2-digit', month: 'short' });
    return d.toLocaleString('ru-RU', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false });
  };

  const curveContracts = termStructure.contracts;
  const cW = 460;
  const cH = 220;
  const cPadL = 42;
  const cPadR = 18;
  const cPadT = 22;
  const cPadB = 34;
  const cPlotW = cW - cPadL - cPadR;
  const cPlotH = cH - cPadT - cPadB;
  const cPrices = curveContracts.map((c) => c.price);
  const cMin = cPrices.length ? Math.min(...cPrices) - 0.15 : 2.0;
  const cMax = cPrices.length ? Math.max(...cPrices) + 0.15 : 4.0;
  const cyOf = (p: number) => cPadT + ((cMax - p) / Math.max(0.01, cMax - cMin)) * cPlotH;
  const cxOf = (i: number) =>
    curveContracts.length > 1 ? cPadL + (i / (curveContracts.length - 1)) * cPlotW : cPadL + cPlotW / 2;

  const curveLine = curveContracts.map((c, i) => `${cxOf(i).toFixed(1)},${cyOf(c.price).toFixed(1)}`).join(' ');

  return (
    <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
      <section className="xl:col-span-7 bg-[#111722] border border-slate-800 rounded-lg p-5">
        <div className="flex flex-wrap items-center justify-between gap-4 pb-4 border-b border-slate-800/80">
          <div>
            <h2 className="text-base font-semibold text-slate-100">
              Динамика цены CME Henry Hub и техническая структура
            </h2>
            <p className="text-xs text-slate-400 mt-0.5 font-mono tabular-nums">
              {market.symbol} · Цена ${market.lastPrice.toFixed(3)} · VWAP ${market.vwap.toFixed(3)} · ATR(14) ${market.atr14.toFixed(3)}
            </p>
          </div>
          <div className="flex items-center gap-1 p-1 bg-[#0B0F17] border border-slate-800 rounded-md">
            {(['15m', '1h', '1d'] as TimeframeKey[]).map((key) => (
              <button
                key={key}
                type="button"
                onClick={() => {
                  setTf(key);
                  setHoverIdx(null);
                }}
                className={`px-3 py-1 text-xs font-mono rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  tf === key
                    ? 'bg-sky-500/20 text-sky-300 font-medium'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {TF_LABELS[key]}
              </button>
            ))}
          </div>
        </div>

        {hoveredBar ? (
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 py-2.5 text-xs font-mono tabular-nums text-slate-400 border-b border-slate-800/60">
            <span className="text-slate-300">{formatBarTime(hoveredBar.iso)}</span>
            <span>Откр <strong className="text-slate-200">${hoveredBar.open.toFixed(3)}</strong></span>
            <span>Макс <strong className="text-slate-200">${hoveredBar.high.toFixed(3)}</strong></span>
            <span>Мин <strong className="text-slate-200">${hoveredBar.low.toFixed(3)}</strong></span>
            <span>Закр <strong className="text-slate-100">${hoveredBar.close.toFixed(3)}</strong></span>
            <span className="text-amber-300">VWAP ${hoveredBar.vwap.toFixed(3)}</span>
            <span className="text-sky-300">EMA9 ${hoveredBar.ema9.toFixed(3)}</span>
          </div>
        ) : null}

        <div className="mt-3 w-full overflow-x-auto">
          <svg
            viewBox={`0 0 ${width} ${height}`}
            className="w-full h-auto min-w-[520px] select-none"
            onMouseLeave={() => setHoverIdx(null)}
          >
            {yTicks.map((tick, idx) => {
              const y = yOf(tick);
              return (
                <g key={idx}>
                  <line x1={padL} y1={y} x2={width - padR} y2={y} stroke="#1E293B" strokeDasharray="3 3" />
                  <text
                    x={width - padR + 6}
                    y={y + 3}
                    fill="#94A3B8"
                    fontSize="10"
                    fontFamily="IBM Plex Mono, monospace"
                  >
                    ${tick.toFixed(3)}
                  </text>
                </g>
              );
            })}

            {activeForecast.tradePlan.action !== 'WAIT' && (
              <>
                <line
                  x1={padL}
                  y1={yOf(activeForecast.tradePlan.takeProfit1)}
                  x2={width - padR}
                  y2={yOf(activeForecast.tradePlan.takeProfit1)}
                  stroke="#10B981"
                  strokeDasharray="5 4"
                  strokeOpacity={0.7}
                />
                <text
                  x={padL + 6}
                  y={yOf(activeForecast.tradePlan.takeProfit1) - 4}
                  fill="#34D399"
                  fontSize="10"
                  fontFamily="IBM Plex Mono, monospace"
                >
                  TP1 ${activeForecast.tradePlan.takeProfit1.toFixed(3)}
                </text>

                <line
                  x1={padL}
                  y1={yOf(activeForecast.tradePlan.stopLoss)}
                  x2={width - padR}
                  y2={yOf(activeForecast.tradePlan.stopLoss)}
                  stroke="#F43F5E"
                  strokeDasharray="5 4"
                  strokeOpacity={0.7}
                />
                <text
                  x={padL + 6}
                  y={yOf(activeForecast.tradePlan.stopLoss) - 4}
                  fill="#FB7185"
                  fontSize="10"
                  fontFamily="IBM Plex Mono, monospace"
                >
                  SL ${activeForecast.tradePlan.stopLoss.toFixed(3)}
                </text>
              </>
            )}

            {bars.length > 1 && (
              <>
                <polyline fill="none" stroke="#64748B" strokeWidth="1.2" points={ema21Points} />
                <polyline fill="none" stroke="#38BDF8" strokeWidth="1.3" points={ema9Points} />
                <polyline fill="none" stroke="#F59E0B" strokeWidth="1.6" points={vwapPoints} />
              </>
            )}

            {bars.map((b, i) => {
              const cx = padL + i * stepX + stepX / 2;
              const isBull = b.close >= b.open;
              const color = isBull ? '#10B981' : '#F43F5E';
              const top = yOf(Math.max(b.open, b.close));
              const bot = yOf(Math.min(b.open, b.close));
              const bodyH = Math.max(1.5, bot - top);
              return (
                <g
                  key={b.time}
                  onMouseEnter={() => setHoverIdx(i)}
                  className="cursor-crosshair"
                >
                  {hoverIdx === i && (
                    <line x1={cx} y1={padT} x2={cx} y2={height - padB} stroke="#475569" strokeWidth="1" />
                  )}
                  <line x1={cx} y1={yOf(b.high)} x2={cx} y2={yOf(b.low)} stroke={color} strokeWidth="1.2" />
                  <rect
                    x={cx - candleW / 2}
                    y={top}
                    width={candleW}
                    height={bodyH}
                    fill={color}
                    fillOpacity={0.85}
                  />
                  <rect x={padL + i * stepX} y={padT} width={stepX} height={plotH} fill="transparent" />
                </g>
              );
            })}

            {bars
              .filter((_, i) => i === 0 || i === Math.floor(bars.length / 2) || i === bars.length - 1)
              .map((b) => {
                const idx = bars.indexOf(b);
                const x = padL + idx * stepX + stepX / 2;
                return (
                  <text
                    key={b.time}
                    x={x}
                    y={height - 8}
                    textAnchor={idx === 0 ? 'start' : idx === bars.length - 1 ? 'end' : 'middle'}
                    fill="#64748B"
                    fontSize="10"
                    fontFamily="IBM Plex Mono, monospace"
                  >
                    {formatBarTime(b.iso)}
                  </text>
                );
              })}
          </svg>
        </div>

        <div className="mt-3 pt-3 border-t border-slate-800/70 flex flex-wrap items-center gap-5 text-xs text-slate-400">
          <span className="flex items-center gap-1.5">
            <span className="w-3 h-0.5 bg-amber-500 inline-block" /> VWAP
          </span>
          <span className="flex items-center gap-1.5">
            <span className="w-3 h-0.5 bg-sky-400 inline-block" /> EMA 9
          </span>
          <span className="flex items-center gap-1.5">
            <span className="w-3 h-0.5 bg-slate-500 inline-block" /> EMA 21
          </span>
          <span className="ml-auto font-mono tabular-nums text-slate-300">
            RSI(14): {market.rsi14} · Поток 1ч: {market.scalpFlow4BarPercent > 0 ? '+' : ''}
            {market.scalpFlow4BarPercent}%
          </span>
        </div>
      </section>

      <section className="xl:col-span-5 bg-[#111722] border border-slate-800 rounded-lg p-5 flex flex-col justify-between">
        <div>
          <div className="flex items-center justify-between gap-2 pb-4 border-b border-slate-800/80">
            <div>
              <h2 className="text-base font-semibold text-slate-100">
                Форвардная кривая CME и спреды
              </h2>
              <p className="text-xs text-slate-400 mt-0.5">
                {termStructure.regime} · {curveContracts.length} контрактов NYMEX
              </p>
            </div>
            <span className="text-xs font-mono tabular-nums text-sky-300">
              {termStructure.promptSpreadLabel}: {termStructure.promptSpread >= 0 ? '+' : ''}$
              {termStructure.promptSpread.toFixed(3)}
            </span>
          </div>

          <div className="mt-3">
            <svg viewBox={`0 0 ${cW} ${cH}`} className="w-full h-auto">
              {[0, 0.5, 1].map((frac) => {
                const val = cMin + (cMax - cMin) * frac;
                const y = cyOf(val);
                return (
                  <g key={frac}>
                    <line x1={cPadL} y1={y} x2={cW - cPadR} y2={y} stroke="#1E293B" strokeDasharray="3 3" />
                    <text x={4} y={y + 3} fill="#94A3B8" fontSize="10" fontFamily="IBM Plex Mono, monospace">
                      ${val.toFixed(2)}
                    </text>
                  </g>
                );
              })}

              {curveContracts.length > 1 && (
                <polyline fill="none" stroke="#38BDF8" strokeWidth="2.2" points={curveLine} />
              )}

              {curveContracts.map((c, i) => {
                const x = cxOf(i);
                const y = cyOf(c.price);
                return (
                  <g key={c.symbol}>
                    <circle cx={x} cy={y} r={c.isFront ? 4.5 : 3.5} fill={c.isFront ? '#10B981' : '#38BDF8'} />
                    <text
                      x={x}
                      y={y - 9}
                      textAnchor="middle"
                      fill="#E2E8F0"
                      fontSize="10"
                      fontFamily="IBM Plex Mono, monospace"
                    >
                      ${c.price.toFixed(2)}
                    </text>
                    <text
                      x={x}
                      y={cH - 10}
                      textAnchor="middle"
                      fill="#94A3B8"
                      fontSize="10"
                      fontFamily="IBM Plex Mono, monospace"
                    >
                      {c.deliveryLabel}
                    </text>
                  </g>
                );
              })}
            </svg>
          </div>
        </div>

        <div className="mt-4 pt-4 border-t border-slate-800/80 grid grid-cols-2 gap-x-6 gap-y-3 text-xs">
          <div>
            <div className="text-slate-400">Спред Мар–Апр ({termStructure.widowMakerLabel})</div>
            <div className="font-mono tabular-nums text-sm font-semibold text-slate-100 mt-0.5">
              {termStructure.widowMakerSpread != null
                ? `${termStructure.widowMakerSpread >= 0 ? '+' : ''}$${termStructure.widowMakerSpread.toFixed(3)}/MMBtu`
                : 'Н/д'}
            </div>
          </div>
          <div>
            <div className="text-slate-400">Наклон кривой M1–M6</div>
            <div className="font-mono tabular-nums text-sm font-semibold text-slate-100 mt-0.5">
              {termStructure.curveSlope1to6 >= 0 ? '+' : ''}${termStructure.curveSlope1to6.toFixed(3)}/MMBtu
            </div>
          </div>
          <div>
            <div className="text-slate-400">Европейский индекс TTF</div>
            <div className="font-mono tabular-nums text-sm font-semibold text-slate-100 mt-0.5">
              {termStructure.ttfUsdMmbtu != null ? `$${termStructure.ttfUsdMmbtu.toFixed(2)}/MMBtu` : 'Н/д'}
            </div>
          </div>
          <div>
            <div className="text-slate-400">Нефть WTI / Соотношение</div>
            <div className="font-mono tabular-nums text-sm font-semibold text-slate-100 mt-0.5">
              {termStructure.wtiCrudeUsdBbl != null
                ? `$${termStructure.wtiCrudeUsdBbl.toFixed(2)} (${termStructure.gasToOilRatio}×)`
                : 'Н/д'}
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
