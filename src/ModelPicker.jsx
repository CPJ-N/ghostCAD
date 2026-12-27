import { useEffect, useRef, useState } from 'react'
import { Check, Plus, Search, Star } from 'lucide-react'
import { AgentIcon, IconButton, Item, Menu } from './controls.jsx'
import {
  agentIds,
  agents,
  choiceFor,
  choiceLabel,
  effortsFor,
  levelName,
  limitText,
  searchModels,
  usable,
} from './model.mjs'
import { limitFor, usedUp } from './limits.mjs'

// Browsers keep these shortcuts for their own tabs.
const shortcuts = location.protocol === 'ghostcad:'
const mac = /Mac/.test(navigator.userAgent)

export function ModelPicker(props) {
  const { provider, status, models, prefs, done } = props
  const choice = choiceFor(models[provider], prefs[provider])
  return (
    <Menu
      label="Choose model"
      buttonClass="modelSelect"
      align="above picker"
      trigger={
        <>
          <AgentIcon id={provider} size={17} />
          <span>{choiceLabel(provider, models[provider], choice)}</span>
          {status[provider] === 'api' && <small>Pay per use</small>}
        </>
      }
    >
      {(close) => (
        <Picker
          {...props}
          choice={choice}
          finish={() => {
            close()
            done()
          }}
        />
      )}
    </Menu>
  )
}

