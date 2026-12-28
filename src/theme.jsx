import { useLayoutEffect, useState } from 'react'
import { Monitor, Moon, Sun } from 'lucide-react'
import { Item, Menu } from './controls.jsx'

const key = 'ghostcad.theme.v1'
const themes = { System: Monitor, Light: Sun, Dark: Moon }
const system = window.matchMedia('(prefers-color-scheme: dark)')

function readTheme() {
  try {
    const saved = localStorage.getItem(key)
    if (Object.hasOwn(themes, saved)) return saved
  } catch {
    // Blocked storage still allows switching for this session.
  }
  return 'System'
}

export function useTheme() {
  const [theme, setTheme] = useState(readTheme)
  const [systemDark, setSystemDark] = useState(system.matches)
  const dark = theme === 'System' ? systemDark : theme === 'Dark'
  useLayoutEffect(() => {
    const update = () => setSystemDark(system.matches)
    system.addEventListener('change', update)
    return () => system.removeEventListener('change', update)
  }, [])
  useLayoutEffect(() => {
    document.documentElement.dataset.theme = dark ? 'dark' : 'light'
  }, [dark])
  function choose(next) {
    setTheme(next)
    try {
      localStorage.setItem(key, next)
    } catch {
      // Keep the in-memory preference.
    }
  }
  return { theme, choose, dark }
}

export function ThemeMenu({ theme, choose }) {
  const Icon = themes[theme]
  return (
    <Menu label="Theme" buttonClass="iconButton" align="right" hideChevron trigger={<Icon />}>
      <div className="menuLabel">Theme</div>
      {Object.entries(themes).map(([name, ThemeIcon]) => (
        <Item key={name} icon={<ThemeIcon size={16} />} checked={theme === name} onClick={() => choose(name)}>
          {name}
        </Item>
      ))}
    </Menu>
  )
}
