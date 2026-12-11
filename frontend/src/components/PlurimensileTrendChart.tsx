import React, { useMemo, useState } from 'react'
import { formatItNumber, formatItPercent } from '../utils/formatters'

export interface PlurimensilePoint {
  period: string
  raw_value?: number | null
  homogenized_value?: number | null
  normalized_value: number
  delta_percent: number
}

interface PlurimensileTrendChartProps {
  seriesId?: string
  points: PlurimensilePoint[]
  meanNormalizedValue: number
  thresholdPercent?: number | null
}

const SVG_W = 760
const SVG_H = 230
const PAD = { top: 24, right: 24, bottom: 38, left: 56 }
const PLOT_W = SVG_W - PAD.left - PAD.right
const PLOT_H = SVG_H - PAD.top - PAD.bottom

function formatMonthShort(period: string): string {
  const m = (period || '').match(/^(\d{4})-(\d{2})/)
  if (!m) return period || '—'
  return `${m[2]}/${m[1].slice(2)}`
}

function formatMonthFull(period: string): string {
  const m = (period || '').match(/^(\d{4})-(\d{2})/)
  if (!m) return period || '—'
  return `${m[2]}/${m[1]}`
}

export default function PlurimensileTrendChart({
  seriesId,
  points,
  meanNormalizedValue,
  thresholdPercent,
}: PlurimensileTrendChartProps) {
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null)

  const threshold = typeof thresholdPercent === 'number' && thresholdPercent > 0 ? thresholdPercent : null
  const hasNegative = useMemo(
    () => meanNormalizedValue < 100 || points.some(p => p.normalized_value < 100),
    [points, meanNormalizedValue],
  )
  const upperThresh = threshold != null ? 100 + threshold : null
  const lowerThresh = threshold != null && hasNegative ? 100 - threshold : null

  const { yMin, yMax, ticks } = useMemo(() => {
    const vals = points.map(p => p.normalized_value)
    const minCandidates = [100, meanNormalizedValue, ...vals]
    const maxCandidates = [100, meanNormalizedValue, ...vals]
    if (upperThresh != null) maxCandidates.push(upperThresh)
    if (lowerThresh != null) minCandidates.push(lowerThresh)
    const rawMin = Math.min(...minCandidates)
    const rawMax = Math.max(...maxCandidates)
    const span = Math.max(rawMax - rawMin, 1)
    const min = rawMin - span * 0.14
    const max = rawMax + span * 0.18
    const stepCount = 4
    const t: number[] = []
    for (let i = 0; i <= stepCount; i++) {
      t.push(min + ((max - min) * i) / stepCount)
    }
    return { yMin: min, yMax: max, ticks: t }
  }, [points, meanNormalizedValue, upperThresh, lowerThresh])

  if (!points || points.length < 2) return null

  const xForIndex = (idx: number): number => {
    if (points.length <= 1) return PAD.left + PLOT_W / 2
    return PAD.left + (idx / (points.length - 1)) * PLOT_W
  }

  const yForValue = (val: number): number => {
    if (yMax === yMin) return PAD.top + PLOT_H / 2
    return PAD.top + ((yMax - val) / (yMax - yMin)) * PLOT_H
  }

  const yBase100 = yForValue(100)
  const yMean = yForValue(meanNormalizedValue)
  const yUpperThresh = upperThresh != null ? yForValue(upperThresh) : null
  const yLowerThresh = lowerThresh != null ? yForValue(lowerThresh) : null

  const linePath = points
    .map((p, i) => `${i === 0 ? 'M' : 'L'} ${xForIndex(i).toFixed(1)} ${yForValue(p.normalized_value).toFixed(1)}`)
    .join(' ')

  const hovered = hoveredIdx != null ? points[hoveredIdx] : null
  const labelEvery = points.length > 14 ? Math.ceil(points.length / 10) : 1

  return (
    <div
      style={{
        marginBottom: 12,
        padding: '12px 14px',
        borderRadius: 8,
        border: '1px solid var(--color-border-light)',
        background: 'var(--color-bg-card)',
      }}
    >
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10, marginBottom: 8 }}>
        <div style={{ fontSize: 12, fontWeight: 600, color: 'var(--color-text-secondary)' }}>
          Andamento indice normalizzato (Base 100) vs Media periodo{seriesId ? ` — ${seriesId}` : ''}
        </div>
        <div style={{ display: 'flex', gap: 14, alignItems: 'center', fontSize: 11, color: 'var(--color-text-muted)' }}>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
            <span style={{ width: 14, height: 2, background: 'var(--color-primary)', display: 'inline-block' }} />
            Indice mensile (Base 100)
          </span>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
            <span style={{ width: 14, height: 0, borderTop: '2px dashed #d97706', display: 'inline-block' }} />
            Media periodo: <strong style={{ color: '#d97706' }}>{formatItNumber(meanNormalizedValue, { decimals: 4 })}</strong>
          </span>
          {threshold != null && (
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
              <span style={{ width: 14, height: 0, borderTop: '2px dashed #dc2626', display: 'inline-block' }} />
              Soglia: <strong style={{ color: '#dc2626' }}>{formatItPercent(threshold, { maxDecimals: 2 })}</strong>
            </span>
          )}
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
            <span style={{ width: 14, height: 0, borderTop: '1px dashed var(--color-text-muted)', display: 'inline-block' }} />
            Base 100
          </span>
        </div>
      </div>

      <div style={{ position: 'relative', width: '100%' }}>
        <svg
          viewBox={`0 0 ${SVG_W} ${SVG_H}`}
          style={{ width: '100%', height: 'auto', display: 'block', overflow: 'visible' }}
          role="img"
          aria-label="Grafico andamento indice base 100 e media del periodo"
        >
          {/* Griglia orizzontale Y */}
          {ticks.map((t, i) => {
            const y = yForValue(t)
            return (
              <g key={i}>
                <line
                  x1={PAD.left}
                  y1={y}
                  x2={SVG_W - PAD.right}
                  y2={y}
                  stroke="var(--color-border-lighter)"
                  strokeWidth={1}
                />
                <text
                  x={PAD.left - 8}
                  y={y + 3}
                  textAnchor="end"
                  fontSize={10}
                  fill="var(--color-text-muted)"
                >
                  {formatItNumber(t, { decimals: 1 })}
                </text>
              </g>
            )
          })}

          {/* Linea Base 100 */}
          <line
            x1={PAD.left}
            y1={yBase100}
            x2={SVG_W - PAD.right}
            y2={yBase100}
            stroke="var(--color-text-muted)"
            strokeWidth={1}
            strokeDasharray="4 4"
            opacity={0.7}
          />

          {/* Linee Soglia di attivazione (+threshold% / -threshold%) */}
          {yUpperThresh != null && upperThresh != null && threshold != null && (
            <g>
              <line
                x1={PAD.left}
                y1={yUpperThresh}
                x2={SVG_W - PAD.right}
                y2={yUpperThresh}
                stroke="#dc2626"
                strokeWidth={1.6}
                strokeDasharray="5 4"
              />
              <text
                x={PAD.left + 4}
                y={yUpperThresh - 5}
                textAnchor="start"
                fontSize={10}
                fontWeight={700}
                fill="#dc2626"
              >
                Soglia +{formatItPercent(threshold, { maxDecimals: 2 })} ({formatItNumber(upperThresh, { decimals: 2 })})
              </text>
            </g>
          )}
          {yLowerThresh != null && lowerThresh != null && threshold != null && (
            <g>
              <line
                x1={PAD.left}
                y1={yLowerThresh}
                x2={SVG_W - PAD.right}
                y2={yLowerThresh}
                stroke="#dc2626"
                strokeWidth={1.6}
                strokeDasharray="5 4"
              />
              <text
                x={PAD.left + 4}
                y={yLowerThresh + 12}
                textAnchor="start"
                fontSize={10}
                fontWeight={700}
                fill="#dc2626"
              >
                Soglia -{formatItPercent(threshold, { maxDecimals: 2 })} ({formatItNumber(lowerThresh, { decimals: 2 })})
              </text>
            </g>
          )}

          {/* Linea Media del periodo */}
          <line
            x1={PAD.left}
            y1={yMean}
            x2={SVG_W - PAD.right}
            y2={yMean}
            stroke="#d97706"
            strokeWidth={2}
            strokeDasharray="6 4"
          />
          <text
            x={SVG_W - PAD.right - 4}
            y={yMean - 6}
            textAnchor="end"
            fontSize={10}
            fontWeight={700}
            fill="#d97706"
          >
            Media {formatItNumber(meanNormalizedValue, { decimals: 4 })} ({formatItPercent(meanNormalizedValue - 100, { decimals: 4, signed: true })})
          </text>

          {/* Curva mensile */}
          <path
            d={linePath}
            fill="none"
            stroke="var(--color-primary)"
            strokeWidth={2.2}
            strokeLinejoin="round"
            strokeLinecap="round"
          />

          {/* Punti ed etichette X */}
          {points.map((pt, idx) => {
            const cx = xForIndex(idx)
            const cy = yForValue(pt.normalized_value)
            const isHovered = hoveredIdx === idx
            const showLabel = idx === 0 || idx === points.length - 1 || idx % labelEvery === 0
            return (
              <g
                key={pt.period + idx}
                style={{ cursor: 'pointer' }}
                onMouseEnter={() => setHoveredIdx(idx)}
                onMouseLeave={() => setHoveredIdx(null)}
              >
                <circle
                  cx={cx}
                  cy={cy}
                  r={isHovered ? 6 : 4}
                  fill={idx === 0 ? '#10b981' : 'var(--color-primary)'}
                  stroke="var(--color-bg-card)"
                  strokeWidth={1.5}
                />
                <circle cx={cx} cy={cy} r={12} fill="transparent" />
                {showLabel && (
                  <text
                    x={cx}
                    y={SVG_H - PAD.bottom + 16}
                    textAnchor="middle"
                    fontSize={10}
                    fill="var(--color-text-muted)"
                  >
                    {formatMonthShort(pt.period)}
                  </text>
                )}
              </g>
            )
          })}
        </svg>

        {hovered && hoveredIdx != null && (
          <div
            style={{
              marginTop: 6,
              padding: '6px 10px',
              borderRadius: 6,
              background: 'var(--color-bg-offset)',
              border: '1px solid var(--color-border-light)',
              fontSize: 11,
              display: 'flex',
              gap: 14,
              flexWrap: 'wrap',
              fontFamily: 'monospace',
            }}
          >
            <span><strong>{formatMonthFull(hovered.period)}</strong></span>
            <span>Grezzo: {formatItNumber(hovered.homogenized_value ?? hovered.raw_value, { decimals: 2 })}</span>
            <span>Base 100: <strong>{formatItNumber(hovered.normalized_value, { decimals: 4 })}</strong></span>
            <span>Delta: {formatItPercent(hovered.delta_percent, { decimals: 4, signed: true })}</span>
            <span>Media periodo: {formatItNumber(meanNormalizedValue, { decimals: 4 })}</span>
          </div>
        )}
      </div>
    </div>
  )
}
