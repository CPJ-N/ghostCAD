import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowRight,
  ArrowUp,
  Braces,
  Check,
  Columns2,
  Copy as CopyIcon,
  CheckCircle2,
  FileUp,
  History,
  GitFork,
  MessageSquareText,
  Plus,
  Settings2,
  Square,
  Boxes,
  X,
  RotateCcw,
} from 'lucide-react'
import { AgentIcon, IconButton, Menu, Item, RunStatus } from './controls.jsx'
import { ModelPicker } from './ModelPicker.jsx'
import { agents, filename, nextAgent, usable } from './model.mjs'
import { limitFor } from './limits.mjs'
import { repeats } from './session.mjs'
import { describeOperation, diffRecipes } from '../cad/recipe.mjs'
import { Thumbnail } from './Viewport.jsx'
import { Examples } from './Dialogs.jsx'

function Attachment({ project, t, select, part, disabled, compact = false }) {
  const selected = t.version === project.active
  return (
    <button
      disabled={disabled}
      onClick={() => select(t.version)}
      aria-pressed={selected}
      className={'attachment ' + (selected ? 'active ' : '') + (compact ? 'compact' : '')}
    >
      <Thumbnail part={part} />
      <span className="attachmentName">
        {filename(project.title, t.version)}.step
        <small>
          {compact ? 'Version ' + t.version : 'STEP model'}
          {compact && t.parent ? ' · from v' + t.parent : ''}
          {t.alternative ? ' · alternative to v' + t.alternative : ''}
        </small>
      </span>
      {selected ? <CheckCircle2 size={17} /> : <span className="badge">v{t.version}</span>}
    </button>
  )
}

function RecipeView({ version, compare, beforeVersion }) {
  const [raw, setRaw] = useState(false)
  const [copied, setCopied] = useState(false)
  const diff = useMemo(
    () =>
      compare && beforeVersion?.recipe && version?.recipe
        ? diffRecipes(beforeVersion.recipe, version.recipe)
        : null,
    [compare, beforeVersion, version],
  )
  if (!version?.recipe)
    return (
      <div className="recipeEmpty">
        <p>Select or build a version to inspect its CAD operations.</p>
      </div>
    )
  const json = JSON.stringify(version.recipe, null, 2)
  async function copy() {
    try {
      await navigator.clipboard.writeText(json)
      setCopied(true)
      setTimeout(() => setCopied(false), 1800)
    } catch {
      /* Clipboard may be unavailable. */
    }
  }
  const expanded = version.recipe.reduce((sum, op) => sum + (op.repeat?.count ?? 1), 0)
  return (
    <div className="recipeView">
      <div className="recipeHead">
        <span>
          <strong>v{version.version}</strong>
          <small>
            {version.recipe.length} ops{expanded !== version.recipe.length ? ' (' + expanded + ' total)' : ''}
            {diff && ' · +' + diff.added + ' −' + diff.removed + ' vs v' + beforeVersion.version}
          </small>
        </span>
        <div className="recipeActions">
          <button className={'chip' + (!raw ? ' active' : '')} onClick={() => setRaw(false)}>
            Steps
          </button>
          <button className={'chip' + (raw ? ' active' : '')} onClick={() => setRaw(true)}>
            <Braces size={13} />
            JSON
          </button>
          <IconButton title={copied ? 'Copied' : 'Copy recipe JSON'} onClick={copy}>
            {copied ? <Check size={15} /> : <CopyIcon size={15} />}
          </IconButton>
        </div>
      </div>
      {raw ? (
        <pre className="recipeJson">{json}</pre>
      ) : (
        <ol className="recipeList">
          {(diff ? diff.items : version.recipe.map((op, i) => ({ status: 'same', op, index: i + 1 }))).map(
            (item, idx) => {
              const info = describeOperation(item.op)
              return (
                <li key={idx} className={'recipeOp ' + item.status + (info.cut ? ' cut' : '')}>
                  <span className="opIndex">
                    {item.status === 'added' ? '+' : item.status === 'removed' ? '−' : item.index}
                  </span>
                  <div className="opBody">
                    <div className="opTitle">
                      <strong>{info.title}</strong>
                      {info.cut && <span className="opTag cut">cut</span>}
                      {info.edge && <span className="opTag">edge</span>}
                    </div>
                    <small>
                      {info.primary}
                      {info.detail ? ' · ' + info.detail : ''}
                    </small>
                  </div>
                </li>
              )
            },
          )}
        </ol>
      )}
    </div>
  )
}

