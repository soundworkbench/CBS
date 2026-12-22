import * as React from 'react'
import { AlertTriangle, ClipboardList, MessageSquarePlus, Pause, Phone, Play } from 'lucide-react'
import { Button, Checkbox, Input, Textarea } from './controls'
import type { TimelineItem } from './records'
import { useDraftSubmission, type DraftSubmission } from './use-draft-submission'

const types = [
  { kind: '跟进记录', label: '记跟进', icon: MessageSquarePlus, hint: '记录沟通结果和下一步…' },
  { kind: '通话纪要', label: '通话纪要', icon: Phone, hint: '记录客户需求与通话结论…' },
  { kind: '任务', label: '建任务', icon: ClipboardList, hint: '描述任务和交付要求…' },
  { kind: '跨部门卡点', label: '提卡点', icon: AlertTriangle, hint: '说明阻塞原因和所需协助…' },
] as const

export interface ActivityEntry extends TimelineItem {
  kind: typeof types[number]['kind']
  content: string
  followUpAt?: string
  owner?: string
}

export interface ActivityComposerProps {
  actor: string
  /** Reject or resolve false to keep the activity open for retry. */
  onSubmit(entry: ActivityEntry): DraftSubmission
}

export function ActivityComposer({ actor, onSubmit }: ActivityComposerProps) {
  const [type, setType] = React.useState<typeof types[number]>()
  const [content, setContent] = React.useState('')
  const [owner, setOwner] = React.useState('')
  const [followUpAt, setFollowUpAt] = React.useState('')
  const editor = React.useRef<HTMLTextAreaElement>(null)
  const submission = useDraftSubmission(editor)
  const trigger = React.useRef<HTMLButtonElement | null>(null)
  const prefix = React.useId()
  const serial = React.useRef(0)

  React.useEffect(() => {
    if (type) editor.current?.focus()
    else trigger.current?.focus()
  }, [type])

  function collapse() {
    submission.reset()
    setType(undefined)
  }

  function submit(event: React.FormEvent) {
    event.preventDefault()
    const text = content.trim()
    if (!type || !text || submission.pending) return
    const now = new Date()
    const assignee = owner.trim()
    const entry: ActivityEntry = {
      id: prefix + '-' + now.getTime() + '-' + ++serial.current, actor, kind: type.kind, role: type.kind,
      status: type.kind === '跟进记录' ? 'comment' : 'info',
      dateTime: now.toISOString(),
      time: now.toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }),
      content: text, owner: assignee || undefined, followUpAt: followUpAt || undefined,
      detail: <>
        <div className="sw-rc-activity-text">{text}</div>
        {assignee && <span className="sw-rc-tag">负责人 {assignee}</span>}
        {followUpAt && <time className="sw-rc-tag" dateTime={followUpAt}>下次跟进 {followUpAt.replace('T', ' ')}</time>}
      </>,
    }
    submission.submit(() => onSubmit(entry), () => {
      setContent('')
      setOwner('')
      setFollowUpAt('')
      collapse()
    })
  }

  return <form className="sw-rc-composer" data-slot="activity-composer" aria-label="新增活动"
    aria-busy={submission.pending} onSubmit={submit}>
    <div role="group" aria-label="记录类型" className="sw-rc-kinds">
      {types.map(option => <Button key={option.kind} variant="ghost" size="sm"
        disabled={submission.pending} aria-pressed={type === option} onClick={event => {
          trigger.current = event.currentTarget
          setType(option)
          if (type === option) editor.current?.focus()
        }}>
        <option.icon size={15} aria-hidden />{option.label}
      </Button>)}
    </div>
    {type && <>
      <Textarea ref={editor} name="activity" rows={2} maxLength={500} autoComplete="off"
        readOnly={submission.pending} aria-describedby={submission.failed ? prefix : undefined}
        aria-label={type.kind} placeholder={type.hint} value={content} onChange={event => setContent(event.target.value)} />
      {submission.failed && <span id={prefix} role="alert" aria-live="polite">保存失败，草稿已保留，请重试</span>}
      <div className="sw-rc-followup">
        <label>下次跟进<Input name="followUpAt" type="datetime-local" value={followUpAt} readOnly={submission.pending}
          onChange={event => setFollowUpAt(event.target.value)} /></label>
        <label>负责人<Input name="owner" autoComplete="off" value={owner} maxLength={40} readOnly={submission.pending}
          placeholder="如交付组…" onChange={event => setOwner(event.target.value)} /></label>
        <div>
          <Button size="sm" variant="ghost" disabled={submission.pending} onClick={collapse}>收起</Button>
          <Button size="sm" type="submit" disabled={submission.pending || !content.trim()}>
            {submission.pending ? '保存中…' : '保存' + type.kind}
          </Button>
        </div>
      </div>
    </>}
  </form>
}

