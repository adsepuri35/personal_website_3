import { createHash, randomUUID } from 'node:crypto'
import { exerciseGroups, isCardioGroup, workoutLabels } from '../src/workout-groups.js'
import { exerciseProgress } from './workout-analytics.js'
import { readJson, WorkoutError, workoutJson } from './workout-http.js'

const legacyCardioGroups = new Set(['Biking', 'Running', 'Swimming'])

function migrateCardioGroups(data) {
  for (const exercise of data.exercises) {
    if (legacyCardioGroups.has(exercise.group)) exercise.group = 'Cardio'
  }
  return data
}

function normalizeWorkoutLabels(labels = []) {
  const active = new Set(labels.map((label) => legacyCardioGroups.has(label) ? 'Cardio' : label))
  return workoutLabels.filter((label) => active.has(label))
}

function fieldsFor(group) {
  return isCardioGroup(group) ? ['minutes', 'laps', 'distance'] : ['reps', 'weight']
}

function isDay(day) {
  if (typeof day !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(day)) return false
  const date = new Date(`${day}T00:00:00Z`)
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === day
}

function readMetrics(body, metrics) {
  const values = {}
  for (const metric of metrics) {
    const value = body?.[metric]
    if (value == null) continue
    const whole = metric === 'reps' || metric === 'laps'
    if (!Number.isFinite(value) || value < 0 || (value === 0 && metric !== 'weight') ||
        value > 1_000_000 || (whole && !Number.isInteger(value))) {
      throw new WorkoutError(400, 'Enter valid measurements. Use whole numbers for laps and reps.')
    }
    values[metric] = value
  }
  if (!Object.keys(values).length) throw new WorkoutError(400, 'Enter at least one measurement.')
  return values
}

export default function workoutLog(store) {
  const read = async () => migrateCardioGroups(await store.read())

  return async function handle(request, pathname, searchParams) {
    const { method } = request
    if (method === 'GET' && pathname === '/analytics') {
      return workoutJson(200, exerciseProgress(await read()))
    }
    if (method === 'GET' && pathname === '/calendar') {
      const month = searchParams.get('month')
      if (!isDay(`${month}-01`)) throw new WorkoutError(400, 'Choose a valid month.')
      const prefix = `${month}-`
      const { entries, labelsByDay = {} } = await read()
      const activeDays = new Set()
      for (const { day } of entries) {
        if (day.startsWith(prefix)) activeDays.add(day)
      }
      for (const [day, labels] of Object.entries(labelsByDay)) {
        if (day.startsWith(prefix) && labels.length) activeDays.add(day)
      }
      return workoutJson(200, { activeDays: [...activeDays] })
    }
    if (method === 'GET' && pathname === '/log') {
      const day = searchParams.get('day')
      if (!isDay(day)) throw new WorkoutError(400, 'Choose a valid date.')
      const { exercises, entries, labelsByDay } = await read()
      return workoutJson(200, {
        exercises,
        entries: entries.filter((entry) => entry.day === day),
        labels: normalizeWorkoutLabels(labelsByDay?.[day]),
      })
    }
    const requestId = request.headers.get('Idempotency-Key')
    if (requestId !== null && !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(requestId)) {
      throw new WorkoutError(400, 'Invalid save request.')
    }
    const update = (body, change) => {
      const fingerprint = requestId && createHash('sha256')
        .update(JSON.stringify([method, pathname, body])).digest('hex')
      return store.update((data) => {
        const previous = requestId && data.recentSaves?.find((save) => save.id === requestId)
        if (previous) {
          if (previous.fingerprint !== fingerprint) {
            throw new WorkoutError(409, 'This save was already used for different changes.')
          }
          return previous.result
        }
        const result = change(migrateCardioGroups(data))
        if (requestId) {
          // Save the retry record in the same write as the workout change.
          data.recentSaves = [...(data.recentSaves ?? []).slice(-63), { id: requestId, fingerprint, result }]
        }
        return result
      })
    }
    if (method === 'PATCH' && pathname === '/labels') {
      const body = await readJson(request)
      const { day, label, selected } = body ?? {}
      if (!isDay(day) || !workoutLabels.includes(label) || typeof selected !== 'boolean') {
        throw new WorkoutError(400, 'Choose a valid date and workout label.')
      }
      const labels = await update(body, (data) => {
        const labelsByDay = data.labelsByDay ??= {}
        const active = new Set(normalizeWorkoutLabels(labelsByDay[day]))
        if (selected) active.add(label)
        else active.delete(label)
        const labels = workoutLabels.filter((item) => active.has(item))
        if (labels.length) labelsByDay[day] = labels
        else delete labelsByDay[day]
        return labels
      })
      return workoutJson(200, { labels })
    }
    if (method === 'POST' && pathname === '/exercises') {
      const body = await readJson(request)
      const name = typeof body?.name === 'string' ? body.name.trim() : ''
      const description = typeof body?.description === 'string' ? body.description.trim() : ''
      if (!exerciseGroups.includes(body?.group) || !name || name.length > 100 || description.length > 500) {
        throw new WorkoutError(400, 'Choose a group and enter an exercise name up to 100 characters.')
      }
      const exercise = await update(body, ({ exercises }) => {
        if (exercises.some((item) => item.group === body.group && item.name.toLowerCase() === name.toLowerCase())) {
          throw new WorkoutError(409, 'That exercise already exists in this group.')
        }
        const item = { id: randomUUID(), group: body.group, name, description }
        exercises.push(item)
        return item
      })
      return workoutJson(201, exercise)
    }
    if (method === 'POST' && pathname === '/log') {
      const body = await readJson(request)
      if (!isDay(body?.day)) throw new WorkoutError(400, 'Choose a valid date.')
      const entry = await update(body, ({ exercises, entries }) => {
        const exercise = exercises.find((item) => item.id === body.exerciseId)
        if (!exercise) {
          throw new WorkoutError(400, 'Choose an exercise.')
        }
        const values = readMetrics(body, fieldsFor(exercise.group))
        const item = {
          id: randomUUID(),
          day: body.day,
          exerciseId: body.exerciseId,
          sets: [{ number: 1, ...values }],
        }
        entries.push(item)
        return item
      })
      return workoutJson(201, entry)
    }

    const match = /^\/log\/([a-f0-9-]+)(\/set)?$/.exec(pathname)
    if (!match) return workoutJson(404, { error: 'Unknown workout endpoint.' })
    const [, id, setPath] = match
    if (setPath ? method !== 'POST' : !['PATCH', 'DELETE'].includes(method)) {
      return workoutJson(404, { error: 'Unknown workout endpoint.' })
    }
    const body = method === 'PATCH' || setPath ? await readJson(request) : null
    const entry = await update(body, ({ entries, exercises }) => {
      const index = entries.findIndex((item) => item.id === id)
      if (index < 0) throw new WorkoutError(404, 'This entry was removed.')
      const item = entries[index]
      const group = exercises.find((exercise) => exercise.id === item.exerciseId).group
      if (method === 'DELETE') {
        entries.splice(index, 1)
      } else if (setPath) {
        const values = readMetrics(body, fieldsFor(group))
        const sets = item.sets ??= []
        sets.push({ number: (sets.at(-1)?.number ?? 0) + 1, ...values })
      } else {
        const index = (item.sets ?? []).findIndex((set) => set.number === body?.setNumber)
        if (index === -1) throw new WorkoutError(404, 'Choose a recorded set.')
        const values = readMetrics(body, fieldsFor(group))
        item.sets[index] = { number: body.setNumber, ...values }
      }
      return item
    })
    return workoutJson(200, entry)
  }
}
