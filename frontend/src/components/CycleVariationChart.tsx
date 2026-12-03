import React, { useMemo, useState } from 'react'
import type { RevisionCycleItem } from './RevisionCyclesPanel'
import { cycleStatusLabel } from './utils'
import { formatItCurrency, formatItPercent } from '../utils/formatters'

interface CycleVariationChartProps {
  cycles: RevisionCycleItem[]
  thresholdPercent?: number | null
  selectedCycleId: string
  onSelectCycle: (cycle: RevisionCycleItem) => void | Promise<void>
}

const SVG_W = 760
const SVG_H = 270
const PAD = { top: 24, right: 24, bottom: 42, left: 56 }
const PLOT_W = SVG_W - PAD.left - PAD.right
const PLOT_H = SVG_H - PAD.top - PAD.bottom

function formatMonthLabel(period: string): string {
  const m = (period || '').match(/^(\d{4})-(\d{2})/)
  if (!m) return period || '—'
  return `${m[2]}/${m[1].slice(2)}`
}

function formatFullMonth(period: string): string {
  const m = (period || '').match(/^(\d{4})-(\d{2})/)
  if (!m) return period || '—'
  return `${m[2]}/${m[1]}`
}

export default function CycleVariationChart({
  cycles,
  thresholdPercent,
  selectedCycleId,
  onSelectCycle,
}: CycleVariationChartProps) {
  const [hoveredId, setHoveredId] = useState<string | null>(null)

  const threshold = typeof thresholdPercent === 'number' && thresholdPercent > 0 ? thresholdPercent : 5

  const pointsData = useMemo(() => {
    return [...cycles]
      .filter((c): c is RevisionCycleItem & { variation_percent: number } => c.variation_percent != null)
      .sort((a, b) => a.sequence_no - b.sequence_no)
  }, [cycles])

  const hasNegative = useMemo(
    () => pointsData.some(c => c.variation_percent < 0),
    [pointsData],
  )

  const { yMin, yMax, ticks } = useMemo(() => {
    const vals = pointsData.map(c => c.variation_percent)
    const rawMin = Math.min(0, ...vals, hasNegative ? -threshold : 0)
    const rawMax = Math.max(0, ...vals, threshold)
    const span = Math.max(rawMax - rawMin, 1)
    const min = rawMin < 0 ? rawMin - span * 0.14 : 0
    const max = rawMax + span * 0.16
    const stepCount = 4
    const t: number[] = []
    for (let i = 0; i <= stepCount; i++) {
      t.push(min + ((max - min) * i) / stepCount)
    }
    return { yMin: min, yMax: max, ticks: t }
  }, [pointsData, threshold, hasNegative])

  const xForIndex = (idx: number): number => {
    if (pointsData.length <= 1) return PAD.left + PLOT_W / 2
    return PAD.left + (idx / (pointsData.length - 1)) * PLOT_W
  }

  const yForValue = (val: number): number => {
    if (yMax === yMin) return PAD.top + PLOT_H / 2
    return PAD.top + ((yMax - val) / (yMax - yMin)) * PLOT_H
  }

  const summary = useMemo(() => {
    if (pointsData.length === 0) return null
    let peak = pointsData[0]
    let exceededCount = 0
    for (const c of pointsData) {
      if (Math.abs(c.variation_percent) > Math.abs(peak.variation_percent)) {
        peak = c
      }
      if (Math.abs(c.variation_percent) > threshold) {
        exceededCount += 1
      }
    }
    const latest = pointsData[pointsData.length - 1]
    const absLatest = Math.abs(latest.variation_percent)
    const remainingMargin = threshold - absLatest
    let trendLabel = 'Stabile entro soglia'
    let trendColor = 'var(--color-text-success)'
    if (exceededCount > 0) {
      trendLabel = `Soglia superata in ${exceededCount} cicl${exceededCount === 1 ? 'o' : 'i'}`
      trendColor = 'var(--color-text-error)'
    } else if (absLatest >= threshold * 0.8) {
      trendLabel = 'Attenzione: in avvicinamento alla soglia'
      trendColor = 'var(--color-text-warning)'
    } else if (pointsData.length >= 3) {
      const prev = pointsData[pointsData.length - 2].variation_percent
      if (Math.abs(latest.variation_percent) > Math.abs(prev) + 0.15) {
        trendLabel = 'In crescita entro soglia'
        trendColor = 'var(--color-text-info)'
      }
    }
    return { peak, latest, remainingMargin, exceededCount, trendLabel, trendColor }
  }, [pointsData, threshold])

  if (pointsData.length < 2) return null

  const yZero = yForValue(0)
  const yThreshPos = yForValue(threshold)
  const yWarnPos = yForValue(threshold * 0.8)
  const yThreshNeg = hasNegative ? yForValue(-threshold) : null
  const yWarnNeg = hasNegative ? yForValue(-threshold * 0.8) : null

  const linePath = pointsData
    .map((c, i) => `${i === 0 ? 'M' : 'L'} ${xForIndex(i).toFixed(1)} ${yForValue(c.variation_percent).toFixed(1)}`)
    .join(' ')

  const areaPath = `${linePath} L ${xForIndex(pointsData.length - 1).toFixed(1)} ${yZero.toFixed(1)} L ${xForIndex(0).toFixed(1)} ${yZero.toFixed(1)} Z`

  const xLabelStep = Math.max(1, Math.ceil(pointsData.length / 8))
  const hoveredIdx = hoveredId ? pointsData.findIndex(c => c.id === hoveredId) : -1
  const hoveredCycle = hoveredIdx >= 0 ? pointsData[hoveredIdx] : null

  const pointColor = (val: number): string => {
    const absVal = Math.abs(val)
    if (absVal > threshold) return '#dc2626'
    if (absVal >= threshold * 0.8) return '#d97706'
    return '#2563eb'
  }

  return (
    <div
      style={{
        background: 'var(--color-bg-card)',
        borderRadius: 8,
        border: '1px solid var(--color-border-light)',
        padding: 14,
      }}
    >
      {summary && (
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            flexWrap: 'wrap',
            gap: 10,
            marginBottom: 10,
            fontSize: 12,
          }}
        >
          <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap' }}>
            <span>
              Picco:{' '}
              <strong>
                {formatItPercent(summary.peak.variation_percent, { decimals: 2, signed: true })}
              </strong>{' '}
              <span style={{ color: 'var(--color-text-muted)' }}>
                ({formatFullMonth(summary.peak.comparison_period)})
              </span>
            </span>
            <span>
              Margine residuo:{' '}
              <strong style={{ color: summary.remainingMargin < 0 ? 'var(--color-text-error)' : 'var(--color-text-primary)' }}>
                {summary.remainingMargin >= 0
                  ? `${formatItPercent(summary.remainingMargin, { decimals: 2 })} alla soglia`
                  : `${formatItPercent(Math.abs(summary.remainingMargin), { decimals: 2 })} oltre soglia`}
              </strong>
            </span>
          </div>
          <span
            style={{
              padding: '2px 10px',
              borderRadius: 999,
              fontSize: 11,
              fontWeight: 700,
              background: 'var(--color-bg-offset)',
              color: summary.trendColor,
            }}
          >
            {summary.trendLabel}
          </span>
        </div>
      )}

      <div style={{ position: 'relative', width: '100%' }}>
        <svg
          viewBox={`0 0 ${SVG_W} ${SVG_H}`}
          style={{ width: '100%', height: 'auto', display: 'block', overflow: 'visible' }}
          role="img"
          aria-label="Grafico andamento variazioni percentuali dei cicli mensili"
        >
          {/* Fascia attenzione (+80% .. +100% soglia) */}
          <rect
            x={PAD.left}
            y={Math.min(yThreshPos, yWarnPos)}
            width={PLOT_W}
            height={Math.abs(yWarnPos - yThreshPos)}
            fill="rgba(245, 158, 11, 0.08)"
          />
          {/* Zona sforamento sopra +soglia */}
          {yThreshPos > PAD.top && (
            <rect
              x={PAD.left}
              y={PAD.top}
              width={PLOT_W}
              height={yThreshPos - PAD.top}
              fill="rgba(239, 68, 68, 0.07)"
            />
          )}

          {/* Fascia attenzione e sforamento negative se presenti valori negativi */}
          {hasNegative && yThreshNeg != null && yWarnNeg != null && (
            <>
              <rect
                x={PAD.left}
                y={Math.min(yWarnNeg, yThreshNeg)}
                width={PLOT_W}
                height={Math.abs(yThreshNeg - yWarnNeg)}
                fill="rgba(245, 158, 11, 0.08)"
              />
              {yThreshNeg < PAD.top + PLOT_H && (
                <rect
                  x={PAD.left}
                  y={yThreshNeg}
                  width={PLOT_W}
                  height={PAD.top + PLOT_H - yThreshNeg}
                  fill="rgba(239, 68, 68, 0.07)"
                />
              )}
            </>
          )}

          {/* Griglia orizzontale e label asse Y */}
          {ticks.map((t, i) => {
            const y = yForValue(t)
            return (
              <g key={i}>
                <line
                  x1={PAD.left}
                  y1={y}
                  x2={PAD.left + PLOT_W}
                  y2={y}
                  stroke="var(--color-border-lighter)"
                  strokeWidth={1}
                />
                <text
                  x={PAD.left - 8}
                  y={y + 4}
                  textAnchor="end"
                  fontSize={11}
                  fill="var(--color-text-muted)"
                >
                  {formatItPercent(t, { decimals: 1 })}
                </text>
              </g>
            )
          })}

          {/* Linea base 0% */}
          <line
            x1={PAD.left}
            y1={yZero}
            x2={PAD.left + PLOT_W}
            y2={yZero}
            stroke="var(--color-border)"
            strokeWidth={1.2}
          />

          {/* Tetto di superamento +soglia */}
          <line
            x1={PAD.left}
            y1={yThreshPos}
            x2={PAD.left + PLOT_W}
            y2={yThreshPos}
            stroke="#dc2626"
            strokeWidth={1.6}
            strokeDasharray="6 4"
          />
          <g transform={`translate(${PAD.left + PLOT_W - 4}, ${yThreshPos - 6})`}>
            <text textAnchor="end" fontSize={11} fontWeight={700} fill="#dc2626">
              Tetto +{formatItPercent(threshold, { maxDecimals: 2 })}
            </text>
          </g>

          {/* Tetto negativo -soglia */}
          {hasNegative && yThreshNeg != null && (
            <>
              <line
                x1={PAD.left}
                y1={yThreshNeg}
                x2={PAD.left + PLOT_W}
                y2={yThreshNeg}
                stroke="#dc2626"
                strokeWidth={1.4}
                strokeDasharray="6 4"
              />
              <g transform={`translate(${PAD.left + PLOT_W - 4}, ${yThreshNeg + 13})`}>
                <text textAnchor="end" fontSize={11} fontWeight={700} fill="#dc2626">
                  Tetto −{formatItPercent(threshold, { maxDecimals: 2 })}
                </text>
              </g>
            </>
          )}

          {/* Area e curva */}
          <path d={areaPath} fill="rgba(37, 99, 235, 0.10)" />
          <path d={linePath} fill="none" stroke="#2563eb" strokeWidth={2.4} strokeLinejoin="round" strokeLinecap="round" />

          {/* Label asse X */}
          {pointsData.map((c, i) => {
            if (i % xLabelStep !== 0 && i !== pointsData.length - 1) return null
            const x = xForIndex(i)
            return (
              <text
                key={`xl-${c.id}`}
                x={x}
                y={PAD.top + PLOT_H + 20}
                textAnchor="middle"
                fontSize={10.5}
                fill="var(--color-text-muted)"
              >
                {formatMonthLabel(c.comparison_period)}
              </text>
            )
          })}

          {/* Punti cliccabili */}
          {pointsData.map((c, i) => {
            const cx = xForIndex(i)
            const cy = yForValue(c.variation_percent)
            const isSelected = c.id === selectedCycleId
            const isHovered = c.id === hoveredId
            const color = pointColor(c.variation_percent)
            return (
              <g
                key={c.id}
                role="button"
                tabIndex={0}
                aria-label={`Apri ciclo #${c.sequence_no} (${formatFullMonth(c.comparison_period)})`}
                style={{ cursor: 'pointer' }}
                onMouseEnter={() => setHoveredId(c.id)}
                onMouseLeave={() => setHoveredId(null)}
                onClick={() => void onSelectCycle(c)}
                onKeyDown={e => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault()
                    void onSelectCycle(c)
                  }
                }}
              >
                {isSelected && (
                  <circle cx={cx} cy={cy} r={8.5} fill="none" stroke={color} strokeWidth={2} opacity={0.45} />
                )}
                <circle
                  cx={cx}
                  cy={cy}
                  r={isHovered || isSelected ? 5.5 : 4}
                  fill={color}
                  stroke="var(--color-bg-card)"
                  strokeWidth={1.8}
                />
                {/* Hit area invisibile più ampia per facilitare hover/click */}
                <circle cx={cx} cy={cy} r={12} fill="transparent" />
              </g>
            )
          })}
        </svg>

        {hoveredCycle && hoveredIdx >= 0 && (
          <div
            style={{
              position: 'absolute',
              top: 8,
              left: `${Math.min(Math.max((xForIndex(hoveredIdx) / SVG_W) * 100, 14), 76)}%`,
              transform: 'translateX(-50%)',
              pointerEvents: 'none',
              background: 'var(--color-bg-card)',
              border: '1px solid var(--color-border)',
              borderRadius: 8,
              padding: '8px 10px',
              boxShadow: '0 4px 14px var(--color-shadow)',
              fontSize: 11.5,
              zIndex: 10,
              minWidth: 175,
            }}
          >
            <div style={{ fontWeight: 700, marginBottom: 3 }}>
              Ciclo #{hoveredCycle.sequence_no} — {formatFullMonth(hoveredCycle.comparison_period)}
            </div>
            <div>
              Variazione:{' '}
              <strong style={{ color: pointColor(hoveredCycle.variation_percent) }}>
                {formatItPercent(hoveredCycle.variation_percent, { decimals: 2, signed: true })}
              </strong>
            </div>
            <div style={{ color: 'var(--color-text-muted)' }}>
              {Math.abs(hoveredCycle.variation_percent) > threshold
                ? `Oltre soglia di ${formatItPercent(Math.abs(hoveredCycle.variation_percent) - threshold, { decimals: 2 })}`
                : `Margine: ${formatItPercent(threshold - Math.abs(hoveredCycle.variation_percent), { decimals: 2 })}`}
            </div>
            {hoveredCycle.revision_amount != null && (
              <div>Revisione: <strong>{formatItCurrency(hoveredCycle.revision_amount, { signed: true })}</strong></div>
            )}
            <div style={{ fontSize: 10.5, color: 'var(--color-text-light)', marginTop: 2 }}>
              {cycleStatusLabel(hoveredCycle.status)} · Clicca per aprire nel report
            </div>
          </div>
        )}
      </div>

      {/* Legenda compatta */}
      <div
        style={{
          display: 'flex',
          gap: 14,
          flexWrap: 'wrap',
          alignItems: 'center',
          marginTop: 8,
          fontSize: 11,
          color: 'var(--color-text-muted)',
        }}
      >
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
          <span style={{ width: 9, height: 9, borderRadius: 999, background: '#2563eb' }} /> Entro soglia
        </span>
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
          <span style={{ width: 9, height: 9, borderRadius: 999, background: '#d97706' }} /> Fascia attenzione (≥ 80% soglia)
        </span>
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
          <span style={{ width: 9, height: 9, borderRadius: 999, background: '#dc2626' }} /> Soglia superata
        </span>
        <span style={{ marginLeft: 'auto', fontStyle: 'italic' }}>
          Clicca un punto per aggiornare il report sul ciclo
        </span>
      </div>
    </div>
  )
}
