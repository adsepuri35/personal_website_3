import { useEffect, useRef, useState } from 'react'
import { FaPen, FaPlus, FaTimes, FaTrash } from 'react-icons/fa'
import { exerciseGroups, isCardioGroup, workoutLabels } from '../workout-groups.js'
import { workoutRequest } from '../workout-request.js'

const measurements = [
  { key: 'minutes', label: 'Time (minutes)', unit: 'min', step: 'any' },
  { key: 'laps', label: 'Laps', unit: 'laps', step: 1 },
  { key: 'distance', label: 'Distance (miles)', unit: 'mi', step: 'any' },
  { key: 'reps', label: 'Reps', unit: 'reps', step: 1 },
  { key: 'weight', label: 'Weight (lb)', unit: 'lb', step: 'any' },
]

function fieldsFor(group) {
  return isCardioGroup(group) ? measurements.slice(0, 3) : measurements.slice(3, 5)
}

function Measurements({ group, values = {}, disabled }) {
  return (
    <div className="exercise-measurements">
      {fieldsFor(group).map(({ key, label, step }) => (
        <label key={key}>
          {label}
          <input type="number" name={key} step={step} min={step === 'any' ? 0 : 1} max={1000000} defaultValue={values[key] ?? ''} disabled={disabled} />
        </label>
      ))}
    </div>
  )
}

function measurementValues(form) {
  const values = {}
  for (const { key } of measurements) {
    if (form.has(key) && form.get(key) !== '') values[key] = Number(form.get(key))
  }
  return values
}

function formatMeasurements(values, fields) {
  return fields.filter(({ key }) => values[key] != null)
    .map(({ key, unit }) => `${values[key]} ${values[key] === 1 && ['laps', 'reps'].includes(key) ? unit.slice(0, -1) : unit}`)
    .join(' · ')
}

function CloseForm({ onClick, disabled }) {
  return (
    <button className="exercise-close" type="button" aria-label="Close form" onClick={onClick} disabled={disabled}>
      <FaTimes aria-hidden="true" />
    </button>
  )
}

