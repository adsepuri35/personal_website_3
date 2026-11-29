import { useEffect, useState } from 'react'
import './styles/App.css'
import Home from './pages/home.jsx'
import Workout from './pages/workout.jsx'

function App() {
  const [route, setRoute] = useState(() => window.location.hash)

  useEffect(() => {
    const updateRoute = () => setRoute(window.location.hash)
    window.addEventListener('hashchange', updateRoute)
    return () => window.removeEventListener('hashchange', updateRoute)
  }, [])

  if (import.meta.env.WORKOUT_ENABLED) {
    if (window.location.pathname === '/workouts') return <Workout showTracker />
    if (route === '#workout-access') return <Workout showTracker={false} />
  }

  return <Home />
}

export default App
