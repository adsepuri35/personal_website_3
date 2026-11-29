import { isCardioGroup } from '../src/workout-groups.js'

export function exerciseProgress({ exercises, entries }) {
  const history = new Map(exercises.map(({ id, name, group }) => [id, {
    id, name, group, days: new Map(),
  }]))

  for (const entry of entries) {
    const exercise = history.get(entry.exerciseId)
    if (!exercise) continue

    const cardio = isCardioGroup(exercise.group)
    const metrics = cardio ? ['minutes', 'laps', 'distance'] : ['weight', 'reps']
    const day = exercise.days.get(entry.day) ?? { day: entry.day }

    for (const set of entry.sets ?? []) {
      for (const metric of metrics) {
        const value = set[metric]
        if (!Number.isFinite(value)) continue
        const previous = day[metric] ?? 0
        day[metric] = cardio ? previous + value : Math.max(previous, value)
        exercise.days.set(entry.day, day)
      }
    }
  }

  return [...history.values()]
    .filter(({ days }) => days.size > 0)
    .map((exercise) => ({
      ...exercise,
      days: [...exercise.days.values()].sort((first, second) => first.day.localeCompare(second.day)),
    }))
}
