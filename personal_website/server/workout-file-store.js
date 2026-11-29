import { randomUUID } from 'node:crypto'
import { readFile, rename, rm, writeFile } from 'node:fs/promises'

export function workoutFileStore(file) {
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

  return { read, update }
}
