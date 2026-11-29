import { defineConfig, loadEnv } from 'vite'
import { resolve } from 'node:path'
import react from '@vitejs/plugin-react'
import workoutAuth from './server/workout-auth.js'

export default defineConfig(({ command, mode }) => {
  const plugins = [react()]
  if (command === 'serve') {
    const { WORKOUT_PASSWORD_HASH } = loadEnv(mode, process.cwd(), 'WORKOUT_')
    plugins.push(workoutAuth(WORKOUT_PASSWORD_HASH, resolve('.env.workouts.local')))
  }
  return { plugins }
})
