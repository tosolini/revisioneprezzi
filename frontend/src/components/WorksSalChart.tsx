import { useMemo, useState } from 'react'
import { formatItCurrency, formatItNumber, formatItPercent } from '../utils/formatters'
import type { WorksSalItem } from './WorksSalPanel'

interface WorksSalChartProps {
  sals: WorksSalItem[]
  awardBasePeriod?: string | null
  thresholdPercent?: number | null
  selectedSalId: string
  onSelectSal: (sal: WorksSalItem) => void | Promise<void>
}

const SVG_W = 760
const SVG_H = 260
const PAD = { top: 26, right: 24, bottom: 42, left: 56 }
const PLOT_W = SVG_W - PAD.left - PAD.right
const PLOT_H = SVG_H - PAD.top - PAD.bottom

const SAL_COLORS = ['#0284c7', '#7c3aed', '#0d9488', '#d97706', '#db2777', '#2563eb']

function monthShort(ym: string): string {
  const m = ym.match(/^(\d{4})-(\d{2})/)
  return m ? `${m[2]}/${m[1].slice(2)}` : ym
}

function monthRange(startIso: string, endIso: string): string[] {
  const s = startIso.slice(0, 7)
  const e = endIso.slice(0, 7)
  const sm = s.match(/^(\d{4})-(\d{2})$/)
  const em = e.match(/^(\d{4})-(\d{2})$/)
  if (!sm || !em) return []
  let y = parseInt(sm[1], 10)
  let m = parseInt(sm[2], 10)
  const ey = parseInt(em[1], 10)
  const exm = parseInt(em[2], 10)
  const out: string[] = []
  let guard = 0
  while ((y < ey || (y === ey && m <= exm)) && guard < 240) {
    out.push(`${y}-${String(m).padStart(2, '0')}`)
    m += 1
    if (m > 12) {
      m = 1
      y += 1
    }
    guard += 1
  }
  return out
}

