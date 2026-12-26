import React, { useEffect, useRef, useState } from 'react';
import { useFinance } from '../context/FinanceContext';
import { useT } from '../i18n/translations';
import { formatDay, formatMoney, formatWhole, round2 } from '../utils/format';
import type { Forecast } from '../utils/forecast';

const HEIGHT = 256;
/** At the bottom there is room for the days and, above them, for the label of a lowest point on the last line. */
const PAD = { top: 26, right: 16, bottom: 42, left: 72 };

/** Round steps that give about four lines from `min` to `max`. There are at least two, also when both are the same. */
export function getTicks(min: number, max: number): number[] {
  const rough = Math.max(0.01, (max - min) / 4 || 1); // a step below a cent would repeat the same value
  const power = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 2, 5, 10].map((n) => n * power).find((n) => n >= rough)!;
  const ticks = [round2(Math.floor(min / step) * step)];
  while (ticks.length < 2 || ticks[ticks.length - 1] < max) ticks.push(round2(ticks[ticks.length - 1] + step));
  return ticks;
}

/**
 * The money left day by day. With `before`, that forecast is the dashed line to compare with. The same numbers are in
 * the lists next to the chart, so nothing is only in the tooltip.
 */
export const ForecastChart: React.FC<{ forecast: Forecast; before?: Forecast; label: string }> = ({
  forecast,
  before,
  label,
}) => {
  const { data } = useFinance();
  const lang = data.settings.language;
  const t = useT(lang);
  const boxRef = useRef<HTMLDivElement | null>(null);
  const [width, setWidth] = useState(640);
  const [active, setActive] = useState<number | null>(null);

  useEffect(() => {
    const observer = new ResizeObserver(([entry]) => setWidth(Math.max(200, entry.contentRect.width)));
    observer.observe(boxRef.current!);
    return () => observer.disconnect();
  }, []);
  // A finger that lifts leaves the chart too, so the day it chose stays until a tap somewhere else
  const isActive = active !== null;
  useEffect(() => {
    if (!isActive) return;
    const onPointerDown = (e: PointerEvent) => {
      if (!boxRef.current?.contains(e.target as Node)) setActive(null);
    };
    document.addEventListener('pointerdown', onPointerDown);
    return () => document.removeEventListener('pointerdown', onPointerDown);
  }, [isActive]);

  const { points } = forecast;
  const values = [...points, ...(before?.points ?? [])].map((p) => p.balance);
  const ticks = getTicks(Math.min(0, ...values), Math.max(0, ...values));
  const [low, high] = [ticks[0], ticks[ticks.length - 1]];
  const last = points.length - 1;
  const x = (i: number) => PAD.left + (i / Math.max(1, last)) * (width - PAD.left - PAD.right);
  const y = (value: number) => PAD.top + ((high - value) / (high - low || 1)) * (HEIGHT - PAD.top - PAD.bottom);
  // The balance holds until the next change, so the line has steps
  const toPath = (rows: Forecast['points']) =>
    rows.map((p, i) => (i ? `H${x(i).toFixed(1)}V${y(p.balance).toFixed(1)}` : `M${x(0)},${y(p.balance)}`)).join('');

  const money = (value: number) => formatMoney(value, data.settings.mainCurrency, data.settings.subCurrencies);
  const lowIndex = points.findIndex((p) => p.day === forecast.lowest.day);
  const dayTicks = (width < 320 ? [0, 0.5, 1] : [0, 0.25, 0.5, 0.75, 1]).map((part) => Math.round(part * last));

  // An older index can be past the end after a change of the range
  const index = active === null ? null : Math.min(active, last);
  const activeEvents = index === null ? [] : forecast.events.filter((e) => e.day === points[index].day && e.cash);

  const showDay = (e: React.PointerEvent<SVGSVGElement>) => {
    const left = e.currentTarget.getBoundingClientRect().left;
    const part = (e.clientX - left - PAD.left) / (width - PAD.left - PAD.right);
    setActive(Math.max(0, Math.min(last, Math.round(part * last))));
  };
  const onKeyDown = (e: React.KeyboardEvent) => {
    const step = { ArrowLeft: -1, ArrowRight: 1, PageUp: -7, PageDown: 7 }[e.key];
    if (!step) return;
    e.preventDefault();
    setActive((i) => Math.max(0, Math.min(last, (i ?? lowIndex) + step)));
  };

  return (
    <div ref={boxRef} className="relative">
      {before && (
        <div className="flex gap-4 text-xs text-secondary mb-1">
          <span className="flex items-center gap-1.5">
            <svg width="18" height="4" aria-hidden="true">
              <line x1="0" x2="18" y1="2" y2="2" stroke="var(--accent-income)" strokeWidth="2" />
            </svg>
            {t('planWithPurchase')}
          </span>
          <span className="flex items-center gap-1.5">
            <svg width="18" height="4" aria-hidden="true">
              <line x1="0" x2="18" y1="2" y2="2" stroke="var(--text-muted)" strokeWidth="2" strokeDasharray="4 3" />
            </svg>
            {t('planWithout')}
          </span>
        </div>
      )}
      <svg
        width={width}
        height={HEIGHT}
        role="img"
        aria-label={`${label}. ${t('planLowest')}: ${money(forecast.lowest.balance)}, ${formatDay(forecast.lowest.day, lang, true)}`}
        tabIndex={0}
        onPointerDown={showDay}
        onPointerMove={showDay}
        onPointerLeave={(e) => e.pointerType === 'mouse' && setActive(null)}
        onPointerCancel={() => setActive(null)} // the finger scrolls the page
        onBlur={() => setActive(null)}
        onKeyDown={onKeyDown}
        className="block outline-none focus-visible:outline-2 focus-visible:outline-income rounded-lg touch-pan-y"
      >
        {ticks.map((tick) => (
          <g key={tick}>
            <line
              x1={PAD.left}
              x2={width - PAD.right}
              y1={y(tick)}
              y2={y(tick)}
              stroke={tick === 0 ? 'var(--text-muted)' : 'var(--border-subtle)'}
            />
            <text x={PAD.left - 8} y={y(tick) + 4} textAnchor="end" className="text-[11px] fill-ink-muted">
              {formatWhole(tick)}
            </text>
          </g>
        ))}
        {dayTicks.map((i, n) => (
          <text
            key={n}
            x={x(i)}
            y={HEIGHT - 8}
            textAnchor={n === 0 ? 'start' : n === dayTicks.length - 1 ? 'end' : 'middle'}
            className="text-[11px] fill-ink-muted"
          >
            {formatDay(points[i].day, lang)}
          </text>
        ))}
        {before && (
          <path d={toPath(before.points)} fill="none" stroke="var(--text-muted)" strokeWidth={2} strokeDasharray="4 3" />
        )}
        <path d={toPath(points)} fill="none" stroke="var(--accent-income)" strokeWidth={2} strokeLinejoin="round" />
        <circle
          cx={x(lowIndex)}
          cy={y(forecast.lowest.balance)}
          r={5}
          fill="var(--accent-income)"
          stroke="var(--bg-surface)"
          strokeWidth={2}
        />
        {/* Below its point, because the line is never below the lowest one */}
        {index === null && (
          <text
            x={x(lowIndex)}
            y={y(forecast.lowest.balance) + 18}
            textAnchor={lowIndex > last * 0.8 ? 'end' : lowIndex < last * 0.2 ? 'start' : 'middle'}
            className="text-[11px] font-semibold fill-ink"
            stroke="var(--bg-surface)"
            strokeWidth={3}
            paintOrder="stroke"
          >
            {money(forecast.lowest.balance)}
          </text>
        )}
        {index !== null && (
          <>
            <line x1={x(index)} x2={x(index)} y1={PAD.top} y2={HEIGHT - PAD.bottom} stroke="var(--border-strong)" />
            <circle
              cx={x(index)}
              cy={y(points[index].balance)}
              r={5}
              fill="var(--accent-income)"
              stroke="var(--bg-surface)"
              strokeWidth={2}
            />
          </>
        )}
      </svg>
      {index !== null && (
        <div
          role="status"
          style={x(index) > width / 2 ? { right: width - x(index) + 10 } : { left: x(index) + 10 }}
          className="absolute top-6 z-10 max-w-64 pointer-events-none elevated-bg border border-line-strong rounded-xl px-3 py-2 text-xs shadow-lg"
        >
          <div className="text-muted">{formatDay(points[index].day, lang, true)}</div>
          <div className="text-sm font-bold">{money(points[index].balance)}</div>
          {before && (
            <div className="text-secondary">
              {t('planWithout')}: {money(before.points[index].balance)}
            </div>
          )}
          {activeEvents.slice(0, 5).map((event) => (
            <div key={event.id} className="flex justify-between gap-3 mt-0.5">
              <span className="truncate text-secondary">{event.label || t('transaction')}</span>
              <span className="shrink-0">{money(event.cash)}</span>
            </div>
          ))}
          {activeEvents.length > 5 && <div className="text-muted">+{activeEvents.length - 5}</div>}
        </div>
      )}
    </div>
  );
};
