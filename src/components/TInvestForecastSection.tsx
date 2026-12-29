import type { HorizonForecast, TermStructureMetrics, TInvestForecastPayload } from '../../server/types.ts';

interface TInvestForecastSectionProps {
  tinvest: TInvestForecastPayload;
  termStructure: TermStructureMetrics;
  forecasts: {
    scalp: HorizonForecast;
    intraday: HorizonForecast;
    swing: HorizonForecast;
    weather_cycle: HorizonForecast;
  };
}

const STATUS_LABELS: Record<TInvestForecastPayload['status'], string> = {
  live: 'онлайн',
  cached: 'кэш',
  unconfigured: 'не настроен',
  error: 'ошибка',
};

export function TInvestForecastSection({
  tinvest,
  termStructure,
  forecasts,
}: TInvestForecastSectionProps) {
  const active = tinvest.activeContract;
  const rolled = tinvest.rolledFromContract;

  const formatDate = (iso: string) =>
    new Date(iso).toLocaleDateString('ru-RU', {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
    });

  return (
    <section
      aria-label="Экстраполированный прогноз по фьючерсу Т-Инвестиций"
      className="bg-[#111722] border border-slate-800 rounded-lg p-5 sm:p-6"
    >
      <div className="flex flex-wrap items-start justify-between gap-4 pb-4 border-b border-slate-800/80">
        <div>
          <p className="text-xs text-slate-400 font-mono tabular-nums">
            API Т-Инвестиций (MOEX SPBFUT) · Порог авторолловера: {tinvest.rolloverThresholdDays} дн. до экспирации · Статус: {STATUS_LABELS[tinvest.status]}
          </p>
          <h2 className="text-lg font-semibold text-slate-100 mt-1">
            Экстраполированный прогноз на ближайший фьючерс газа в Т-Инвестициях
          </h2>
          <p className="text-xs text-slate-400 mt-0.5">
            {tinvest.statusMessage}
          </p>
        </div>

        {active && active.price != null && (
          <div className="text-right font-mono tabular-nums">
            <div className="text-xs text-slate-400">
              {active.ticker} · Эксп. {formatDate(active.expirationDate)} ({active.daysToExpiration.toFixed(1)} дн.)
            </div>
            <div className="text-2xl font-bold text-slate-50 mt-0.5">
              ${active.price.toFixed(3)}
            </div>
            <div className="text-xs text-slate-500">
              {active.quoteTime
                ? `Котировка ${new Date(active.quoteTime).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit', second: '2-digit' })}`
                : 'Последняя биржевая цена'}
            </div>
          </div>
        )}
      </div>

      {/* Live / Cached T-Investments Connected View */}
      {(tinvest.status === 'live' || tinvest.status === 'cached') && active && active.price != null ? (
        <div className="space-y-6 pt-5">
          {/* Active Contract, 5-Day Rollover & CME Basis Summary Strip */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5 pb-5 border-b border-slate-800/80">
            <div>
              <div className="text-xs text-slate-400">Активный контракт для прогноза</div>
              <div className="font-mono tabular-nums text-base font-semibold text-sky-300 mt-0.5">
                {active.ticker} ({active.name})
              </div>
              <div className="text-xs text-slate-500 font-mono tabular-nums mt-0.5">
                Шаг цены: {active.minPriceIncrement} · Эксп. {formatDate(active.expirationDate)}
              </div>
            </div>

            <div>
              <div className="text-xs text-slate-400">Мониторинг авторолловера (5 дней)</div>
              <div
                className={`text-sm font-semibold mt-0.5 ${
                  rolled ? 'text-amber-300' : 'text-emerald-400'
                }`}
              >
                {rolled
                  ? `Переключение: ${rolled.ticker} → ${active.ticker}`
                  : `Ближний активен (${active.daysToExpiration.toFixed(1)} дн. до эксп.)`}
              </div>
              <div className="text-xs text-slate-500 font-mono tabular-nums mt-0.5">
                {rolled
                  ? `У ${rolled.ticker} осталось ${rolled.daysToExpiration.toFixed(1)} дн. ≤ ${tinvest.rolloverThresholdDays} дн.`
                  : tinvest.nextContract
                    ? `Следующий в очереди: ${tinvest.nextContract.ticker} (${tinvest.nextContract.daysToExpiration.toFixed(1)} дн.)`
                    : 'Автопереключение при ≤ 5.0 дн.'}
              </div>
            </div>

            <div>
              <div className="text-xs text-slate-400">
                Базис к сопоставимому CME ({tinvest.basis.matchedCmeSymbol})
              </div>
              <div className="font-mono tabular-nums text-base font-semibold text-slate-100 mt-0.5">
                {tinvest.basis.basisUsdMmbtu != null
                  ? `${tinvest.basis.basisUsdMmbtu >= 0 ? '+' : ''}$${tinvest.basis.basisUsdMmbtu.toFixed(3)}`
                  : '—'}
              </div>
              <div className="text-xs text-slate-500 font-mono tabular-nums mt-0.5">
                Ориентир CME: {tinvest.basis.matchedCmePrice != null ? `$${tinvest.basis.matchedCmePrice.toFixed(3)}` : '—'}
                {tinvest.basis.basisPercent != null
                  ? ` (${tinvest.basis.basisPercent >= 0 ? '+' : ''}${tinvest.basis.basisPercent}%)`
                  : ''}
              </div>
            </div>

            <div>
              <div className="text-xs text-slate-400">База экстраполяции</div>
              <div className="font-mono tabular-nums text-base font-semibold text-slate-100 mt-0.5">
                ${active.price.toFixed(3)} / MMBtu
              </div>
              <div className="text-xs text-slate-500 mt-0.5">
                Калиброванные доходности и ATR-уровни пересчитаны на {active.ticker}
              </div>
            </div>
          </div>

          {/* 4-Horizon Extrapolated Forecast Table */}
          <div>
            <h3 className="text-sm font-semibold text-slate-100 mb-3">
              Экстраполяция прогноза по горизонтам на {active.ticker}
            </h3>
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b border-slate-800 text-slate-400">
                    <th className="py-2.5 text-left">Горизонт</th>
                    <th className="py-2.5 text-left">Сигнал / Действие</th>
                    <th className="py-2.5 text-right">Вероятность роста</th>
                    <th className="py-2.5 text-right">Ожид. доходность</th>
                    <th className="py-2.5 text-right">Цель ({active.ticker})</th>
                    <th className="py-2.5 text-right">Диапазон</th>
                    <th className="py-2.5 text-right">Stop Loss</th>
                    <th className="py-2.5 text-right">TP1 / TP2</th>
                    <th className="py-2.5 text-right">R:R (TP1)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/70 font-mono tabular-nums">
                  {tinvest.extrapolatedHorizons.map((h) => (
                    <tr
                      key={h.horizonId}
                      className={`hover:bg-slate-800/30 ${!h.isTradeable ? 'opacity-70' : ''}`}
                    >
                      <td className="py-2.5 font-sans font-medium text-slate-200">{h.label}</td>
                      <td
                        className={`py-2.5 font-sans font-medium ${
                          h.signal === 'BULLISH'
                            ? 'text-emerald-400'
                            : h.signal === 'BEARISH'
                              ? 'text-rose-400'
                              : 'text-amber-300'
                        }`}
                      >
                        <div>{h.signalLabel}</div>
                        <div className="text-[11px] font-normal text-slate-400">{h.actionLabel}</div>
                      </td>
                      <td className="py-2.5 text-right text-sky-300">{h.calibratedBullishProb}%</td>
                      <td className={`py-2.5 text-right ${h.expectedReturnPercent >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                        {h.expectedReturnPercent > 0 ? '+' : ''}{h.expectedReturnPercent}%
                      </td>
                      <td className="py-2.5 text-right font-semibold text-slate-100">
                        ${h.targetPrice.toFixed(3)}
                      </td>
                      <td className="py-2.5 text-right text-slate-400">
                        ${h.bandLow.toFixed(3)}–${h.bandHigh.toFixed(3)}
                      </td>
                      <td className="py-2.5 text-right text-rose-400">${h.stopLoss.toFixed(3)}</td>
                      <td className="py-2.5 text-right text-emerald-400">
                        ${h.takeProfit1.toFixed(3)} / ${h.takeProfit2.toFixed(3)}
                      </td>
                      <td className="py-2.5 text-right text-slate-300">{h.riskReward}:1</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {/* MOEX NG Contract Rollover Ladder */}
          {tinvest.contracts.length > 0 && (
            <div className="pt-4 border-t border-slate-800/80">
              <h3 className="text-sm font-semibold text-slate-100 mb-3">
                Лестница контрактов природного газа MOEX в Т-Инвестициях
              </h3>
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="border-b border-slate-800 text-slate-400">
                      <th className="py-2 text-left">Тикер</th>
                      <th className="py-2 text-left">Наименование контракта</th>
                      <th className="py-2 text-right">Дата экспирации</th>
                      <th className="py-2 text-right">Осталось дней</th>
                      <th className="py-2 text-right">Последняя цена</th>
                      <th className="py-2 text-right">Статус ролловера</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/60 font-mono tabular-nums">
                    {tinvest.contracts.map((c) => (
                      <tr key={c.uid || c.ticker} className="hover:bg-slate-800/30">
                        <td className="py-2 font-semibold text-slate-100">{c.ticker}</td>
                        <td className="py-2 font-sans text-slate-300">{c.name}</td>
                        <td className="py-2 text-right text-slate-400">{formatDate(c.expirationDate)}</td>
                        <td className={`py-2 text-right ${c.isRolledOut ? 'text-amber-300' : 'text-slate-300'}`}>
                          {c.daysToExpiration.toFixed(1)} дн.
                        </td>
                        <td className="py-2 text-right text-slate-100">
                          {c.price != null ? `$${c.price.toFixed(3)}` : '—'}
                        </td>
                        <td
                          className={`py-2 text-right font-sans ${
                            c.isActiveTarget
                              ? 'text-sky-300 font-medium'
                              : c.isRolledOut
                                ? 'text-amber-300'
                                : 'text-slate-400'
                          }`}
                        >
                          {c.isActiveTarget
                            ? 'Активная цель прогноза'
                            : c.isRolledOut
                              ? `Пропущен (≤ ${tinvest.rolloverThresholdDays} дн. ролловер)`
                              : 'В очереди'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      ) : (
        /* Unconfigured / Error State — Honest, No Mock Prices, Shows Ready CME Curve Reference */
        <div className="pt-5 space-y-5">
          <div className="border border-slate-800 bg-[#0D121C] rounded-md p-4 text-xs text-slate-300 leading-relaxed">
            <div className="font-semibold text-slate-100 mb-1">
              {tinvest.status === 'unconfigured'
                ? 'Требуется токен API Т-Инвестиций для живых котировок MOEX'
                : 'Уведомление о подключении к API Т-Инвестиций'}
            </div>
            <p className="text-slate-400">
              {tinvest.statusMessage} Когда токен <code className="font-mono text-sky-300">TINVEST_API_TOKEN</code> задан в секретах сервера, терминал автоматически получает фьючерсы газа MOEX <code className="font-mono text-slate-200">SPBFUT</code>, переключается на следующий контракт за 5 дней до экспирации, рассчитывает базис к CME и экстраполирует все 4 горизонта прогноза на живую котировку Т-Инвестиций.
            </p>
          </div>

          <div>
            <div className="flex items-center justify-between mb-2">
              <h3 className="text-xs font-semibold text-slate-300">
                Готовый профиль экстраполяции (ориентир по ближнему месяцу CME {termStructure.frontMonth.label})
              </h3>
              <span className="text-xs font-mono tabular-nums text-slate-400">
                Базовая цена ${termStructure.frontMonth.price.toFixed(3)}
              </span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b border-slate-800 text-slate-400">
                    <th className="py-2 text-left">Горизонт</th>
                    <th className="py-2 text-left">Сигнал</th>
                    <th className="py-2 text-right">Калибр. вер.</th>
                    <th className="py-2 text-right">Экстрапол. доходн.</th>
                    <th className="py-2 text-right">Прогнозная цель</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/60 font-mono tabular-nums">
                  {[forecasts.scalp, forecasts.intraday, forecasts.swing, forecasts.weather_cycle].map((h) => (
                    <tr key={h.horizonId}>
                      <td className="py-2 font-sans text-slate-200">{h.label}</td>
                      <td
                        className={`py-2 font-sans font-medium ${
                          h.signal === 'BULLISH'
                            ? 'text-emerald-400'
                            : h.signal === 'BEARISH'
                              ? 'text-rose-400'
                              : 'text-amber-300'
                        }`}
                      >
                        {h.signalLabel}
                      </td>
                      <td className="py-2 text-right text-sky-300">{h.calibratedBullishProb}%</td>
                      <td className={`py-2 text-right ${h.expectedReturnPercent >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                        {h.expectedReturnPercent > 0 ? '+' : ''}{h.expectedReturnPercent}%
                      </td>
                      <td className="py-2 text-right text-slate-200">
                        ${(termStructure.frontMonth.price * (1 + h.expectedReturnPercent / 100)).toFixed(3)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
