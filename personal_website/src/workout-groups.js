export const exerciseGroups = [
  'Back', 'Biceps', 'Biking', 'Chest', 'Forearms', 'Lower legs',
  'Running', 'Shoulders', 'Swimming', 'Traps', 'Triceps', 'Upper legs',
]

export function isCardioGroup(group) {
  return ['Swimming', 'Biking', 'Running'].includes(group)
}
