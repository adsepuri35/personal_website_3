/* eslint-disable react/prop-types -- Chart components receive data assembled in this module. */
import { useEffect, useId, useRef, useState } from 'react'
import { FaChartLine, FaChevronLeft, FaChevronRight } from 'react-icons/fa'
import { exerciseGroups, isCardioGroup } from '../workout-groups.js'
import { workoutRequest } from '../workout-request.js'
import './workout-analytics.css'

const strengthMetrics = [
  { key: 'weight', label: 'Top weight (lb)', unit: 'lb' },
  { key: 'reps', label: 'Most reps in a set', unit: 'reps' },
]

const cardioMetrics = [
  { key: 'distance', label: 'Daily distance (mi)', unit: 'mi' },
  { key: 'minutes', label: 'Daily time (min)', unit: 'min' },
  { key: 'laps', label: 'Daily laps', unit: 'laps' },
]

const colors = ['#e8c477', '#78d9d3', '#c6a6fb', '#f69ca7', '#addc87', '#95bfff']
const dayMilliseconds = 86_400_000
const dateLabel = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', timeZone: 'UTC' })
const dateWithYear = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeZone: 'UTC' })
const fullDate = new Intl.DateTimeFormat(undefined, { dateStyle: 'full', timeZone: 'UTC' })
const monthLabel = new Intl.DateTimeFormat(undefined, { month: 'long', year: 'numeric', timeZone: 'UTC' })
const weekdays = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
const valueLabel = new Intl.NumberFormat(undefined, { maximumSignificantDigits: 8 })
const axisLabel = new Intl.NumberFormat(undefined, { notation: 'compact', maximumSignificantDigits: 4 })

function formatValue(value, unit) {
  if (value === undefined) return '—'
  const label = value === 1 && ['reps', 'laps'].includes(unit) ? unit.slice(0, -1) : unit
  const formatted = value > 0 && value < 0.00001 ? value.toExponential(3) : valueLabel.format(value)
  return `${formatted} ${label}`
}

function scaleTicks(minimum, maximum, wholeNumbers) {
  const padding = (maximum - minimum) * 0.12 || maximum * 0.12 || 1
  const low = Math.max(0, minimum - padding)
  const high = maximum + padding
  const target = Math.max((high - low) / 4, wholeNumbers ? 1 : 1e-12)
  const magnitude = 10 ** Math.floor(Math.log10(target))
  const step = ([1, 2, 2.5, 5, 10].find((factor) => factor * magnitude >= target) ?? 10) * magnitude
  const first = Math.floor(low / step)
  const last = Math.ceil(high / step)
  return Array.from({ length: last - first + 1 }, (_, index) => (first + index) * step)
}