// A request that ended without a part, with the ways to go on. The composer
// may hold a newer prompt by now, so this shows and sends its own.
function Notice({ notice, text, busy, picker, submit, dismiss }) {
  const { error, interrupted, broken, handOver, limit, job } = notice
  const { limits, provider, status, models, prefs } = picker
  const showPrompt = interrupted || repeats(job) || text.trim() !== job.query
  const retryAgent = job.alternative ? job.provider : provider
  const fallback =
    handOver && limit?.model && (job.meta.model || limit.model !== 'selected model')
      ? models[job.provider]?.find((m) => m.id !== job.meta.model && !limitFor(limits, job.provider, m.id))
      : null
  const next = handOver && (nextAgent(status, job.provider, limits, Date.now(), prefs) ?? 'paste')
  function again(changes) {
    const { query, base, alternative, reply, repair } = job
    submit({ query, base, alternative, reply, repair, resolved: notice.id, ...changes })
  }
  return (
    <div className="errorMessage" role="alert">
      <span>
        {error}
        {showPrompt && (
          <small className="previousPrompt">
            {job.alternative && 'Alternative to v' + job.alternative + ' · '}
            {job.query}
          </small>
        )}
        {interrupted && (
          <button
            className="fix"
            disabled={busy || status[retryAgent] === 'checking'}
            onClick={() => again({ using: retryAgent, modelChoice: job.alternative ? job.meta : undefined })}
          >
            <RotateCcw size={13} /> Retry with {agents[retryAgent].name}
          </button>
        )}
        {broken && (
          <button
            className="fix"
            disabled={busy}
            onClick={() => again({ using: job.provider, modelChoice: job.meta, repair: broken })}
          >
            <RotateCcw size={13} />{' '}
            {job.provider === 'paste'
              ? 'Prepare a repair prompt'
              : 'Ask ' + agents[job.provider].name + ' to fix'}
          </button>
        )}
        {fallback && usable(status[job.provider]) && (
          <button
            className="fix"
            disabled={busy}
            onClick={() =>
              again({ using: job.provider, modelChoice: { model: fallback.id, effort: job.meta.effort } })
            }
          >
            Try with {fallback.name} <ArrowRight size={13} />
          </button>
        )}
        {next && (
          <button className="fix" disabled={busy} onClick={() => again({ using: next })}>
            {next === 'paste' ? 'Continue in another AI chat' : 'Continue with ' + agents[next].name}
            {status[next] === 'api' && ' (pay per use)'}
            <ArrowRight size={13} />
          </button>
        )}
      </span>
      <IconButton title="Dismiss" onClick={() => dismiss(notice.id)}>
        <X size={15} />
      </IconButton>
    </div>
  )
}

