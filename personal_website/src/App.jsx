import { useEffect, useState } from 'react'
import './styles/App.css'
import Home from './pages/home.jsx'
import Workout from './pages/workout.jsx'

function App() {
  const [route, setRoute] = useState(() => window.location.hash)

  useEffect(() => {
    if (window.location.pathname === '/workouts') {
      window.location.replace(`/hyperoptimize${window.location.search}${window.location.hash}`)
      return
    }
    const updateRoute = () => setRoute(window.location.hash)
    window.addEventListener('hashchange', updateRoute)
    return () => window.removeEventListener('hashchange', updateRoute)
  }, [])

  if (import.meta.env.WORKOUT_ENABLED) {
    if (window.location.pathname === '/hyperoptimize') return <Workout showTracker />
    if (route === '#workout-access') return <Workout showTracker={false} />
  }

  return <Home />
}

export default App