function ChartData({ series, times, unit }) {
  const [open, setOpen] = useState(false)

  return (
    <details className="analytics-data" onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary>View data</summary>
      {open && (
        <div className="analytics-table-scroll" tabIndex={0} role="region" aria-label="Workout history">
          <table>
            <thead>
              <tr>
                <th scope="col">Date</th>
                {series.map(({ id, name }) => <th scope="col" key={id}>{name}</th>)}
              </tr>
            </thead>
            <tbody>
              {times.map((time) => (
                <tr key={time}>
                  <th scope="row">{dateWithYear.format(time)}</th>
                  {series.map(({ id, values }) => <td key={id}>{formatValue(values.get(time), unit)}</td>)}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </details>
  )
}

function ProgressChart({ group, metric, series }) {
  const plot = useRef(null)
  const gradientId = useId()
  const [width, setWidth] = useState(480)
  const [activeTime, setActiveTime] = useState(null)
  const [focusedId, setFocusedId] = useState(null)

  useEffect(() => {
    const observer = new ResizeObserver(([entry]) => {
      if (entry.contentRect.width) setWidth(entry.contentRect.width)
    })
    observer.observe(plot.current)
    return () => observer.disconnect()
  }, [])

  const visibleSeries = focusedId ? series.filter(({ id }) => id === focusedId) : series
  const times = [...new Set(visibleSeries.flatMap(({ values }) => [...values.keys()]))].sort((a, b) => a - b)
  const firstTime = times[0]
  const lastTime = times.at(-1)
  let minimum = Infinity
  let maximum = 0
  for (const { values } of visibleSeries) {
    for (const value of values.values()) {
      minimum = Math.min(minimum, value)
      maximum = Math.max(maximum, value)
    }
  }
  const ticks = scaleTicks(minimum, maximum, ['reps', 'laps'].includes(metric.key))
  const height = 224
  const left = 46
  const right = width - 14
  const top = 15
  const bottom = height - 32
  const x = (time) => firstTime === lastTime
    ? (left + right) / 2
    : left + (time - firstTime) / (lastTime - firstTime) * (right - left)
  const y = (value) => bottom - (value - ticks[0]) / (ticks.at(-1) - ticks[0]) * (bottom - top)
  const dateTicks = [firstTime]
  if (width >= 350 && lastTime - firstTime >= 4 * dayMilliseconds) {
    dateTicks.push(firstTime + Math.floor((lastTime - firstTime) / (2 * dayMilliseconds)) * dayMilliseconds)
  }
  if (lastTime !== firstTime) dateTicks.push(lastTime)
  const crossesYear = new Date(firstTime).getUTCFullYear() !== new Date(lastTime).getUTCFullYear()
  const axisDate = crossesYear ? dateWithYear : dateLabel

  function inspect(event) {
    const bounds = event.currentTarget.getBoundingClientRect()
    const pointerX = (event.clientX - bounds.left) * width / bounds.width
    if (pointerX < left - 10 || pointerX > right + 10) {
      setActiveTime(null)
      return
    }
    const nearest = times.reduce((closest, time) =>
      Math.abs(pointerX - x(time)) < Math.abs(pointerX - x(closest)) ? time : closest)
    setActiveTime(nearest)
  }

  return (
    <>
      <div className="analytics-plot" ref={plot}>
        <svg
          viewBox={`0 0 ${width} ${height}`}
          width="100%"
          height={height}
          role="img"
          aria-label={`${group} progress, ${metric.label.toLowerCase()} by date`}
          onPointerMove={(event) => {
            if (event.pointerType !== 'touch') inspect(event)
          }}
          onClick={inspect}
          onPointerLeave={(event) => {
            if (event.pointerType !== 'touch') setActiveTime(null)
          }}
        >
          {ticks.map((value) => (
            <g key={value} className="analytics-tick">
              <line x1={left} x2={right} y1={y(value)} y2={y(value)} />
              <text x={left - 8} y={y(value)} textAnchor="end" dominantBaseline="middle">
                {value > 0 && value < 0.01 ? value.toExponential(1) : axisLabel.format(value)}
              </text>
            </g>
          ))}
          {dateTicks.map((time) => {
            const anchor = dateTicks.length === 1 ? 'middle' : time === firstTime ? 'start' : time === lastTime ? 'end' : 'middle'
            return (
              <text className="analytics-tick" key={time} x={x(time)} y={height - 9} textAnchor={anchor}>
                {axisDate.format(time)}
              </text>
            )
          })}
          {activeTime !== null && (
            <line className="analytics-crosshair" x1={x(activeTime)} x2={x(activeTime)} y1={top} y2={bottom} />
          )}
          {visibleSeries.map(({ id, values, color, dash, latest }) => {
            const points = [...values].map(([time, value]) => ({ time, x: x(time), y: y(value) }))
            const line = `M ${points.map((point) => `${point.x} ${point.y}`).join(' L ')}`
            return (
              <g key={id}>
                {visibleSeries.length === 1 && points.length > 1 && (
                  <>
                    <defs>
                      <linearGradient id={gradientId} x2="0%" y2="100%">
                        <stop stopColor={color} stopOpacity="0.21" />
                        <stop offset="100%" stopColor={color} stopOpacity="0.02" />
                      </linearGradient>
                    </defs>
                    <path d={`${line} L ${points.at(-1).x} ${bottom} H ${points[0].x} Z`} fill={`url(#${gradientId})`} />
                  </>
                )}
                <path className="analytics-trace" d={line} stroke={color} strokeDasharray={dash} />
                {points.filter(({ time }) => points.length <= 24 || time === activeTime || time === latest)
                  .map((point) => (
                    <circle
                      className="analytics-point"
                      key={point.time}
                      cx={point.x}
                      cy={point.y}
                      r={point.time === activeTime ? 5 : 3}
                      fill={color}
                    />
                  ))}
              </g>
            )
          })}
        </svg>
      </div>
      <p className="analytics-reading">{activeTime === null ? 'Latest per exercise' : dateWithYear.format(activeTime)}</p>
      <ul className="analytics-legend">
        {series.map(({ id, name, values, color, dash, latest }) => {
          const value = values.get(activeTime ?? latest)
          const swatch = (
            <svg width="20" height="8" viewBox="0 0 20 8" aria-hidden="true">
              <line x1="1" x2="19" y1="4" y2="4" stroke={color} strokeWidth="3" strokeDasharray={dash} />
            </svg>
          )
          return (
            <li key={id}>
              {series.length > 1 ? (
                <button
                  className="analytics-legend-item"
                  type="button"
                  aria-label={`Isolate ${name}`}
                  aria-pressed={focusedId === id}
                  onClick={() => {
                    setActiveTime(null)
                    setFocusedId(focusedId === id ? null : id)
                  }}
                >
                  {swatch}
                  <span>{name}</span>
                  <strong>{formatValue(value, metric.unit)}</strong>
                </button>
              ) : (
                <div className="analytics-legend-item">
                  {swatch}
                  <span>{name}</span>
                  <strong>{formatValue(value, metric.unit)}</strong>
                </div>
              )}
            </li>
          )
        })}
      </ul>
      <ChartData series={visibleSeries} times={times} unit={metric.unit} />
    </>
  )
}

function GroupChart({ group, exercises }) {
  const headingId = useId()
  const metrics = isCardioGroup(group) ? cardioMetrics : strengthMetrics
  const [metricKey, setMetricKey] = useState(() =>
    metrics.find(({ key }) => exercises.some(({ days }) => days.some((day) => day[key] !== undefined)))?.key
    ?? metrics[0].key)
  const metric = metrics.find(({ key }) => key === metricKey)
  const series = exercises.map(({ id, name, days }, index) => {
    const points = days.filter((day) => day[metricKey] !== undefined)
      .map((day) => [Date.parse(`${day.day}T00:00:00Z`), day[metricKey]])
    return {
      id,
      name,
      color: colors[index % colors.length],
      dash: index < colors.length ? undefined : `${3 + Math.floor(index / colors.length) % 5 * 2} 4`,
      values: new Map(points),
      latest: points.at(-1)?.[0],
    }
  }).filter(({ values }) => values.size)

  return (
    <section className="analytics-card" aria-labelledby={headingId}>
      <div className="analytics-card-header">
        <h3 id={headingId}>{group}</h3>
        <select value={metricKey} aria-label={`${group} measurement`} onChange={(event) => setMetricKey(event.target.value)}>
          {metrics.map(({ key, label }) => <option key={key} value={key}>{label}</option>)}
        </select>
      </div>
      {series.length ? (
        <ProgressChart key={metricKey} group={group} metric={metric} series={series} />
      ) : (
        <p className="analytics-no-metric">No workouts have this measurement yet.</p>
      )}
    </section>
  )
}

function WorkoutCalendar({ today }) {
  const [month, setMonth] = useState(() => today.slice(0, 7))
  const [selected, setSelected] = useState(today)
  const [result, setResult] = useState(null)
  const [activity, setActivity] = useState(null)
  const firstDay = new Date(`${month}-01T00:00:00Z`)
  const nextMonth = new Date(firstDay)
  nextMonth.setUTCMonth(firstDay.getUTCMonth() + 1)
  const days = (nextMonth - firstDay) / dayMilliseconds
  const details = result?.day === selected ? result : null
  const activeDays = activity?.month === month ? activity.days : null

  useEffect(() => {
    const controller = new AbortController()
    workoutRequest(`/calendar?month=${encodeURIComponent(month)}`, { signal: controller.signal })
      .then(({ activeDays }) => {
        if (!controller.signal.aborted) setActivity({ month, days: new Set(activeDays) })
      })
      .catch(() => {
        if (!controller.signal.aborted) setActivity(null)
      })
    return () => controller.abort()
  }, [month])

  useEffect(() => {
    const controller = new AbortController()
    workoutRequest(`/log?day=${encodeURIComponent(selected)}`, { signal: controller.signal })
      .then(({ labels }) => {
        if (!controller.signal.aborted) setResult({ day: selected, labels })
      })
      .catch(() => {
        if (!controller.signal.aborted) setResult({ day: selected, error: true })
      })
    return () => controller.abort()
  }, [selected])

  function moveMonth(offset) {
    setMonth((current) => {
      const date = new Date(`${current}-01T00:00:00Z`)
      date.setUTCMonth(date.getUTCMonth() + offset)
      return date.toISOString().slice(0, 7)
    })
  }

  return (
    <section className="analytics-card analytics-calendar" aria-label="Workout calendar">
      <div className="analytics-calendar-header">
        <button type="button" aria-label="Previous month" onClick={() => moveMonth(-1)}>
          <FaChevronLeft aria-hidden="true" />
        </button>
        <h2 aria-live="polite">{monthLabel.format(firstDay)}</h2>
        <button type="button" aria-label="Next month" onClick={() => moveMonth(1)}>
          <FaChevronRight aria-hidden="true" />
        </button>
      </div>
      <div className="analytics-calendar-days">
        {weekdays.map((weekday) => <span key={weekday} className="analytics-calendar-weekday">{weekday}</span>)}
        {Array.from({ length: firstDay.getUTCDay() }, (_, index) => <span key={index} aria-hidden="true" />)}
        {Array.from({ length: days }, (_, index) => {
          const number = index + 1
          const day = `${month}-${String(number).padStart(2, '0')}`
          return (
            <button
              key={day}
              type="button"
              aria-label={fullDate.format(firstDay.getTime() + index * dayMilliseconds)}
              aria-current={day === today ? 'date' : undefined}
              aria-pressed={day === selected}
              data-muted={day > today || (activeDays && !activeDays.has(day)) ? '' : undefined}
              onClick={() => {
                if (day !== selected) {
                  setResult(null)
                  setSelected(day)
                }
              }}
            >
              {number}
            </button>
          )
        })}
      </div>
      <div className="analytics-calendar-details" aria-live="polite">
        <h3>{fullDate.format(new Date(`${selected}T00:00:00Z`))}</h3>
        {details?.labels?.length > 0 ? (
          <ul>{details.labels.map((label) => <li key={label}>{label}</li>)}</ul>
        ) : (
          <p>{!details ? 'Loading labels…' : details.error ? 'Could not load labels.' : 'No labels selected.'}</p>
        )}
      </div>
    </section>
  )
}

export default function WorkoutAnalytics({ today }) {
  const [history, setHistory] = useState(null)
  const [error, setError] = useState('')
  const hasHistory = history?.length > 0

  useEffect(() => {
    const controller = new AbortController()
    workoutRequest('/analytics', { signal: controller.signal })
      .then(setHistory)
      .catch((failure) => {
        if (!controller.signal.aborted) setError(failure.message || 'Analytics could not load.')
      })
    return () => controller.abort()
  }, [])

  return (
    <div className="workout-analytics">
      <WorkoutCalendar today={today} />
      <header className="analytics-header">
        <h2>Exercise progress</h2>
        {hasHistory && <p>Hover or tap a chart for daily values. Select an exercise to isolate its line.</p>}
      </header>
      {!history && <p role={error ? 'alert' : 'status'}>{error || 'Loading workout history…'}</p>}
      {history?.length === 0 && (
        <div className="analytics-empty">
          <FaChartLine aria-hidden="true" />
          <h3>No workouts logged yet</h3>
          <p>Log an exercise on the Today tab to start tracking your progress.</p>
        </div>
      )}
      {hasHistory && (
        <div className="analytics-grid">
          {exerciseGroups.map((group) => {
            const exercises = history.filter((exercise) => exercise.group === group)
              .sort((first, second) => first.name.localeCompare(second.name))
            return exercises.length > 0 && <GroupChart key={group} group={group} exercises={exercises} />
          })}
        </div>
      )}
    </div>
  )
}