export default function WorksSalChart({
  sals,
  awardBasePeriod,
  thresholdPercent,
  selectedSalId,
  onSelectSal,
}: WorksSalChartProps) {
  const [hoveredSalId, setHoveredSalId] = useState<string | null>(null)

  const doneSals = useMemo(
    () =>
      [...sals]
        .filter(
          s =>
            s.status !== 'void' &&
            (s.status === 'calculated' || s.status === 'approved') &&
            s.comparison_value != null,
        )
        .sort((a, b) => a.sequence_no - b.sequence_no),
    [sals],
  )

  const threshold = typeof thresholdPercent === 'number' && thresholdPercent > 0 ? thresholdPercent : 3

  const { timelineMonths, monthlySeriesMap, salSpans, missingProjectSeriesCount, yMin, yMax, ticks } = useMemo(() => {
    const valMap = new Map<string, number>()
    const baseYm = awardBasePeriod ? awardBasePeriod.slice(0, 7) : doneSals[0]?.base_period?.slice(0, 7)
    if (baseYm) valMap.set(baseYm, 100.0)
    let missingProjPts = 0

    const spans: Array<{
      sal: WorksSalItem
      startYm: string
      endYm: string
      meanVal: number
      color: string
    }> = []

    doneSals.forEach((sal, idx) => {
      const isTabC = sal.calculation_method === 'tabella_c'
      const pts = isTabC
        ? sal.result?.sal_detail?.project_synthetic_monthly_points
        : (sal.result?.sal_detail?.project_synthetic_monthly_points ??
          sal.result?.sal_detail?.synthetic_monthly_points)
      if (isTabC && (!Array.isArray(pts) || pts.length === 0)) {
        missingProjPts += 1
      }
      if (Array.isArray(pts)) {
        for (const p of pts) {
          const ym = String(p?.period || '').slice(0, 7)
          const v = Number(p?.normalized_value)
          if (ym && Number.isFinite(v)) {
            valMap.set(ym, v)
          }
        }
      }
      const meanVal = Number(sal.comparison_value)
      if (Number.isFinite(meanVal)) {
        spans.push({
          sal,
          startYm: sal.period_start.slice(0, 7),
          endYm: sal.period_end.slice(0, 7),
          meanVal,
          color: SAL_COLORS[idx % SAL_COLORS.length],
        })
      }
    })

    const allStarts = [baseYm, ...spans.map(s => s.startYm)].filter(Boolean) as string[]
    const allEnds = [baseYm, ...spans.map(s => s.endYm)].filter(Boolean) as string[]
    const minYm = allStarts.sort()[0] || ''
    const maxYm = allEnds.sort().slice(-1)[0] || ''
    const months = minYm && maxYm ? monthRange(minYm, maxYm) : Array.from(valMap.keys()).sort()

    const allValues = [
      100,
      100 + threshold,
      ...Array.from(valMap.values()),
      ...spans.map(s => s.meanVal),
    ]
    const hasNeg = allValues.some(v => v < 100)
    if (hasNeg) allValues.push(100 - threshold)

    const rawMin = Math.min(...allValues)
    const rawMax = Math.max(...allValues)
    const span = Math.max(rawMax - rawMin, 1.5)
    const min = rawMin - span * 0.14
    const max = rawMax + span * 0.16
    const t: number[] = []
    for (let i = 0; i <= 4; i++) t.push(min + ((max - min) * i) / 4)

    return {
      timelineMonths: months,
      monthlySeriesMap: valMap,
      salSpans: spans,
      missingProjectSeriesCount: missingProjPts,
      yMin: min,
      yMax: max,
      ticks: t,
    }
  }, [doneSals, awardBasePeriod, threshold])

  if (doneSals.length === 0 || timelineMonths.length === 0) return null

  const xForMonth = (ym: string): number => {
    const idx = timelineMonths.indexOf(ym)
    if (idx < 0 || timelineMonths.length <= 1) return PAD.left + PLOT_W / 2
    return PAD.left + (idx / (timelineMonths.length - 1)) * PLOT_W
  }

  const yForValue = (val: number): number => {
    if (yMax === yMin) return PAD.top + PLOT_H / 2
    return PAD.top + ((yMax - val) / (yMax - yMin)) * PLOT_H
  }

  const linePoints = timelineMonths
    .map(ym => ({ ym, val: monthlySeriesMap.get(ym) }))
    .filter((p): p is { ym: string; val: number } => p.val != null)

  const linePath = linePoints
    .map((p, i) => `${i === 0 ? 'M' : 'L'} ${xForMonth(p.ym).toFixed(1)} ${yForValue(p.val).toFixed(1)}`)
    .join(' ')

  const yBase100 = yForValue(100)
  const yUpper = yForValue(100 + threshold)
  const hasLower = Array.from(monthlySeriesMap.values()).some(v => v < 100) || salSpans.some(s => s.meanVal < 100)
  const yLower = hasLower ? yForValue(100 - threshold) : null
  const labelEvery = timelineMonths.length > 14 ? Math.ceil(timelineMonths.length / 10) : 1
  const hoveredSpan = hoveredSalId ? salSpans.find(s => s.sal.id === hoveredSalId) : null

  const hasTabellaC = doneSals.some(s => s.calculation_method === 'tabella_c')

  return (
    <div
      style={{
        background: 'var(--color-bg-card)',
        borderRadius: 8,
        border: '1px solid var(--color-border-light)',
        padding: 14,
      }}
    >
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10, marginBottom: 8 }}>
        <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--color-text-secondary)' }}>
          Andamento Indice Base 100 e Medie per Periodo SAL
        </div>
        <div style={{ display: 'flex', gap: 14, alignItems: 'center', fontSize: 11, color: 'var(--color-text-muted)', flexWrap: 'wrap' }}>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
            <span style={{ width: 14, height: 2, background: 'var(--color-primary)', display: 'inline-block' }} />
            {hasTabellaC ? 'IS progetto mensile (Base 100)' : 'IS mensile (Base 100)'}
          </span>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
            <span style={{ width: 14, height: 0, borderTop: '2px dashed #dc2626', display: 'inline-block' }} />
            Soglia ±{formatItPercent(threshold, { maxDecimals: 2 })}
          </span>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
            <span style={{ width: 14, height: 3, background: '#0284c7', display: 'inline-block' }} />
            {hasTabellaC ? 'Media SAL (ISSAL_px)' : 'Media SAL (IS_px)'}
          </span>
        </div>
      </div>

      <svg
        viewBox={`0 0 ${SVG_W} ${SVG_H}`}
        style={{ width: '100%', height: 'auto', display: 'block', overflow: 'visible' }}
        role="img"
        aria-label="Grafico multi-SAL andamento base 100 e medie per periodo"
      >
        {ticks.map((t, i) => {
          const y = yForValue(t)

  return (
            <g key={i}>
              <line x1={PAD.left} y1={y} x2={SVG_W - PAD.right} y2={y} stroke="var(--color-border-lighter)" strokeWidth={1} />
              <text x={PAD.left - 8} y={y + 3} textAnchor="end" fontSize={10} fill="var(--color-text-muted)">
                {formatItNumber(t, { decimals: 1 })}
              </text>
            </g>
          )
        })}

        {/* Bande verticali per ogni SAL */}
        {salSpans.map(sp => {
          const x1 = xForMonth(sp.startYm)
          const x2 = xForMonth(sp.endYm)
          const bandX = Math.min(x1, x2) - 6
          const bandW = Math.max(12, Math.abs(x2 - x1) + 12)
          const isSel = sp.sal.id === selectedSalId

  return (
            <rect
              key={`band-${sp.sal.id}`}
              x={bandX}
              y={PAD.top}
              width={bandW}
              height={PLOT_H}
              fill={sp.color}
              opacity={isSel ? 0.11 : 0.05}
              rx={4}
              style={{ cursor: 'pointer' }}
              onMouseEnter={() => setHoveredSalId(sp.sal.id)}
              onMouseLeave={() => setHoveredSalId(null)}
              onClick={() => void onSelectSal(sp.sal)}
            />
          )
        })}

        {/* Linea Base 100 */}
        <line x1={PAD.left} y1={yBase100} x2={SVG_W - PAD.right} y2={yBase100} stroke="var(--color-text-muted)" strokeWidth={1} strokeDasharray="4 4" opacity={0.75} />

        {/* Soglie */}
        <line x1={PAD.left} y1={yUpper} x2={SVG_W - PAD.right} y2={yUpper} stroke="#dc2626" strokeWidth={1.5} strokeDasharray="5 4" />
        <text x={PAD.left + 4} y={yUpper - 5} fontSize={10} fontWeight={700} fill="#dc2626">
          +{formatItPercent(threshold, { maxDecimals: 2 })} ({formatItNumber(100 + threshold, { decimals: 1 })})
        </text>
        {yLower != null && (
          <>
            <line x1={PAD.left} y1={yLower} x2={SVG_W - PAD.right} y2={yLower} stroke="#dc2626" strokeWidth={1.5} strokeDasharray="5 4" />
            <text x={PAD.left + 4} y={yLower + 12} fontSize={10} fontWeight={700} fill="#dc2626">
              -{formatItPercent(threshold, { maxDecimals: 2 })} ({formatItNumber(100 - threshold, { decimals: 1 })})
            </text>
          </>
        )}

        {/* Curva mensile continua */}
        {linePath && (
          <path d={linePath} fill="none" stroke="var(--color-primary)" strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" opacity={0.7} />
        )}
        {linePoints.map(p => (
          <circle
            key={p.ym}
            cx={xForMonth(p.ym)}
            cy={yForValue(p.val)}
            r={p.ym === awardBasePeriod?.slice(0, 7) ? 4.5 : 3}
            fill={p.ym === awardBasePeriod?.slice(0, 7) ? '#10b981' : 'var(--color-primary)'}
            stroke="var(--color-bg-card)"
            strokeWidth={1.2}
          />
        ))}

        {/* Segmenti orizzontali Media per ciascuna SAL */}
        {salSpans.map(sp => {
          const x1 = xForMonth(sp.startYm)
          const x2 = xForMonth(sp.endYm)
          const segX1 = x1 === x2 ? x1 - 10 : x1
          const segX2 = x1 === x2 ? x2 + 10 : x2
          const yMean = yForValue(sp.meanVal)
          const isSel = sp.sal.id === selectedSalId

  return (
            <g
              key={`seg-${sp.sal.id}`}
              style={{ cursor: 'pointer' }}
              onMouseEnter={() => setHoveredSalId(sp.sal.id)}
              onMouseLeave={() => setHoveredSalId(null)}
              onClick={() => void onSelectSal(sp.sal)}
            >
              <line
                x1={segX1}
                y1={yMean}
                x2={segX2}
                y2={yMean}
                stroke={sp.color}
                strokeWidth={isSel ? 4 : 3}
                strokeLinecap="round"
              />
              <text
                x={(segX1 + segX2) / 2}
                y={yMean - 8}
                textAnchor="middle"
                fontSize={10}
                fontWeight={700}
                fill={sp.color}
              >
                {sp.sal.label}: {formatItNumber(sp.meanVal, { decimals: 2 })}
              </text>
            </g>
          )
        })}

        {/* Etichette asse X */}
        {timelineMonths.map((ym, idx) => {
          const show = idx === 0 || idx === timelineMonths.length - 1 || idx % labelEvery === 0
          if (!show) return null

  return (
            <text
              key={ym}
              x={xForMonth(ym)}
              y={SVG_H - PAD.bottom + 16}
              textAnchor="middle"
              fontSize={10}
              fill="var(--color-text-muted)"
            >
              {monthShort(ym)}
            </text>
          )
        })}
      </svg>

      {missingProjectSeriesCount > 0 && (
        <div
          style={{
            marginTop: 8,
            padding: '6px 10px',
            borderRadius: 6,
            background: 'var(--color-bg-warning, #fffbeb)',
            border: '1px solid var(--color-border-warning, #f59e0b)',
            color: 'var(--color-text-warning, #92400e)',
            fontSize: 11,
          }}
        >
          {missingProjectSeriesCount === 1
            ? '1 SAL Tabella C non dispone dei punti mensili dell’indice di progetto IS (ricalcola il SAL per tracciarlo nella curva continua senza mescolare punti ISSAL).'
            : `${missingProjectSeriesCount} SAL Tabella C non dispongono dei punti mensili dell’indice di progetto IS (ricalcola i SAL per tracciarli nella curva continua senza mescolare punti ISSAL).`}
        </div>
      )}

      {hoveredSpan && (
        <div
          style={{
            marginTop: 8,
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
          <span><strong>{hoveredSpan.sal.label}</strong></span>
          <span>
            {hoveredSpan.startYm === hoveredSpan.endYm
              ? monthShort(hoveredSpan.startYm)
              : `${monthShort(hoveredSpan.startYm)} → ${monthShort(hoveredSpan.endYm)}`}
          </span>
          <span>
            {hoveredSpan.sal.calculation_method === 'tabella_c' ? 'ISSAL_px: ' : 'IS_px: '}
            <strong>{formatItNumber(hoveredSpan.meanVal, { decimals: 4 })}</strong>
          </span>
          {hoveredSpan.sal.project_variation_percent != null && (
            <span>IS prog.: {formatItPercent(hoveredSpan.sal.project_variation_percent, { decimals: 2, signed: true })}</span>
          )}
          <span>Var.: {formatItPercent(hoveredSpan.sal.variation_percent ?? 0, { decimals: 2, signed: true })}</span>
          <span>SAL_rp: <strong>{formatItCurrency(hoveredSpan.sal.revision_amount ?? 0, { signed: true })}</strong></span>
        </div>
      )}
    </div>
  )
}
