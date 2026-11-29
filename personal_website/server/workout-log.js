import { randomUUID } from 'node:crypto'
import { readFile, rename, rm, writeFile } from 'node:fs/promises'
import { exerciseGroups, isCardioGroup } from '../src/workout-groups.js'
import { exerciseProgress } from './workout-analytics.js'

function fieldsFor(group) {
  return isCardioGroup(group) ? ['minutes', 'laps', 'distance'] : ['reps', 'weight']
}

class WorkoutError extends Error {
  constructor(status, message) {
    super(message)
    this.status = status
  }
}

export async function readJson(req) {
  const chunks = []
  let size = 0
  for await (const chunk of req) {
    size += chunk.length
    if (size > 8192) throw new WorkoutError(413, 'Request is too large.')
    chunks.push(chunk)
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString())
  } catch {
    throw new WorkoutError(400, 'Invalid request.')
  }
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

export default function workoutLog(file) {
  // Queue mutations so overlapping requests cannot overwrite one another.
  let queue = Promise.resolve()

  async function read() {
    try {
      return JSON.parse(await readFile(file, 'utf8'))
    } catch (error) {
      if (error.code !== 'ENOENT') throw error
      return { exercises: [], entries: [] }
    }
  }

  function update(change) {
    const result = queue.then(async () => {
      const data = await read()
      const output = change(data)
      const temporary = `${file}.${randomUUID()}`
      try {
        await writeFile(temporary, JSON.stringify(data, null, 2), { mode: 0o600 })
        await rename(temporary, file)
      } finally {
        await rm(temporary, { force: true })
      }
      return output
    })
    queue = result.catch(() => {})
    return result
  }

  return async function handle(req, url, res, reply) {
    const { method } = req
    const { pathname } = url
    if (method === 'GET' && pathname === '/analytics') {
      return reply(res, 200, exerciseProgress(await read()))
    }
    if (method === 'GET' && pathname === '/log') {
      const day = url.searchParams.get('day')
      if (!isDay(day)) throw new WorkoutError(400, 'Choose a valid date.')
      const { exercises, entries } = await read()
      return reply(res, 200, { exercises, entries: entries.filter((entry) => entry.day === day) })
    }
    if (method === 'POST' && pathname === '/exercises') {
      const body = await readJson(req)
      const name = typeof body?.name === 'string' ? body.name.trim() : ''
      const description = typeof body?.description === 'string' ? body.description.trim() : ''
      if (!exerciseGroups.includes(body?.group) || !name || name.length > 100 || description.length > 500) {
        throw new WorkoutError(400, 'Choose a group and enter an exercise name up to 100 characters.')
      }
      const exercise = await update(({ exercises }) => {
        if (exercises.some((item) => item.group === body.group && item.name.toLowerCase() === name.toLowerCase())) {
          throw new WorkoutError(409, 'That exercise already exists in this group.')
        }
        const item = { id: randomUUID(), group: body.group, name, description }
        exercises.push(item)
        return item
      })
      return reply(res, 201, exercise)
    }
    if (method === 'POST' && pathname === '/log') {
      const body = await readJson(req)
      if (!isDay(body?.day)) throw new WorkoutError(400, 'Choose a valid date.')
      const entry = await update(({ exercises, entries }) => {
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
      return reply(res, 201, entry)
    }

    const match = /^\/log\/([a-f0-9-]+)(\/set)?$/.exec(pathname)
    if (!match) return reply(res, 404, { error: 'Unknown workout endpoint.' })
    const [, id, setPath] = match
    if (setPath ? method !== 'POST' : !['PATCH', 'DELETE'].includes(method)) {
      return reply(res, 404, { error: 'Unknown workout endpoint.' })
    }
    const body = method === 'PATCH' || setPath ? await readJson(req) : null
    const entry = await update(({ entries, exercises }) => {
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
    return reply(res, 200, entry)
  }
}