export interface AudioSummaryCardProps {
  audioUrl?: string
  durationSeconds?: number
  points: readonly string[]
  actions?: readonly { id: string; label: string; checked?: boolean }[]
  onActionChange?(id: string, checked: boolean): void
}

function clock(seconds: number) {
  const value = Number.isFinite(seconds) ? Math.max(0, Math.floor(seconds)) : 0
  return Math.floor(value / 60) + ':' + String(value % 60).padStart(2, '0')
}

function CallPlayer({ src, durationSeconds = 0 }: { src: string; durationSeconds?: number }) {
  const player = React.useRef<HTMLAudioElement>(null)
  const [duration, setDuration] = React.useState(durationSeconds)
  const [position, setPosition] = React.useState(0)
  const [playing, setPlaying] = React.useState(false)
  const [speed, setSpeed] = React.useState(1)
  const [failed, setFailed] = React.useState(false)

  return <div className="sw-rc-player">
    <audio ref={player} src={src} preload="metadata"
      onDurationChange={({ currentTarget }) => {
        if (Number.isFinite(currentTarget.duration)) setDuration(currentTarget.duration)
      }}
      onTimeUpdate={({ currentTarget }) => setPosition(currentTarget.currentTime)}
      onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)} onEnded={() => setPlaying(false)}
      onError={() => { setPlaying(false); setFailed(true) }} />
    <Button size="icon-sm" variant="ghost" aria-label={playing ? '暂停录音' : '播放录音'}
      onClick={() => {
        const audio = player.current!
        setFailed(false)
        if (playing) audio.pause()
        else audio.play().catch(() => { setPlaying(false); setFailed(true) })
      }}>
      {playing ? <Pause size={16} aria-hidden /> : <Play size={16} aria-hidden />}
    </Button>
    <input type="range" min={0} max={duration} step="any" disabled={!duration}
      aria-label="录音进度" aria-valuetext={clock(position)} value={position}
      onChange={event => {
        const next = event.currentTarget.valueAsNumber
        player.current!.currentTime = next
        setPosition(next)
      }} />
    <span>{clock(position)} / {clock(duration)}</span>
    <Button size="sm" variant="ghost" aria-label={'播放倍速 ' + speed + ' 倍'} onClick={() => {
      const next = speed === 2 ? 1 : speed + .25
      player.current!.playbackRate = next
      setSpeed(next)
    }}>{speed}×</Button>
    {failed && <span role="alert">录音播放失败，请重试</span>}
  </div>
}

export function AudioSummaryCard({ audioUrl, durationSeconds, points, actions, onActionChange }: AudioSummaryCardProps) {
  return <section className="sw-rc-audio" data-slot="audio-summary-card" aria-label="通话 AI 纪要">
    <header><strong>AI 通话纪要</strong>
      {!audioUrl && durationSeconds != null && <span>通话时长 {clock(durationSeconds)}</span>}
    </header>
    {audioUrl && <CallPlayer key={audioUrl} src={audioUrl} durationSeconds={durationSeconds} />}
    {points.length > 0 && <dl>
      {points.map((point, index) => <div key={index}>
        <dt>要点 {index + 1}</dt><dd>{point}</dd>
      </div>)}
    </dl>}
    {!!actions?.length && <div role="group" aria-label="关键行动项" className="sw-rc-action-items">
      {actions.map(({ id, label, checked }) => <label key={id}>
        <Checkbox aria-label={label} checked={checked}
          onCheckedChange={next => onActionChange?.(id, next === true)} />
        <span>{label}</span>
      </label>)}
    </div>}
  </section>
}
