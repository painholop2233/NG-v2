import type { BacktestSummary } from '../../server/types.ts';

interface BacktestAndCalibrationPanelProps {
  backtest: BacktestSummary;
}

export function BacktestAndCalibrationPanel({ backtest }: BacktestAndCalibrationPanelProps) {
  const pts = backtest.series;
  const w = 820;
  const h = 260;
  const padL = 48;
  const padR = 18;
  const padT = 20;
  const padB = 30;
  const plotW = w - padL - padR;
  const plotH = h - padT - padB;

  const eqVals = pts.flatMap((p) => [p.strategyEquity, p.benchmarkEquity]);
  const minEq = eqVals.length ? Math.floor(Math.min(...eqVals) - 3) : 80;
  const maxEq = eqVals.length ? Math.ceil(Math.max(...eqVals) + 3) : 120;
  const xOf = (i: number) => (pts.length > 1 ? padL + (i / (pts.length - 1)) * plotW : padL + plotW / 2);
  const yOf = (v: number) => padT + ((maxEq - v) / Math.max(1, maxEq - minEq)) * plotH;

  const stratLine = pts.map((p, i) => `${xOf(i).toFixed(1)},${yOf(p.strategyEquity).toFixed(1)}`).join(' ');
  const benchLine = pts.map((p, i) => `${xOf(i).toFixed(1)},${yOf(p.benchmarkEquity).toFixed(1)}`).join(' ');

  return (
    <div className="space-y-6">
      <section className="bg-[#111722] border border-slate-800 rounded-lg p-5">
        <div className="flex flex-wrap items-center justify-between gap-4 pb-4 border-b border-slate-800/80">
          <div>
            <h2 className="text-base font-semibold text-slate-100">
              Скользящий вневыборочный бэктест (Walk-Forward) и калибровка модели
            </h2>
            <p className="text-xs text-slate-400 mt-0.5 font-mono tabular-nums">
              {backtest.sampleDays} торговых дней ({backtest.startDate} → {backtest.endDate}) · Строгий лаг T−1 · Комиссия 4 б.п.
            </p>
          </div>
        </div>

        <div className="grid grid-cols-2 md:grid-cols-5 gap-4 py-4 border-b border-slate-800/80">
          <div>
            <div className="text-xs text-slate-400">Точность направления (2 дня)</div>
            <div className="font-mono tabular-nums text-lg font-semibold text-emerald-400 mt-0.5">
              {backtest.hitRate2dPercent}%
            </div>
            <div className="text-xs text-slate-500">За 5 дней: {backtest.hitRate5dPercent}%</div>
          </div>
          <div>
            <div className="text-xs text-slate-400">Доходность стратегии vs NG=F</div>
            <div className={`font-mono tabular-nums text-lg font-semibold mt-0.5 ${backtest.strategyTotalReturnPct >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
              {backtest.strategyTotalReturnPct > 0 ? '+' : ''}{backtest.strategyTotalReturnPct}%
            </div>
            <div className="text-xs text-slate-500 font-mono tabular-nums">
              Бенчмарк NG=F: {backtest.benchmarkTotalReturnPct > 0 ? '+' : ''}{backtest.benchmarkTotalReturnPct}%
            </div>
          </div>
          <div>
            <div className="text-xs text-slate-400">Коэффициент Шарпа (год.)</div>
            <div className="font-mono tabular-nums text-lg font-semibold text-sky-300 mt-0.5">
              {backtest.strategySharpe.toFixed(2)}
            </div>
            <div className="text-xs text-slate-500 font-mono tabular-nums">
              Макс. просадка: -{backtest.maxDrawdownPct}%
            </div>
          </div>
          <div>
            <div className="text-xs text-slate-400">Ошибка 2-дн. прогноза (MAE)</div>
            <div className="font-mono tabular-nums text-lg font-semibold text-slate-100 mt-0.5">
              ${backtest.maeUsdMmbtu.toFixed(3)}
            </div>
            <div className="text-xs text-slate-500 font-mono tabular-nums">
              RMSE: ${backtest.rmseUsdMmbtu.toFixed(3)}
            </div>
          </div>
          <div>
            <div className="text-xs text-slate-400">Метод обучения</div>
            <div className="text-sm font-semibold text-slate-200 mt-1">
              Скользящая Ridge + Приор
            </div>
            <div className="text-xs text-slate-500">Без заглядывания в будущее</div>
          </div>
        </div>

        <div className="mt-4 w-full overflow-x-auto">
          <svg viewBox={`0 0 ${w} ${h}`} className="w-full h-auto min-w-[520px]">
            {[0, 0.25, 0.5, 0.75, 1].map((f) => {
              const v = minEq + (maxEq - minEq) * f;
              const y = yOf(v);
              return (
                <g key={f}>
                  <line x1={padL} y1={y} x2={w - padR} y2={y} stroke="#1E293B" strokeDasharray="3 3" />
                  <text x={4} y={y + 3} fill="#94A3B8" fontSize="10" fontFamily="IBM Plex Mono, monospace">
                    {v.toFixed(0)}
                  </text>
                </g>
              );
            })}
            <line x1={padL} y1={yOf(100)} x2={w - padR} y2={yOf(100)} stroke="#334155" />
            {pts.length > 1 && (
              <>
                <polyline fill="none" stroke="#64748B" strokeWidth="1.6" strokeDasharray="4 3" points={benchLine} />
                <polyline fill="none" stroke="#10B981" strokeWidth="2.2" points={stratLine} />
              </>
            )}
            {pts
              .filter((_, i) => i === 0 || i === Math.floor(pts.length / 2) || i === pts.length - 1)
              .map((p) => {
                const idx = pts.indexOf(p);
                return (
                  <text
                    key={p.date}
                    x={xOf(idx)}
                    y={h - 8}
                    textAnchor={idx === 0 ? 'start' : idx === pts.length - 1 ? 'end' : 'middle'}
                    fill="#64748B"
                    fontSize="10"
                    fontFamily="IBM Plex Mono, monospace"
                  >
                    {p.date}
                  </text>
                );
              })}
          </svg>
        </div>

        <div className="mt-2 flex flex-wrap items-center gap-5 text-xs text-slate-400">
          <span className="flex items-center gap-1.5">
            <span className="w-3 h-0.5 bg-emerald-400 inline-block" /> Кривая капитала модели (Старт = 100)
          </span>
          <span className="flex items-center gap-1.5">
            <span className="w-3 h-0.5 border-t border-dashed border-slate-500 inline-block" /> Пассивное удержание NG=F
          </span>
        </div>
      </section>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <section className="bg-[#111722] border border-slate-800 rounded-lg p-5">
          <h3 className="text-sm font-semibold text-slate-100 pb-3 border-b border-slate-800/80">
            Эмпирическая калибровка вероятности по диапазонам индекса
          </h3>
          <table className="w-full text-xs mt-2">
            <thead>
              <tr className="border-b border-slate-800 text-slate-400">
                <th className="py-2 text-left">Режим композитного индекса</th>
                <th className="py-2 text-right">Наблюдений</th>
                <th className="py-2 text-right">Доля роста (факт)</th>
                <th className="py-2 text-right">Ср. доходность 2д</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/70 font-mono tabular-nums">
              {backtest.calibrationBuckets.map((b) => (
                <tr key={b.bucketLabel} className="hover:bg-slate-800/30">
                  <td className="py-2.5 font-sans text-slate-200">{b.bucketLabel}</td>
                  <td className="py-2.5 text-right text-slate-400">{b.sampleCount}</td>
                  <td className="py-2.5 text-right text-sky-300">{b.empiricalBullishRatePct}%</td>
                  <td className={`py-2.5 text-right ${b.avg2dReturnPct >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                    {b.avg2dReturnPct > 0 ? '+' : ''}{b.avg2dReturnPct}%
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>

        <section className="bg-[#111722] border border-slate-800 rounded-lg p-5">
          <h3 className="text-sm font-semibold text-slate-100 pb-3 border-b border-slate-800/80">
            Веса признаков вневыборочной Ridge-регрессии
          </h3>
          <table className="w-full text-xs mt-2">
            <thead>
              <tr className="border-b border-slate-800 text-slate-400">
                <th className="py-2 text-left">Предиктор (стандартизованный)</th>
                <th className="py-2 text-right">Бета (% / 1σ)</th>
                <th className="py-2 text-right">t-статистика</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/70 font-mono tabular-nums">
              {backtest.learnedWeights.map((fw) => (
                <tr key={fw.feature} className="hover:bg-slate-800/30">
                  <td className="py-2.5 font-sans text-slate-200">{fw.feature}</td>
                  <td className={`py-2.5 text-right ${fw.standardizedBeta >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                    {fw.standardizedBeta > 0 ? '+' : ''}{fw.standardizedBeta}%
                  </td>
                  <td className="py-2.5 text-right text-slate-300">{fw.tStat.toFixed(2)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="mt-4 pt-3 border-t border-slate-800/70 text-xs text-slate-400 leading-relaxed">
            Вероятности прогнозов в терминале откалиброваны по фактической вневыборочной статистике реализации движения, а не по произвольным эвристическим формулам.
          </p>
        </section>
      </div>
    </div>
  );
}
