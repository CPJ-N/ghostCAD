import { useLayoutEffect, useRef, useState } from 'react'
import {
  ArrowRight,
  ArrowUp,
  Braces,
  Columns2,
  CheckCircle2,
  FileUp,
  History,
  GitFork,
  ImagePlus,
  PackagePlus,
  MessageSquareText,
  Plus,
  Settings2,
  Square,
  Boxes,
  X,
  RotateCcw,
} from 'lucide-react'
import { Dialog, AgentIcon, IconButton, Menu, Item, RunStatus } from './controls.jsx'
import { ModelPicker } from './ModelPicker.jsx'
import { Assembly } from './Assembly.jsx'
import { EditBar, StepList } from './Steps.jsx'
import { agentIds, agents, filename, nextAgent, usable } from './model.mjs'
import { limitFor } from './limits.mjs'
import { repeats } from './session.mjs'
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

// A request that ended without a part, with the ways to go on. The composer
// may hold a newer prompt by now, so this shows and sends its own.
function Notice({ notice, text, busy, picker, submit, dismiss }) {
  const { error, interrupted, broken, handOver, limit, job } = notice
  if (job.usedReference)
    return (
      <div className="errorMessage" role="alert">
        <span>
          {error} Check the drawing attachment before sending the prompt again.
          <small className="previousPrompt">{job.query}</small>
        </span>
        <IconButton title="Dismiss" onClick={() => dismiss(notice.id)}>
          <X size={16} />
        </IconButton>
      </div>
    )
  const { limits, provider, status, models, prefs } = picker
  const cost = (id) => (status[id] === 'api' ? ' (pay per use)' : '')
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
            {interrupted && (job.base ? 'From v' + job.base + ' · ' : 'From scratch · ')}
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
            {cost(retryAgent)}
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
              : 'Ask ' + agents[job.provider].name + ' to fix' + cost(job.provider)}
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
            Try with {fallback.name}
            {cost(job.provider)} <ArrowRight size={13} />
          </button>
        )}
        {next && (
          <button className="fix" disabled={busy} onClick={() => again({ using: next })}>
            {next === 'paste' ? 'Continue in another AI chat' : 'Continue with ' + agents[next].name}
            {cost(next)}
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

function SetupBanner({ status, onOpen, onDismiss }) {
  const states = agentIds.map((id) => ({ id, state: status[id] }))
  const checking = states.some(({ state }) => !state || state === 'checking')
  const offline = states.every(({ state }) => state === 'offline')
  const connected = states.some(({ state }) => usable(state))
  if (checking || offline || connected) return null
  const needSignin = states.filter(({ state }) => state === 'signin')
  const message =
    needSignin.length === 1
      ? 'Sign in to ' + agents[needSignin[0].id].name + ' to use your plan here.'
      : needSignin.length > 1
        ? needSignin.length + ' agents installed — sign in to use your plan here.'
        : 'No AI agent connected yet. Connect a plan you already have.'
  return (
    <div className="branch setupBanner" role="status">
      <span>{message}</span>
      <span className="setupActions">
        <button type="button" onClick={onOpen}>
          {needSignin.length ? 'Set up agents' : 'Connect an agent'}
        </button>
        <IconButton title="Dismiss setup reminder" onClick={onDismiss}>
          <X size={14} />
        </IconButton>
      </span>
    </div>
  )
}

export default function Chat({
  hostedDemo,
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
  reference,
  attach,
  chooseReference,
  detach,
  saveComponent,
  steps,
  edit,
}) {
  const [preview, setPreview] = useState(false)
  const [reviewFor, setReviewFor] = useState(null)
  const target = question?.provider ?? provider
  const canReview = ['codex', 'claude'].includes(target) && usable(picker.status[target])
  const review = canReview && reviewFor === project.id + target
  const log = useRef(null)
  const [setupDismissed, setSetupDismissed] = useState(false)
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
    if (text.trim() && !busy) {
      sendPrompt(review)
      if (!edit) setReviewFor(null)
    }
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
                  {hostedDemo
                    ? 'Choose a plate, flange, motor mount, or enclosure. Change dimensions in Recipe.'
                    : 'Describe the part, its dimensions and any features you need. You can switch agents as you go.'}
                </p>
                <h3>Start with an example</h3>
                <Examples choose={chooseExample} />
              </div>
            )}
            {project.turns.map((t) => (
              <article key={t.id}>
                <div className="request">{t.request}</div>
                {t.usedReference && (
                  <small className="inspection">Drawing used · reattach for a new request</small>
                )}
                {t.alternative && !t.recipe && (
                  <small className="alternativeNote">Alternative to v{t.alternative}</small>
                )}
                <div className="agentLine">
                  <AgentIcon id={t.provider} size={20} />
                  <strong>{agents[t.provider].name}</strong>
                  {(t.model || t.effort) && <small>{[t.model, t.effort].filter(Boolean).join(' · ')}</small>}
                  {project.example && t.version && t.version <= 2 ? <small>Example</small> : null}
                </div>
                {t.provider !== 'manual' && <div className="reply">{t.response}</div>}
                {t.inspection && <div className="inspection">{t.inspection}</div>}
                {t.recipe && getPart(t)?.pairs && (
                  <button
                    className="compareAction"
                    disabled={busy}
                    onClick={() => {
                      select(t.version)
                      setTab('recipe')
                    }}
                  >
                    {getPart(t).components.length} parts ·{' '}
                    {getPart(t).pairs.some((p) => p.overlap) ? 'Interference detected' : 'Check clearances'}
                  </button>
                )}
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
                    {t.provider !== 'manual' && !t.usedReference && (
                      <button className="compareAction" disabled={busy} onClick={() => tryAnother(t)}>
                        <GitFork size={14} /> Try another model
                      </button>
                    )}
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
          <>
            {!compare && (
              <button
                className="secondary libraryAction"
                disabled={busy || !!edit}
                onClick={() => openModal('library')}
              >
                <PackagePlus size={15} /> Component library
              </button>
            )}
            {!compare && version && (
              <Assembly key={version.id} part={getPart(version)} save={saveComponent} disabled={busy} />
            )}
            <StepList {...steps} version={version} compare={compare} before={beforeVersion} />
          </>
        )}
      </div>
      <div className="composerZone">
        {!hostedDemo && !setupDismissed && (
          <SetupBanner
            status={picker.status}
            onOpen={() => openModal('settings')}
            onDismiss={() => setSetupDismissed(true)}
          />
        )}
        {edit && <EditBar version={version} {...edit} />}
        {notices.map((notice) => (
          <Notice key={notice.id} {...{ notice, text, busy, picker, submit, dismiss }} />
        ))}
        {question && !run && (
          <div className="branch">
            <span>
              Answering {agents[question.provider].name}
              {picker.status[question.provider] === 'api' && ' (pay per use)'} · alternative to v
              {question.alternative}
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
        {hostedDemo && (
          <small className="demoNote">
            Template demo ·{' '}
            <a className="setupLink" href="../index.html#install">
              Run locally to use AI agents
            </a>
          </small>
        )}
        {canReview && !run && (
          <label className="reviewChoice">
            <input
              type="checkbox"
              checked={review}
              onChange={(e) => setReviewFor(e.target.checked ? project.id + target : null)}
            />
            <span>
              Review &amp; correct <small>Up to 2 extra calls</small>
              {review && (
                <small className="reviewDetail">
                  Sends four model views and measurements to {agents[target].name} for this request.
                  {picker.status[target] === 'api' ? ' API charges apply.' : ''}
                </small>
              )}
            </span>
          </label>
        )}
        {reference && !run && (
          <div className="drawingPreview">
            {reference.jpeg && (
              <button aria-label="Enlarge drawing" onClick={() => setPreview(true)}>
                <img src={'data:image/jpeg;base64,' + reference.jpeg} alt="Drawing preview" />
              </button>
            )}
            <div>
              <strong>{reference.loading ? 'Preparing drawing…' : reference.file.name}</strong>
              {reference.pages > 1 && (
                <span>
                  <button
                    disabled={reference.pageNumber <= 1}
                    onClick={() => attach(reference.file, reference.pageNumber - 1)}
                  >
                    Previous
                  </button>
                  {reference.pageNumber} / {reference.pages}
                  <button
                    disabled={reference.pageNumber >= reference.pages}
                    onClick={() => attach(reference.file, reference.pageNumber + 1)}
                  >
                    Next
                  </button>
                </span>
              )}
              <small>
                {canReview ? 'Sends this image to ' + agents[target].name : 'Select Claude Code or Codex'}
              </small>
            </div>
            <IconButton title="Remove drawing" onClick={detach}>
              <X size={15} />
            </IconButton>
          </div>
        )}
        {preview && reference?.jpeg && (
          <Dialog title="Drawing preview" className="drawingDialog" onClose={() => setPreview(false)}>
            <img src={'data:image/jpeg;base64,' + reference.jpeg} alt="Selected drawing" />
          </Dialog>
        )}
        <form
          className="composer"
          onSubmit={send}
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => {
            e.preventDefault()
            if (!busy && !hostedDemo) attach(e.dataTransfer.files[0])
          }}
        >
          <textarea
            ref={inputRef}
            rows={1}
            value={text}
            onChange={(e) => setText(e.target.value)}
            maxLength={4000}
            aria-label="Design prompt"
            onPaste={(e) => {
              const file = e.clipboardData.files[0]
              if (file && !busy && !hostedDemo) {
                e.preventDefault()
                attach(file)
              }
            }}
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
              {!hostedDemo && (
                <Item icon={<ImagePlus size={16} />} disabled={busy} onClick={chooseReference}>
                  Attach drawing<small>Photo, sketch or PDF page</small>
                </Item>
              )}
              <Item
                icon={<PackagePlus size={16} />}
                disabled={busy || !!edit}
                onClick={() => openModal('library')}
              >
                Component library
              </Item>
              <Item icon={<Boxes size={16} />} onClick={() => openModal('examples')}>
                Example parts
              </Item>
              <Item icon={<FileUp size={16} />} onClick={upload}>
                Import project<small>STEP, STP or GhostCAD JSON</small>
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
                disabled={!text.trim() || busy || !!(reference && (!canReview || reference.loading))}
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
