import { useEffect, useRef, useState } from 'react'
import { FaArrowLeft, FaCalendarAlt, FaChevronLeft, FaChevronRight, FaLock, FaSignOutAlt } from 'react-icons/fa'
import ExerciseLog from './exercise-log.jsx'
import WorkoutAnalytics from './workout-analytics.jsx'
import { workoutRequest } from '../workout-request.js'
import './workout.css'

const trackerTabs = ['Today', 'History']

const formatWorkoutDate = new Intl.DateTimeFormat(undefined, {
  dateStyle: 'full',
  timeZone: 'UTC',
})

function localDateKey() {
  const now = new Date()
  return [
    now.getFullYear(),
    String(now.getMonth() + 1).padStart(2, '0'),
    String(now.getDate()).padStart(2, '0'),
  ].join('-')
}

function TodayPanel() {
  const [day, setDay] = useState(localDateKey)
  const [showDateField, setShowDateField] = useState(false)
  const dateInput = useRef(null)

  function moveDay(offset) {
    setDay((current) => {
      const date = new Date(`${current}T00:00:00Z`)
      date.setUTCDate(date.getUTCDate() + offset)
      return date.toISOString().slice(0, 10)
    })
  }

  function openCalendar() {
    try {
      dateInput.current.showPicker()
    } catch {
      setShowDateField(true)
    }
  }

  return (
    <>
      <div className="workout-date-nav" role="group" aria-label="Choose workout date">
        <button type="button" aria-label="Previous day" onClick={() => moveDay(-1)}>
          <FaChevronLeft aria-hidden="true" />
        </button>
        <time dateTime={day} aria-live="polite">
          {formatWorkoutDate.format(new Date(`${day}T00:00:00Z`))}
        </time>
        <button type="button" aria-label="Next day" onClick={() => moveDay(1)}>
          <FaChevronRight aria-hidden="true" />
        </button>
        <div className="workout-calendar">
          <button type="button" aria-label="Open calendar" onClick={openCalendar}>
            <FaCalendarAlt aria-hidden="true" />
          </button>
          <input
            ref={dateInput}
            className={showDateField ? 'workout-date-field' : 'workout-date-field workout-date-field-anchor'}
            type="date"
            aria-label="Workout date"
            tabIndex={showDateField ? 0 : -1}
            value={day}
            onChange={(event) => {
              if (event.target.value) setDay(event.target.value)
            }}
          />
        </div>
      </div>
      <ExerciseLog key={day} day={day} />
    </>
  )
}

function TrackerTabs() {
  const [activeTab, setActiveTab] = useState(0)

  function moveTab(event) {
    const next = {
      ArrowLeft: (activeTab + trackerTabs.length - 1) % trackerTabs.length,
      ArrowRight: (activeTab + 1) % trackerTabs.length,
      Home: 0,
      End: trackerTabs.length - 1,
    }[event.key]
    if (next === undefined) return
    event.preventDefault()
    setActiveTab(next)
    event.currentTarget.querySelectorAll('[role="tab"]')[next].focus()
  }

  return (
    <>
      <div className="workout-tabs" role="tablist" aria-label="Workout views" onKeyDown={moveTab}>
        {trackerTabs.map((tab, index) => (
          <button
            key={tab}
            type="button"
            role="tab"
            id={`workout-tab-${index}`}
            aria-controls={`workout-panel-${index}`}
            aria-selected={activeTab === index}
            tabIndex={activeTab === index ? 0 : -1}
            onClick={() => setActiveTab(index)}
          >
            {tab}
          </button>
        ))}
      </div>
      {trackerTabs.map((tab, index) => (
        <div
          key={tab}
          className="workout-tab-panel"
          id={`workout-panel-${index}`}
          role="tabpanel"
          aria-labelledby={`workout-tab-${index}`}
          tabIndex={0}
          hidden={activeTab !== index}
        >
          {index === 0 ? <TodayPanel /> : activeTab === index && <WorkoutAnalytics today={localDateKey()} />}
        </div>
      ))}
    </>
  )
}

export default function Workout({ showTracker }) {
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [pending, setPending] = useState(false)
  const [authorized, setAuthorized] = useState(false)

  useEffect(() => {
    if (!showTracker) return
    const controller = new AbortController()
    fetch('/api/workout/tracker', { signal: controller.signal })
      .then(async (response) => {
        if (controller.signal.aborted) return
        if (response.status === 401) {
          window.location.replace('/#gate')
        } else if (response.ok) {
          setAuthorized(true)
        } else {
          setError('The tracker is unavailable.')
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) setError('The tracker is unavailable.')
      })
    return () => controller.abort()
  }, [showTracker])

  async function handleSubmit(event) {
    event.preventDefault()
    setPending(true)
    setError('')
    try {
      const response = await fetch('/api/workout/unlock', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password }),
      })
      if (!response.ok) {
        const result = await response.json()
        setError(result.error)
        return
      }
      window.location.assign('/hyperoptimize')
    } catch {
      setError('The tracker is unavailable.')
    } finally {
      setPending(false)
    }
  }

  async function handleSignOut() {
    setPending(true)
    setError('')
    try {
      await workoutRequest('/lock', { method: 'POST' })
      window.location.assign('/#gate')
    } catch {
      setError('Could not sign out. Please try again.')
    } finally {
      setPending(false)
    }
  }

  return (
    <main className={showTracker ? 'workout-page workout-tracker-page' : 'workout-page'}>
      <div className={showTracker ? 'workout-layout workout-tracker-layout' : 'workout-layout'}>
        {!showTracker && (
          <a className="workout-back workout-back-arrow" href="/" aria-label="Back to portfolio">
            <FaArrowLeft aria-hidden="true" /> Back
          </a>
        )}
        <section className={showTracker ? 'workout-content' : 'workout-card'} aria-labelledby={showTracker ? 'workout-title' : undefined}>
          {showTracker ? (
            <>
              <div className="workout-title-row">
                <h1 id="workout-title">Hyperoptimize</h1>
                {authorized && (
                  <button className="workout-sign-out" type="button" aria-label="Sign out" title="Sign out" onClick={handleSignOut} disabled={pending}>
                    <FaSignOutAlt aria-hidden="true" />
                  </button>
                )}
              </div>
              {authorized ? (
                <>
                  {error && <p role="alert">{error}</p>}
                  <TrackerTabs />
                </>
              ) : (
                <p role="status">{error || 'Checking access…'}</p>
              )}
            </>
          ) : (
            <form className="workout-form" onSubmit={handleSubmit}>
              <label htmlFor="workout-password">
                <FaLock className="workout-lock" aria-hidden="true" />
                Password
              </label>
              <input
                id="workout-password"
                type="password"
                maxLength={256}
                value={password}
                onChange={(event) => {
                  setPassword(event.target.value)
                  setError('')
                }}
                autoComplete="current-password"
                aria-describedby={error ? 'workout-error' : undefined}
                required
              />
              {error && <p className="workout-error" id="workout-error" role="alert">{error}</p>}
              <button type="submit" disabled={pending}>Unlock</button>
            </form>
          )}
        </section>
      </div>
    </main>
  )
}
