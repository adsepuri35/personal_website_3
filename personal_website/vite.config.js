import { defineConfig, loadEnv } from 'vite'
import { resolve } from 'node:path'
import { cwd, env } from 'node:process'
import react from '@vitejs/plugin-react'
import { validWorkoutHash } from './server/workout-auth.js'
import workoutVite from './server/workout-vite.js'

export default defineConfig(({ command, mode }) => {
  const plugins = [react()]
  if (command === 'serve') {
    const { WORKOUT_PASSWORD_HASH } = loadEnv(mode, cwd(), 'WORKOUT_')
    plugins.push(workoutVite(WORKOUT_PASSWORD_HASH, resolve('.env.workouts.local')))
  }
  const workoutEnabled = command === 'serve' ||
    (validWorkoutHash(env.WORKOUT_PASSWORD_HASH) && Boolean(env.BLOB_READ_WRITE_TOKEN))
  return {
    plugins,
    define: { 'import.meta.env.WORKOUT_ENABLED': JSON.stringify(workoutEnabled) },
  }
})
