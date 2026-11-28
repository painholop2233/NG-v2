import { useState } from 'react';
import type { RegionWeatherDay, WeatherCompositePayload } from '../../server/types.ts';

interface WeatherEnsemblePanelProps {
  weather: WeatherCompositePayload;
}

export function WeatherEnsemblePanel({ weather }: WeatherEnsemblePanelProps) {
  const [selectedRegion, setSelectedRegion] = useState<string>('national');

  const activeRegion = weather.regions.find((r) => r.regionId === selectedRegion);
  const days: RegionWeatherDay[] = activeRegion ? activeRegion.days : weather.nationalDays;
  const activeLabel = activeRegion
    ? `${activeRegion.regionName} (вес GWDD ${Math.round(activeRegion.demandWeight * 100)}%)`
    : 'Сводный индекс США (взвешенный по спросу 5 регионов)';

  const w = 820;
  const h = 260;
  const padL = 44;
  const padR = 20;
  const padT = 20;
  const padB = 34;
  const plotW = w - padL - padR;
  const plotH = h - padT - padB;

  const allTemps = days.flatMap((d) => [d.ensembleP10F, d.ensembleP90F, d.gfsMeanF, d.ecmwfMeanF, d.normalMeanF]);
  const minT = allTemps.length ? Math.floor(Math.min(...allTemps) - 3) : 20;
  const maxT = allTemps.length ? Math.ceil(Math.max(...allTemps) + 3) : 70;
  const xOf = (i: number) => (days.length > 1 ? padL + (i / (days.length - 1)) * plotW : padL + plotW / 2);
  const yOf = (t: number) => padT + ((maxT - t) / Math.max(1, maxT - minT)) * plotH;

  const fanPolygon =
    days.length > 1
      ? [
          ...days.map((d, i) => `${xOf(i).toFixed(1)},${yOf(d.ensembleP90F).toFixed(1)}`),
          ...[...days].reverse().map((d, idx) => {
            const origIdx = days.length - 1 - idx;
            return `${xOf(origIdx).toFixed(1)},${yOf(d.ensembleP10F).toFixed(1)}`;
          }),
        ].join(' ')
      : '';

  const normalLine = days.map((d, i) => `${xOf(i).toFixed(1)},${yOf(d.normalMeanF).toFixed(1)}`).join(' ');
  const ecmwfLine = days.map((d, i) => `${xOf(i).toFixed(1)},${yOf(d.ecmwfMeanF).toFixed(1)}`).join(' ');
  const gfsLine = days.map((d, i) => `${xOf(i).toFixed(1)},${yOf(d.gfsMeanF).toFixed(1)}`).join(' ');

  const hSummary = weather.horizonSummary;

  return (
    <div className="space-y-6">
      <section className="bg-[#111722] border border-slate-800 rounded-lg p-5">
        <div className="flex flex-wrap items-center justify-between gap-4 pb-4 border-b border-slate-800/80">
          <div>
            <h2 className="text-base font-semibold text-slate-100">
              15-дневный погодный ансамбль GEFS и ECMWF
            </h2>
            <p className="text-xs text-slate-400 mt-0.5">
              {activeLabel} · Калибровка по суточным нормам ERA5 (5 лет) · {hSummary.consensusSignal}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-1 p-1 bg-[#0B0F17] border border-slate-800 rounded-md">
            <button
              type="button"
              onClick={() => setSelectedRegion('national')}
              className={`px-3 py-1.5 text-xs rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                selectedRegion === 'national'
                  ? 'bg-sky-500/20 text-sky-300 font-medium'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              Весь США
            </button>
            {weather.regions.map((r) => (
              <button
                key={r.regionId}
                type="button"
                onClick={() => setSelectedRegion(r.regionId)}
                className={`px-2.5 py-1.5 text-xs rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  selectedRegion === r.regionId
                    ? 'bg-sky-500/20 text-sky-300 font-medium'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {r.regionName.split(' (')[0]}
              </button>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-4 gap-4 py-4 border-b border-slate-800/80">
          <div>
            <div className="text-xs text-slate-400">Дни 1–5: аномалия GWDD</div>
            <div className={`font-mono tabular-nums text-lg font-semibold mt-0.5 ${hSummary.days1to5AnomalyTdd >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
              {hSummary.days1to5AnomalyTdd > 0 ? '+' : ''}{hSummary.days1to5AnomalyTdd} TDD
            </div>
            <div className="text-xs text-slate-500 font-mono tabular-nums">
              {hSummary.days1to5Tdd} против {hSummary.days1to5NormalTdd} нормы
            </div>
          </div>
          <div>
            <div className="text-xs text-slate-400">Дни 6–10: ансамбль GWDD</div>
            <div className={`font-mono tabular-nums text-lg font-semibold mt-0.5 ${hSummary.days6to10AnomalyTdd >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
              {hSummary.days6to10AnomalyTdd > 0 ? '+' : ''}{hSummary.days6to10AnomalyTdd} TDD
            </div>
            <div className="text-xs text-slate-500 font-mono tabular-nums">
              {hSummary.days6to10Tdd} против {hSummary.days6to10NormalTdd} нормы
            </div>
          </div>
          <div>
            <div className="text-xs text-slate-400">Дни 11–15: ансамбль GWDD</div>
            <div className={`font-mono tabular-nums text-lg font-semibold mt-0.5 ${hSummary.days11to15AnomalyTdd >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
              {hSummary.days11to15AnomalyTdd > 0 ? '+' : ''}{hSummary.days11to15AnomalyTdd} TDD
            </div>
            <div className="text-xs text-slate-500 font-mono tabular-nums">
              {hSummary.days11to15Tdd} против {hSummary.days11to15NormalTdd} нормы
            </div>
          </div>
          <div>
            <div className="text-xs text-slate-400">Спред ECMWF − GFS и разброс</div>
            <div className="font-mono tabular-nums text-lg font-semibold text-slate-100 mt-0.5">
              {hSummary.ecmwfVsGfs15DaySpreadF > 0 ? '+' : ''}{hSummary.ecmwfVsGfs15DaySpreadF}°F
            </div>
            <div className="text-xs text-slate-500 font-mono tabular-nums">
              Разброс ±{hSummary.avgEnsembleSpreadF}°F · Ветер {hSummary.avgWindMph} миль/ч
            </div>
          </div>
        </div>

        <div className="mt-4 w-full overflow-x-auto">
          <svg viewBox={`0 0 ${w} ${h}`} className="w-full h-auto min-w-[540px]">
            {[0, 0.25, 0.5, 0.75, 1].map((frac) => {
              const t = minT + (maxT - minT) * frac;
              const y = yOf(t);
              return (
                <g key={frac}>
                  <line x1={padL} y1={y} x2={w - padR} y2={y} stroke="#1E293B" strokeDasharray="3 3" />
                  <text x={4} y={y + 3} fill="#94A3B8" fontSize="10" fontFamily="IBM Plex Mono, monospace">
                    {Math.round(t)}°F
                  </text>
                </g>
              );
            })}

            {days.length >= 11 && (
              <>
                <line x1={xOf(4.5)} y1={padT} x2={xOf(4.5)} y2={h - padB} stroke="#334155" strokeDasharray="4 4" />
                <line x1={xOf(9.5)} y1={padT} x2={xOf(9.5)} y2={h - padB} stroke="#334155" strokeDasharray="4 4" />
              </>
            )}

            {fanPolygon && <polygon points={fanPolygon} fill="#38BDF8" fillOpacity={0.14} />}
            <polyline fill="none" stroke="#94A3B8" strokeWidth="1.4" strokeDasharray="5 4" points={normalLine} />
            <polyline fill="none" stroke="#F59E0B" strokeWidth="1.8" points={gfsLine} />
            <polyline fill="none" stroke="#38BDF8" strokeWidth="2.1" points={ecmwfLine} />

            {days.map((d, i) => (
              <g key={d.date}>
                <circle cx={xOf(i)} cy={yOf(d.ecmwfMeanF)} r="2.6" fill="#38BDF8" />
                {i % 2 === 0 && (
                  <text
                    x={xOf(i)}
                    y={h - 10}
                    textAnchor="middle"
                    fill="#64748B"
                    fontSize="10"
                    fontFamily="IBM Plex Mono, monospace"
                  >
                    {d.date.slice(5)}
                  </text>
                )}
              </g>
            ))}
          </svg>
        </div>

        <div className="mt-2 flex flex-wrap items-center gap-5 text-xs text-slate-400">
          <span className="flex items-center gap-1.5">
            <span className="w-3 h-0.5 bg-sky-400 inline-block" /> ECMWF IFS
          </span>
          <span className="flex items-center gap-1.5">
            <span className="w-3 h-0.5 bg-amber-500 inline-block" /> NOAA GFS
          </span>
          <span className="flex items-center gap-1.5">
            <span className="w-3 h-0.5 border-t border-dashed border-slate-400 inline-block" /> Суточная климатическая норма
          </span>
          <span className="flex items-center gap-1.5">
            <span className="w-3 h-2.5 bg-sky-400/20 border border-sky-400/40 inline-block" /> Диапазон ансамбля P10–P90
          </span>
        </div>
      </section>

      <section className="bg-[#111722] border border-slate-800 rounded-lg p-5">
        <div className="pb-3 border-b border-slate-800/80 flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-semibold text-slate-100">
            Региональная матрица градусо-дней (горизонт 15 дней)
          </h3>
          <span className="text-xs text-slate-400 font-mono">
            База 65°F (18.3°C) · HDD + 0.55×CDD
          </span>
        </div>

        <div className="overflow-x-auto mt-2">
          <table className="w-full text-xs">
            <thead>
              <tr className="border-b border-slate-800 text-slate-400 font-medium">
                <th className="py-2.5 text-left">Регион спроса США</th>
                <th className="py-2.5 text-right">Вес</th>
                <th className="py-2.5 text-right">Дни 1–5 Δ</th>
                <th className="py-2.5 text-right">Дни 6–10 Δ</th>
                <th className="py-2.5 text-right">Дни 11–15 Δ</th>
                <th className="py-2.5 text-right">ECMWF − GFS</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/70 font-mono tabular-nums">
              {weather.regions.map((r) => (
                <tr key={r.regionId} className="hover:bg-slate-800/30">
                  <td className="py-2.5 font-sans text-slate-200">{r.regionName}</td>
                  <td className="py-2.5 text-right text-slate-400">{Math.round(r.demandWeight * 100)}%</td>
                  <td className={`py-2.5 text-right ${r.days1to5GwddAnomaly >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                    {r.days1to5GwddAnomaly > 0 ? '+' : ''}{r.days1to5GwddAnomaly}
                  </td>
                  <td className={`py-2.5 text-right ${r.days6to10GwddAnomaly >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                    {r.days6to10GwddAnomaly > 0 ? '+' : ''}{r.days6to10GwddAnomaly}
                  </td>
                  <td className={`py-2.5 text-right ${r.days11to15GwddAnomaly >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                    {r.days11to15GwddAnomaly > 0 ? '+' : ''}{r.days11to15GwddAnomaly}
                  </td>
                  <td className="py-2.5 text-right text-slate-300">
                    {r.ecmwfVsGfsTempSpreadF > 0 ? '+' : ''}{r.ecmwfVsGfsTempSpreadF}°F
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="mt-6 pt-4 border-t border-slate-800/80 overflow-x-auto">
          <h4 className="text-xs font-semibold text-slate-300 mb-2">
            Суточный консенсус против климатической нормы — {activeRegion ? activeRegion.regionName : 'Сводный индекс США'}
          </h4>
          <table className="w-full text-xs">
            <thead>
              <tr className="border-b border-slate-800 text-slate-400">
                <th className="py-2 text-left">Дата</th>
                <th className="py-2 text-right">Норма (°F)</th>
                <th className="py-2 text-right">GFS Ср.</th>
                <th className="py-2 text-right">ECMWF Ср.</th>
                <th className="py-2 text-right">Анс. P10–P90</th>
                <th className="py-2 text-right">Откл. темп.</th>
                <th className="py-2 text-right">Аномалия TDD</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/60 font-mono tabular-nums">
              {days.map((d) => (
                <tr key={d.date} className="hover:bg-slate-800/30">
                  <td className="py-2 text-slate-300">{d.date} (+{d.dayOffset}д)</td>
                  <td className="py-2 text-right text-slate-400">{d.normalMeanF.toFixed(1)}°F</td>
                  <td className="py-2 text-right text-amber-300">{d.gfsMeanF.toFixed(1)}°F</td>
                  <td className="py-2 text-right text-sky-300">{d.ecmwfMeanF.toFixed(1)}°F</td>
                  <td className="py-2 text-right text-slate-400">{d.ensembleP10F.toFixed(0)}–{d.ensembleP90F.toFixed(0)}°F</td>
                  <td className={`py-2 text-right ${d.anomalyF <= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                    {d.anomalyF > 0 ? '+' : ''}{d.anomalyF.toFixed(1)}°F
                  </td>
                  <td className={`py-2 text-right ${d.tddAnomaly >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                    {d.tddAnomaly > 0 ? '+' : ''}{d.tddAnomaly.toFixed(1)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