function Picker({
  provider,
  status,
  models,
  prefs,
  favorites,
  choice,
  choose,
  toggleFavorite,
  loadModels,
  limits,
  connect,
  finish,
}) {
  const [starred, setStarred] = useState(false)
  const [query, setQuery] = useState('')
  const [at, setAt] = useState(-1)
  const searchRef = useRef(null)
  const cli = agentIds.includes(provider)
  const list = models[provider]
  const known = list?.find((m) => m.id === choice.model)
  const efforts = cli ? effortsFor(list, choice.model) : []
  const limit = limitFor(limits, provider, choice.model)

  const entry = (agent, m) => ({ ...m, agent, star: true })
  let options
  if (starred)
    options = favorites.map((f) => ({
      ...entry(f.agent, { id: f.model, name: f.name }),
      detail: agents[f.agent].name,
    }))
  else if (cli)
    options = [
      { agent: provider, id: '', name: 'Default model', detail: 'Chosen by the CLI' },
      ...(choice.model && !known ? [entry(provider, { id: choice.model, name: choice.model })] : []),
      ...(list ?? []).map((m) => ({ ...entry(provider, m), detail: m.provider })),
    ]
  else
    options = [{ agent: provider, id: '', name: agents[provider].name, detail: agents[provider].description }]
  if (query) options = searchModels(options, query).filter((m) => m.id)

  function pick({ agent, id }, leave) {
    const next = choiceFor(models[agent], { model: id, effort: prefs[agent]?.effort })
    choose(agent, next)
    // Stay for the thinking level if this model has any.
    if (leave || !effortsFor(models[agent], id).length) finish()
  }
  function show(agent) {
    setQuery('')
    setAt(-1)
    setStarred(!agent)
    if (agent) choose(agent)
    searchRef.current?.focus()
  }
  function onKeyDown(e) {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      setAt(Math.max(0, Math.min(options.length - 1, at + (e.key === 'ArrowDown' ? 1 : -1))))
    } else if (e.key === 'Enter') {
      // The picker sits in the composer's form, which Enter would send.
      e.preventDefault()
      if (options[at]) pick(options[at], true)
    }
  }
  useEffect(() => searchRef.current?.focus(), [])
  // A CLI that was slow or offline may have a list by now.
  useEffect(() => {
    if (list && !list.length) loadModels(provider)
  }, [provider])
  useEffect(() => {
    if (!shortcuts) return
    const onKey = (e) => {
      const option = (mac ? e.metaKey : e.ctrlKey) && /^[1-9]$/.test(e.key) && options[e.key - 1]
      if (!option) return
      e.preventDefault()
      pick(option, true)
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  })

  const railButton = (id) => (
    <IconButton
      key={id}
      title={agents[id].name}
      active={!starred && id === provider}
      onClick={() => show(id)}
    >
      <AgentIcon id={id} size={19} />
      {usedUp(limits[id]) && <i className="usedUp" />}
    </IconButton>
  )
  return (
    <>
      <div className="pickerRail" role="group" aria-label="Agents">
        <IconButton title="Favorites" active={starred} onClick={() => show()}>
          <Star size={18} fill="currentColor" />
        </IconButton>
        <hr />
        {agentIds.filter((id) => usable(status[id]) || id === provider).map(railButton)}
        <hr />
        {['paste', 'local'].map(railButton)}
        <IconButton title="Connect an agent" className="connect" onClick={connect}>
          <Plus size={18} />
        </IconButton>
      </div>
      <div className="pickerModels">
        <label className="pickerSearch">
          <Search size={15} />
          <input
            ref={searchRef}
            type="search"
            aria-label="Search models"
            placeholder="Search models…"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value)
              setAt(e.target.value ? 0 : -1)
            }}
            onKeyDown={onKeyDown}
          />
        </label>
        {!starred && !limit && status[provider] === 'api' && (
          <p className="limitNote">Uses your API login, which can cost extra for each request.</p>
        )}
        {!starred && limit && <p className="limitNote">Usage limit reached. {limitText(limit)}</p>}
        <div className="modelOptions">
          {options.map((m, i) => {
            const active = m.agent === provider && m.id === choice.model
            const saved = favorites.some((f) => f.agent === m.agent && f.model === m.id)
            const over = limitFor(limits, m.agent, m.id)
            const key = shortcuts && i < 9 ? (mac ? '⌘' : 'Ctrl ') + (i + 1) : ''
            return (
              <div key={m.agent + ' ' + m.id} className={'modelRow' + (i === at ? ' at' : '')}>
                <Item
                  title={m.id || m.name}
                  checked={active}
                  className={active ? 'active' : ''}
                  icon={<AgentIcon id={m.agent} size={16} />}
                  onClick={() => pick(m)}
                >
                  {m.name}
                  {over && (starred || over.model) ? (
                    <small className="modelLimit">Usage limit reached</small>
                  ) : (
                    m.detail && <small>{m.detail}</small>
                  )}
                </Item>
                {m.star && (
                  <IconButton
                    title={
                      (saved ? 'Remove ' : 'Add ') + m.name + (saved ? ' from favorites' : ' to favorites')
                    }
                    className={'star' + (saved ? ' saved' : '')}
                    onClick={() => toggleFavorite({ agent: m.agent, model: m.id, name: m.name })}
                  >
                    <Star size={14} fill={saved ? 'currentColor' : 'none'} />
                  </IconButton>
                )}
                {key && <kbd>{key}</kbd>}
              </div>
            )
          })}
          {starred && !favorites.length && <p>Star a model to keep it here.</p>}
          {!starred && cli && !list && <p>Loading models…</p>}
          {query && !options.length && <p>No matching models. Type any other name in Agent settings.</p>}
        </div>
      </div>
      {efforts.length > 0 && (
        <div className="pickerLevels" role="group" aria-label="Thinking level">
          <div className="menuLabel">
            Thinking level
            <small>{known?.name ?? (choice.model || 'Default model')}</small>
          </div>
          {[...(known?.defaultEffort ? [] : ['']), ...efforts].map((level) => (
            <button
              key={level}
              type="button"
              className="item"
              aria-pressed={level === choice.effort}
              onClick={() => {
                choose(provider, { effort: level })
                finish()
              }}
            >
              <span>{level ? levelName(level) : 'Default'}</span>
              {level === choice.effort && <Check size={15} />}
            </button>
          ))}
        </div>
      )}
    </>
  )
}