export default function ExerciseLog({ day }) {
  const [data, setData] = useState(null)
  const [form, setForm] = useState(null)
  const [group, setGroup] = useState('')
  const [exerciseId, setExerciseId] = useState('')
  const [confirmDelete, setConfirmDelete] = useState(null)
  const [setNumber, setSetNumber] = useState(1)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const saving = useRef(false)
  const pendingSave = useRef(null)

  useEffect(() => {
    const controller = new AbortController()
    workoutRequest(`/log?day=${encodeURIComponent(day)}`, { signal: controller.signal })
      .then(setData)
      .catch((failure) => {
        if (!controller.signal.aborted) setError(failure.message)
      })
    return () => controller.abort()
  }, [day])

  function openForm(next) {
    pendingSave.current = null
    setError('')
    setConfirmDelete(null)
    setForm(next)
  }

  async function run(action) {
    if (saving.current) return
    saving.current = true
    setBusy(true)
    setError('')
    try {
      await action()
    } catch (failure) {
      setError(failure.message || 'The workout could not be saved.')
    } finally {
      saving.current = false
      setBusy(false)
    }
  }

  async function save(path, method, body) {
    const fingerprint = JSON.stringify([path, method, body])
    if (pendingSave.current?.fingerprint !== fingerprint) {
      pendingSave.current = { fingerprint, id: crypto.randomUUID() }
    }
    const result = await workoutRequest(path, { method, body, requestId: pendingSave.current.id })
    pendingSave.current = null
    return result
  }

  function toggleLabel(label) {
    run(async () => {
      const { labels } = await save('/labels', 'PATCH', {
        day, label, selected: !data.labels.includes(label),
      })
      setData((current) => ({ ...current, labels }))
    })
  }

  function addExercise(event) {
    event.preventDefault()
    const fields = new FormData(event.currentTarget)
    run(async () => {
      const exercise = await save('/exercises', 'POST', {
        group, name: fields.get('name'), description: fields.get('description'),
      })
      setData((current) => ({ ...current, exercises: [...current.exercises, exercise] }))
      setExerciseId(exercise.id)
      openForm('log')
    })
  }

  function saveLog(event, entry, addSet = false) {
    event.preventDefault()
    const values = measurementValues(new FormData(event.currentTarget))
    run(async () => {
      const saved = await save(
        entry ? `/log/${entry.id}${addSet ? '/set' : ''}` : '/log',
        entry && !addSet ? 'PATCH' : 'POST',
        entry ? { ...values, setNumber } : { ...values, day, exerciseId },
      )
      setData((current) => ({
        ...current,
        entries: entry
          ? current.entries.map((item) => item.id === entry.id ? saved : item)
          : [...current.entries, saved],
      }))
      openForm(null)
    })
  }

  function deleteEntry(entry) {
    run(async () => {
      await save(`/log/${entry.id}`, 'DELETE')
      setData((current) => ({
        ...current,
        entries: current.entries.filter((item) => item.id !== entry.id),
      }))
      setConfirmDelete(null)
    })
  }

  if (!data) return <p role={error ? 'alert' : 'status'}>{error || 'Loading exercises…'}</p>

  const options = data.exercises.filter((item) => item.group === group)
    .sort((first, second) => first.name.localeCompare(second.name))
  const selected = options.find((item) => item.id === exerciseId)
  const editing = data.entries.find((entry) => entry.id === form)

  return (
    <section className="exercise-log" aria-label="Exercises for the selected day">
      <div className="exercise-labels" role="group" aria-label="Daily workout labels">
        {workoutLabels.map((label) => (
          <button
            key={label}
            type="button"
            aria-pressed={data.labels.includes(label)}
            disabled={busy}
            onClick={() => toggleLabel(label)}
          >
            {label}
          </button>
        ))}
      </div>
      <button className="exercise-primary" type="button" disabled={busy} onClick={() => {
        setGroup('')
        setExerciseId('')
        openForm('log')
      }}>+ Log Exercise</button>

      {form === 'log' && (
        <form className="exercise-form" onSubmit={saveLog}>
          <CloseForm disabled={busy} onClick={() => openForm(null)} />
          <label>
            Group
            <select value={group} onChange={(event) => {
              setGroup(event.target.value)
              setExerciseId('')
              setError('')
            }} required disabled={busy}>
              <option value="">Choose a group</option>
              {exerciseGroups.map((item) => (
                <option key={item} value={item}>{item}</option>
              ))}
            </select>
          </label>
          {group && (
            <>
              {options.length > 0 && (
                <label>
                  Exercise
                  <select value={exerciseId} onChange={(event) => setExerciseId(event.target.value)} required disabled={busy}>
                    <option value="">Choose an exercise</option>
                    {options.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
                  </select>
                </label>
              )}
              {!selected && (
                <button className="exercise-secondary" type="button" disabled={busy} onClick={() => openForm('add')}>
                  + Add Exercise
                </button>
              )}
            </>
          )}
          {selected && (
            <>
              {selected.description && <p>{selected.description}</p>}
              <Measurements key={selected.id} group={selected.group} disabled={busy} />
            </>
          )}
          {selected && <button className="exercise-primary" disabled={busy}>{busy ? 'Saving…' : 'Save'}</button>}
        </form>
      )}

      {form === 'add' && (
        <form className="exercise-form" onSubmit={addExercise}>
          <CloseForm disabled={busy} onClick={() => openForm('log')} />
          <h2>Add exercise to {group}</h2>
          <label>
            Name
            <input name="name" maxLength={100} required disabled={busy} />
          </label>
          <label>
            Description (optional)
            <textarea name="description" maxLength={500} rows={3} disabled={busy} />
          </label>
          <div className="exercise-actions">
            <button className="exercise-primary" disabled={busy}>{busy ? 'Saving…' : 'Add exercise'}</button>
          </div>
        </form>
      )}

      {error && <p className="exercise-error" role="alert">{error}</p>}
      {data.entries.length > 0 && (
        <ul className="exercise-list">
          {data.entries.map((entry) => {
            const exercise = data.exercises.find((item) => item.id === entry.exerciseId)
            const sets = entry.sets ?? []
            const addingSet = form === `set:${entry.id}`
            const editingSet = sets.find((set) => set.number === setNumber)
            return (
              <li key={entry.id}>
                <div className="exercise-entry-details">
                  <h2>{exercise.name}</h2>
                  <p>{exercise.group}</p>
                  {sets.map((set) => (
                    <p key={set.number}>Set {set.number} · {formatMeasurements(set, fieldsFor(exercise.group))}</p>
                  ))}
                </div>
                {addingSet || editing?.id === entry.id ? (
                  <form key={form} className="exercise-form" onSubmit={(event) => saveLog(event, entry, addingSet)}>
                    <CloseForm disabled={busy} onClick={() => openForm(null)} />
                    {addingSet && <h2>Log set {(sets.at(-1)?.number ?? 0) + 1}</h2>}
                    {!addingSet && (
                      <label>
                        Set
                        <select value={setNumber} onChange={(event) => {
                          setSetNumber(Number(event.target.value))
                          setError('')
                        }} disabled={busy}>
                          {sets.map((set) => <option key={set.number} value={set.number}>Set {set.number}</option>)}
                        </select>
                      </label>
                    )}
                    <Measurements key={setNumber} group={exercise.group} values={addingSet ? {} : editingSet} disabled={busy} />
                    <div className="exercise-actions">
                      <button className="exercise-primary" disabled={busy}>{busy ? 'Saving…' : 'Save'}</button>
                    </div>
                  </form>
                ) : <div className="exercise-entry-actions">
                  <button className="exercise-icon-button" type="button" aria-label="Log a set" title="Log a set" disabled={busy} onClick={() => openForm(`set:${entry.id}`)}>
                    <FaPlus aria-hidden="true" />
                  </button>
                  <button className="exercise-icon-button" type="button" aria-label="Edit" title="Edit" disabled={busy || !sets.length} onClick={() => {
                    setSetNumber(sets[0]?.number ?? 1)
                    openForm(entry.id)
                  }}>
                    <FaPen aria-hidden="true" />
                  </button>
                  {confirmDelete === entry.id ? (
                    <>
                      <button className="exercise-secondary" type="button" disabled={busy} onClick={() => deleteEntry(entry)}>Confirm delete</button>
                      <button className="exercise-secondary" type="button" disabled={busy} onClick={() => setConfirmDelete(null)}>Cancel</button>
                    </>
                  ) : (
                    <button className="exercise-icon-button" type="button" aria-label="Delete" title="Delete" disabled={busy} onClick={() => setConfirmDelete(entry.id)}>
                      <FaTrash aria-hidden="true" />
                    </button>
                  )}
                </div>}
              </li>
            )
          })}
        </ul>
      )}
    </section>
  )
}
