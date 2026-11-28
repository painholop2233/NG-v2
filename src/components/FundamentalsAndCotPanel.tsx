import type { FundamentalsPayload } from '../../server/types.ts';

interface FundamentalsAndCotPanelProps {
  fundamentals: FundamentalsPayload;
}

export function FundamentalsAndCotPanel({ fundamentals }: FundamentalsAndCotPanelProps) {
  const { storage, powerBurn, cot } = fundamentals;

  const storSeries = [...storage.history].reverse();
  const sW = 760;
  const sH = 240;
  const sPadL = 48;
  const sPadR = 16;
  const sPadT = 20;
  const sPadB = 30;
  const sPlotW = sW - sPadL - sPadR;
  const sPlotH = sH - sPadT - sPadB;
  const sVals = storSeries.flatMap((d) => [d.workingGasBcf, d.fiveYearMaxBcf, d.fiveYearMinBcf]);
  const sMin = sVals.length ? Math.floor(Math.min(...sVals) / 100) * 100 : 1200;
  const sMax = sVals.length ? Math.ceil(Math.max(...sVals) / 100) * 100 : 4200;
  const sx = (i: number) => (storSeries.length > 1 ? sPadL + (i / (storSeries.length - 1)) * sPlotW : sPadL + sPlotW / 2);
  const sy = (v: number) => sPadT + ((sMax - v) / Math.max(1, sMax - sMin)) * sPlotH;

  const bandPolygon =
    storSeries.length > 1
      ? [
          ...storSeries.map((d, i) => `${sx(i).toFixed(1)},${sy(d.fiveYearMaxBcf).toFixed(1)}`),
          ...[...storSeries].reverse().map((d, idx) => {
            const orig = storSeries.length - 1 - idx;
            return `${sx(orig).toFixed(1)},${sy(d.fiveYearMinBcf).toFixed(1)}`;
          }),
        ].join(' ')
      : '';

  const avgLine = storSeries.map((d, i) => `${sx(i).toFixed(1)},${sy(d.fiveYearAvgBcf).toFixed(1)}`).join(' ');
  const actualLine = storSeries.map((d, i) => `${sx(i).toFixed(1)},${sy(d.workingGasBcf).toFixed(1)}`).join(' ');

  const pbSeries = powerBurn.hourlySeries;
  const pW = 540;
  const pH = 200;
  const pPadL = 42;
  const pPadR = 16;
  const pPadT = 18;
  const pPadB = 28;
  const pPlotW = pW - pPadL - pPadR;
  const pPlotH = pH - pPadT - pPadB;
  const pbVals = pbSeries.map((h) => h.impliedBcfd);
  const pbMin = pbVals.length ? Math.floor(Math.min(...pbVals) - 2) : 20;
  const pbMax = pbVals.length ? Math.ceil(Math.max(...pbVals) + 2) : 45;
  const px = (i: number) => (pbSeries.length > 1 ? pPadL + (i / (pbSeries.length - 1)) * pPlotW : pPadL + pPlotW / 2);
  const py = (v: number) => pPadT + ((pbMax - v) / Math.max(1, pbMax - pbMin)) * pPlotH;
  const pbLine = pbSeries.map((h, i) => `${px(i).toFixed(1)},${py(h.impliedBcfd).toFixed(1)}`).join(' ');

  const cotSeries = [...cot.history].reverse();
  const cW = 540;
  const cH = 200;
  const cPadL = 44;
  const cPadR = 16;
  const cPadT = 18;
  const cPadB = 28;
  const cPlotW = cW - cPadL - cPadR;
  const cPlotH = cH - cPadT - cPadB;
  const cotVals = cotSeries.map((c) => c.managedMoneyNetPctOi);
  const cotMin = cotVals.length ? Math.min(-18, Math.floor(Math.min(...cotVals) - 2)) : -20;
  const cotMax = cotVals.length ? Math.max(18, Math.ceil(Math.max(...cotVals) + 2)) : 20;
  const cx = (i: number) => (cotSeries.length > 1 ? cPadL + (i / (cotSeries.length - 1)) * cPlotW : cPadL + cPlotW / 2);
  const cy = (v: number) => cPadT + ((cotMax - v) / Math.max(1, cotMax - cotMin)) * cPlotH;
  const cotLine = cotSeries.map((c, i) => `${cx(i).toFixed(1)},${cy(c.managedMoneyNetPctOi).toFixed(1)}`).join(' ');

  return (
    <div className="space-y-6">
      <section className="bg-[#111722] border border-slate-800 rounded-lg p-5">
        <div className="flex flex-wrap items-center justify-between gap-4 pb-4 border-b border-slate-800/80">
          <div>
            <h2 className="text-base font-semibold text-slate-100">
              Запасы ПХГ США (EIA), расчётный сюрприз недели и траектория EOS
            </h2>
            <p className="text-xs text-slate-400 mt-0.5 font-mono tabular-nums">
              Отчётный период: {storage.latestPeriod} · Источник: EIA API v2 ({storage.sourceStatus}) · Режим: {storage.cushionRegime}
            </p>
          </div>
          <div className="text-right font-mono tabular-nums">
            <div className="text-xs text-slate-400">Активный газ в ПХГ</div>
            <div className="text-lg font-semibold text-slate-100">
              {storage.workingGasBcf.toLocaleString('ru-RU')} Bcf
            </div>
          </div>
        </div>

        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 py-4 border-b border-slate-800/80">
          <div>
            <div className="text-xs text-slate-400">Отклонение от 5-летней средней</div>
            <div className={`font-mono tabular-nums text-base font-semibold mt-0.5 ${storage.surplusVs5YrBcf <= 0 ? 'text-emerald-400' : 'text-amber-300'}`}>
              {storage.surplusVs5YrBcf > 0 ? '+' : ''}{storage.surplusVs5YrBcf} Bcf ({storage.surplusPercent > 0 ? '+' : ''}{storage.surplusPercent}%)
            </div>
            <div className="text-xs text-slate-500 font-mono tabular-nums">
              5Y норма: {storage.fiveYearAvgBcf.toLocaleString('ru-RU')} Bcf
            </div>
          </div>
          <div>
            <div className="text-xs text-slate-400">Последнее недельное изменение</div>
            <div className="font-mono tabular-nums text-base font-semibold text-slate-100 mt-0.5">
              {storage.netChangeBcf > 0 ? '+' : ''}{storage.netChangeBcf} Bcf
            </div>
            <div className="text-xs text-slate-500">
              {storage.netChangeBcf < 0 ? 'Чистый отбор (Withdrawal)' : 'Чистая закачка (Injection)'}
            </div>
          </div>
          <div>
            <div className="text-xs text-slate-400">Погодная оценка след. отчёта EIA</div>
            <div className={`font-mono tabular-nums text-base font-semibold mt-0.5 ${storage.impliedSurpriseBcf < 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
              {storage.weatherImpliedNextChangeBcf > 0 ? '+' : ''}{storage.weatherImpliedNextChangeBcf} Bcf
            </div>
            <div className="text-xs text-slate-500 font-mono tabular-nums">
              vs 5Y темп ({storage.fiveYearAvgNextChangeBcf} Bcf) → {storage.impliedSurpriseBcf > 0 ? '+' : ''}{storage.impliedSurpriseBcf} Bcf
            </div>
          </div>
          <div>
            <div className="text-xs text-slate-400">Прогноз запасов к 31 марта (EOS)</div>
            <div className={`font-mono tabular-nums text-base font-semibold mt-0.5 ${storage.projectedEosMarchBcf < storage.fiveYearEosMarchBcf ? 'text-emerald-400' : 'text-amber-300'}`}>
              {storage.projectedEosMarchBcf.toLocaleString('ru-RU')} Bcf
            </div>
            <div className="text-xs text-slate-500 font-mono tabular-nums">
              5Y норма EOS: {storage.fiveYearEosMarchBcf.toLocaleString('ru-RU')} Bcf
            </div>
          </div>
        </div>

        <div className="mt-4 w-full overflow-x-auto">
          <svg viewBox={`0 0 ${sW} ${sH}`} className="w-full h-auto min-w-[520px]">
            {[0, 0.25, 0.5, 0.75, 1].map((f) => {
              const val = sMin + (sMax - sMin) * f;
              const y = sy(val);
              return (
                <g key={f}>
                  <line x1={sPadL} y1={y} x2={sW - sPadR} y2={y} stroke="#1E293B" strokeDasharray="3 3" />
                  <text x={4} y={y + 3} fill="#94A3B8" fontSize="10" fontFamily="IBM Plex Mono, monospace">
                    {Math.round(val)}
                  </text>
                </g>
              );
            })}
            {bandPolygon && <polygon points={bandPolygon} fill="#64748B" fillOpacity={0.18} />}
            {storSeries.length > 1 && (
              <>
                <polyline fill="none" stroke="#94A3B8" strokeWidth="1.4" strokeDasharray="4 4" points={avgLine} />
                <polyline fill="none" stroke="#38BDF8" strokeWidth="2.2" points={actualLine} />
              </>
            )}
            {storSeries
              .filter((_, i) => i === 0 || i === Math.floor(storSeries.length / 2) || i === storSeries.length - 1)
              .map((d) => {
                const idx = storSeries.indexOf(d);
                return (
                  <text
                    key={d.period}
                    x={sx(idx)}
                    y={sH - 8}
                    textAnchor={idx === 0 ? 'start' : idx === storSeries.length - 1 ? 'end' : 'middle'}
                    fill="#64748B"
                    fontSize="10"
                    fontFamily="IBM Plex Mono, monospace"
                  >
                    {d.period}
                  </text>
                );
              })}
          </svg>
        </div>

        <div className="mt-2 flex flex-wrap items-center gap-5 text-xs text-slate-400">
          <span className="flex items-center gap-1.5">
            <span className="w-3 h-0.5 bg-sky-400 inline-block" /> Фактические запасы Lower 48 (Bcf)
          </span>
          <span className="flex items-center gap-1.5">
            <span className="w-3 h-0.5 border-t border-dashed border-slate-400 inline-block" /> 5-летняя средняя
          </span>
          <span className="flex items-center gap-1.5">
            <span className="w-3 h-2.5 bg-slate-500/25 border border-slate-600 inline-block" /> 5-летний диапазон Мин–Макс
          </span>
        </div>
      </section>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <section className="bg-[#111722] border border-slate-800 rounded-lg p-5">
          <div className="flex items-center justify-between gap-2 pb-4 border-b border-slate-800/80">
            <div>
              <h3 className="text-sm font-semibold text-slate-100">
                Почасовой расход газа на электрогенерацию (EIA-930 US48)
              </h3>
              <p className="text-xs text-slate-400 mt-0.5 font-mono tabular-nums">
                Обновлено: {powerBurn.latestPeriod} · Источник: EIA-930 ({powerBurn.sourceStatus})
              </p>
            </div>
            <div className="text-right font-mono tabular-nums">
              <div className="text-base font-semibold text-sky-300">{powerBurn.currentBcfd.toFixed(1)} Bcf/d</div>
              <div className="text-xs text-slate-400">Среднее 48ч: {powerBurn.avg48hBcfd.toFixed(1)} Bcf/d</div>
            </div>
          </div>

          {pbSeries.length > 1 ? (
            <div className="mt-4">
              <svg viewBox={`0 0 ${pW} ${pH}`} className="w-full h-auto">
                {[0, 0.5, 1].map((f) => {
                  const v = pbMin + (pbMax - pbMin) * f;
                  const y = py(v);
                  return (
                    <g key={f}>
                      <line x1={pPadL} y1={y} x2={pW - pPadR} y2={y} stroke="#1E293B" strokeDasharray="3 3" />
                      <text x={4} y={y + 3} fill="#94A3B8" fontSize="10" fontFamily="IBM Plex Mono, monospace">
                        {v.toFixed(0)}
                      </text>
                    </g>
                  );
                })}
                <polyline fill="none" stroke="#10B981" strokeWidth="2" points={pbLine} />
                {pbSeries
                  .filter((_, i) => i === 0 || i === pbSeries.length - 1)
                  .map((pt) => {
                    const idx = pbSeries.indexOf(pt);
                    return (
                      <text
                        key={pt.period}
                        x={px(idx)}
                        y={pH - 8}
                        textAnchor={idx === 0 ? 'start' : 'end'}
                        fill="#64748B"
                        fontSize="10"
                        fontFamily="IBM Plex Mono, monospace"
                      >
                        {pt.period.slice(5)}ч
                      </text>
                    );
                  })}
              </svg>
            </div>
          ) : (
            <div className="py-12 text-center text-xs text-slate-400">
              Почасовой ряд EIA-930 временно недоступен; используется сезонная оценка ({powerBurn.currentBcfd} Bcf/d).
            </div>
          )}

          <div className="mt-3 pt-3 border-t border-slate-800/70 flex items-center justify-between text-xs font-mono tabular-nums text-slate-400">
            <span>Доля ветра: <strong className="text-slate-200">{powerBurn.windSharePercent}%</strong></span>
            <span>Доля солнца: <strong className="text-slate-200">{powerBurn.solarSharePercent}%</strong></span>
            <span>Тепловой экв.: <strong className="text-slate-200">7.35 MMBtu/МВт·ч</strong></span>
          </div>
        </section>

        <section className="bg-[#111722] border border-slate-800 rounded-lg p-5">
          <div className="flex items-center justify-between gap-2 pb-4 border-b border-slate-800/80">
            <div>
              <h3 className="text-sm font-semibold text-slate-100">
                Позиции фондов CFTC COT (Managed Money)
              </h3>
              <p className="text-xs text-slate-400 mt-0.5 font-mono tabular-nums">
                На дату {cot.latestDate} · {cot.squeezeRisk}
              </p>
            </div>
            <div className="text-right font-mono tabular-nums">
              <div className={`text-base font-semibold ${cot.managedMoneyNet < 0 ? 'text-emerald-400' : 'text-amber-300'}`}>
                {cot.managedMoneyNet > 0 ? '+' : ''}{cot.managedMoneyNet.toLocaleString('ru-RU')}
              </div>
              <div className="text-xs text-slate-400">
                {cot.managedMoneyNetPctOi}% OI · {cot.net52WeekPercentile}-й перц.
              </div>
            </div>
          </div>

          {cotSeries.length > 1 ? (
            <div className="mt-4">
              <svg viewBox={`0 0 ${cW} ${cH}`} className="w-full h-auto">
                {[cotMin, 0, cotMax].map((v) => {
                  const y = cy(v);
                  return (
                    <g key={v}>
                      <line
                        x1={cPadL}
                        y1={y}
                        x2={cW - cPadR}
                        y2={y}
                        stroke={v === 0 ? '#475569' : '#1E293B'}
                        strokeDasharray={v === 0 ? undefined : '3 3'}
                      />
                      <text x={4} y={y + 3} fill="#94A3B8" fontSize="10" fontFamily="IBM Plex Mono, monospace">
                        {v > 0 ? '+' : ''}{v}%
                      </text>
                    </g>
                  );
                })}
                <polyline fill="none" stroke="#F59E0B" strokeWidth="2" points={cotLine} />
                {cotSeries
                  .filter((_, i) => i === 0 || i === cotSeries.length - 1)
                  .map((pt) => {
                    const idx = cotSeries.indexOf(pt);
                    return (
                      <text
                        key={pt.reportDate}
                        x={cx(idx)}
                        y={cH - 8}
                        textAnchor={idx === 0 ? 'start' : 'end'}
                        fill="#64748B"
                        fontSize="10"
                        fontFamily="IBM Plex Mono, monospace"
                      >
                        {pt.reportDate}
                      </text>
                    );
                  })}
              </svg>
            </div>
          ) : (
            <div className="py-12 text-center text-xs text-slate-400">
              История отчётов CFTC временно недоступна; показан последний снимок.
            </div>
          )}

          <div className="mt-3 pt-3 border-t border-slate-800/70 flex items-center justify-between text-xs font-mono tabular-nums text-slate-400">
            <span>Открытый интерес: <strong className="text-slate-200">{cot.openInterest.toLocaleString('ru-RU')}</strong></span>
            <span>Недельное Δ OI: <strong className="text-slate-200">{cot.changeInOpenInterest > 0 ? '+' : ''}{cot.changeInOpenInterest.toLocaleString('ru-RU')}</strong></span>
          </div>
        </section>
      </div>
    </div>
  );
}