export default function Chat({
  project,
  picker,
  version,
  provider,
  submit,
  stop,
  busy,
  run,
  select,
  compare,
  compareWith,
  canCompare,
  tryAnother,
  getPart,
  tab,
  setTab,
  text,
  setText,
  notices,
  dismiss,
  question,
  skipQuestion,
  send: sendPrompt,
  openModal,
  chooseExample,
  upload,
  inputRef,
}) {
  const log = useRef(null)
  const versions = project.turns.filter((t) => t.recipe)
  const beforeVersion = compare ? versions.find((t) => t.version === compare.before) : null
  const hasBranch = versions.length > 0 && version?.version !== versions.at(-1)?.version
  useLayoutEffect(() => {
    if (tab === 'chat' && log.current) log.current.scrollTop = log.current.scrollHeight
    else if (log.current) log.current.scrollTop = 0
  }, [project.id, project.turns.length, tab, run?.id, notices.length])
  useLayoutEffect(() => {
    const el = inputRef.current
    if (el) {
      el.style.height = 'auto'
      el.style.height = Math.min(el.scrollHeight, 136) + 'px'
    }
  }, [text, inputRef])
  function send(e) {
    e.preventDefault()
    if (text.trim() && !busy) sendPrompt()
  }
  return (
    <aside className="chatPanel">
      <div className="tabs">
        <button className={tab === 'chat' ? 'active' : ''} onClick={() => setTab('chat')}>
          <MessageSquareText />
          Chat
        </button>
        <button className={tab === 'versions' ? 'active' : ''} onClick={() => setTab('versions')}>
          <History />
          Versions
          {versions.length > 0 && <span className="count">{versions.length}</span>}
        </button>
        <button className={tab === 'recipe' ? 'active' : ''} onClick={() => setTab('recipe')}>
          <Braces />
          Recipe
        </button>
        <IconButton title="Agent settings" onClick={() => openModal('settings')}>
          <Settings2 />
        </IconButton>
      </div>
      <div
        ref={log}
        className="transcript"
        role={tab === 'chat' ? 'log' : 'region'}
        aria-label={tab === 'chat' ? 'Conversation' : tab === 'versions' ? 'Version history' : 'CAD recipe'}
      >
        {tab === 'chat' ? (
          <>
            {!project.turns.length && !run && (
              <div className="chatEmpty">
                <img src="./ghost.svg" width="33" alt="" />
                <h2>What are we making?</h2>
                <p>
                  Describe the part, its dimensions and any features you need. You can switch agents as you
                  go.
                </p>
                <h3>Start with an example</h3>
                <Examples choose={chooseExample} />
              </div>
            )}
            {project.turns.map((t) => (
              <article key={t.id}>
                <div className="request">{t.request}</div>
                {t.alternative && !t.recipe && (
                  <small className="alternativeNote">Alternative to v{t.alternative}</small>
                )}
                <div className="agentLine">
                  <AgentIcon id={t.provider} size={20} />
                  <strong>{agents[t.provider].name}</strong>
                  {(t.model || t.effort) && <small>{[t.model, t.effort].filter(Boolean).join(' · ')}</small>}
                  {project.example && t.version && t.version <= 2 ? <small>Example</small> : null}
                </div>
                <div className="reply">{t.response}</div>
                {t.recipe && <Attachment {...{ project, t, select }} part={getPart(t)} disabled={busy} />}
                {t.alternative && t.version === project.active && t.recipe && !compare && (
                  <button
                    className="compareAction"
                    disabled={busy || !canCompare}
                    onClick={() => compareWith(versions.find((v) => v.version === t.alternative))}
                  >
                    <Columns2 size={14} /> Compare with v{t.alternative}
                  </button>
                )}
              </article>
            ))}
            {run && (
              <article className="pending">
                <div className="request">{run.query}</div>
                {run.alternative && (
                  <small className="alternativeNote">Alternative to v{run.alternative}</small>
                )}
                <div className="agentLine">
                  <AgentIcon id={run.provider} size={20} />
                  <strong>{agents[run.provider].name}</strong>
                  {(run.meta.model || run.meta.effort) && (
                    <small>{[run.meta.model, run.meta.effort].filter(Boolean).join(' · ')}</small>
                  )}
                </div>
                <RunStatus run={run} />
              </article>
            )}
          </>
        ) : tab === 'versions' ? (
          <div className="timeline">
            {!versions.length && <p>Completed parts will appear here.</p>}
            {versions
              .slice()
              .reverse()
              .map((t) => (
                <section key={t.id}>
                  <div className="agentLine">
                    <AgentIcon id={t.provider} />
                    <strong>{agents[t.provider].name}</strong>
                    {(t.model || t.effort) && (
                      <small>{[t.model, t.effort].filter(Boolean).join(' · ')}</small>
                    )}
                    {t.version === project.active && <span className="activeLabel">Viewing</span>}
                  </div>
                  <p>{t.request}</p>
                  <Attachment {...{ project, t, select }} compact part={getPart(t)} disabled={busy} />
                  <div className="versionActions">
                    <button className="compareAction" disabled={busy} onClick={() => tryAnother(t)}>
                      <GitFork size={14} /> Try another model
                    </button>
                    {project.active && project.active !== t.version && (
                      <button
                        className="compareAction"
                        disabled={busy || !canCompare}
                        onClick={() => compareWith(t)}
                      >
                        <Columns2 size={14} />
                        {compare?.before === t.version ? 'End comparison' : 'Compare with v' + project.active}
                      </button>
                    )}
                  </div>
                </section>
              ))}
          </div>
        ) : (
          <RecipeView version={version} compare={compare} beforeVersion={beforeVersion} />
        )}
      </div>
      <div className="composerZone">
        {notices.map((notice) => (
          <Notice key={notice.id} {...{ notice, text, busy, picker, submit, dismiss }} />
        ))}
        {question && !run && (
          <div className="branch">
            <span>
              Answering {agents[question.provider].name} · alternative to v{question.alternative}
            </span>
            <button onClick={skipQuestion}>Cancel answer</button>
          </div>
        )}
        {hasBranch && !question && (
          <div className="branch">
            <span>{project.active ? 'Continuing from v' + project.active : 'Continuing from scratch'}</span>
            <button disabled={busy} onClick={() => select(versions.at(-1).version)}>
              View latest
            </button>
          </div>
        )}
        <form className="composer" onSubmit={send}>
          <textarea
            ref={inputRef}
            rows={1}
            value={text}
            onChange={(e) => setText(e.target.value)}
            maxLength={4000}
            aria-label="Design prompt"
            placeholder={
              question
                ? 'Answer ' + agents[question.provider].name + '…'
                : provider === 'local'
                  ? version
                    ? 'Try “scale to 120%”…'
                    : 'Try “100 × 70 × 8 mm plate”…'
                  : version
                    ? 'Describe a change…'
                    : 'Describe your part…'
            }
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) send(e)
            }}
          />
          <div className="composerTools">
            <Menu
              label="More options"
              buttonClass="iconButton"
              align="above"
              hideChevron
              trigger={<Plus size={19} />}
            >
              <Item icon={<Boxes size={16} />} onClick={() => openModal('examples')}>
                Example parts
              </Item>
              <Item icon={<FileUp size={16} />} onClick={upload}>
                Import project
              </Item>
            </Menu>
            <ModelPicker {...picker} done={() => inputRef.current?.focus()} />
            {run ? (
              // Two separate elements: if Stop turned into Send during the
              // click, the same click would send the restored prompt again.
              <button
                key="stop"
                type="button"
                className="send"
                aria-label="Stop generation"
                title="Stop generation"
                onClick={stop}
              >
                <Square size={14} fill="currentColor" />
              </button>
            ) : (
              <button
                key="send"
                type="submit"
                className="send"
                title="Send prompt"
                aria-label="Send prompt"
                disabled={!text.trim() || busy}
              >
                <ArrowUp size={19} />
              </button>
            )}
          </div>
        </form>
      </div>
    </aside>
  )
}
