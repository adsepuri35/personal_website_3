export const exerciseGroups = [
  'Back', 'Biceps', 'Cardio', 'Chest', 'Core', 'Forearms', 'Lower legs',
  'Shoulders', 'Traps', 'Triceps', 'Upper legs',
]

export const workoutLabels = ['Stretching', 'Running', 'Biking', 'Swimming', 'Lifting']

export function isCardioGroup(group) {
  return group === 'Cardio'
}
