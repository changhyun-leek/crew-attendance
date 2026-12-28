import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { DndContext, DragOverlay, MouseSensor, TouchSensor, pointerWithin, useDraggable, useDroppable, useSensor, useSensors, type DragEndEvent } from '@dnd-kit/core'
import { Pencil, Plus, Search, Trash2, Undo2, X } from 'lucide-react'
import { applyPlan, isNewcomerCrew, planEdit } from '../supabase/functions/crew-api/rosterEdit'
import { ADMIN_NAME, nameKey } from '../supabase/functions/crew-api/rosterPlan'
import { api } from './lib/api'
import { message, summaryText } from './RosterPanel'
import type { BoardState, RosterEdit, RosterHistoryItem } from './types'

type Kind = 'teacher' | 'student'
type Item = { kind: Kind; id: string; name: string }
type Dialog =
  | { type: 'move'; item: Item }
  | { type: 'share'; profileId: string; crewId: string }
  | { type: 'remove'; item: Item }
  | { type: 'add'; kind: Kind; crewId?: string }
  | { type: 'crew'; crewId?: string }
  | { type: 'end-crew'; crewId: string }
  | { type: 'restore'; membershipId: string }

const NONE = 'none'
const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name, 'ko')

function Sheet({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const panel = useRef<HTMLElement>(null)
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null
    if (!panel.current?.contains(document.activeElement)) panel.current?.focus()
    const close = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose() }
    document.addEventListener('keydown', close)
    return () => { document.removeEventListener('keydown', close); before?.focus() }
  }, [])
  return <div className="modal-backdrop" onClick={(event) => { if (event.target === event.currentTarget) onClose() }}>
    <section className="small-dialog board-dialog" role="dialog" aria-modal="true" aria-label={title} tabIndex={-1} ref={panel}>
      <button className="icon-button board-dialog-close" onClick={onClose} aria-label="닫기"><X /></button>
      <h2>{title}</h2>{children}
    </section></div>
}

function Chip({ item, note, disabled, faded, found, onOpen, onRemove }: { item: Item; note?: string; disabled: boolean; faded: boolean; found: boolean; onOpen: () => void; onRemove?: () => void }) {
  const { setNodeRef, listeners, isDragging } = useDraggable({ id: item.kind + ':' + item.id, data: item, disabled })
  return <li ref={setNodeRef} className={['board-chip', item.kind, isDragging && 'dragging', faded && 'faded', found && 'found'].filter(Boolean).join(' ')}>
    <button type="button" className="board-name" disabled={disabled} {...listeners} onClick={onOpen} aria-label={`${item.name} 옮기기`}>{item.name}{note && <small>{note}</small>}</button>
    {onRemove && <button type="button" className="board-remove" disabled={disabled} onClick={onRemove} aria-label={`${item.name} 빼기`} title="빼기"><Trash2 /></button>}
  </li>
}

function Drop({ id, dragging, accepts, className, children }: { id: string; dragging: Item | null; accepts: boolean; className: string; children: ReactNode }) {
  const { setNodeRef, isOver } = useDroppable({ id, disabled: !accepts })
  return <article ref={setNodeRef} id={'crew-' + id} className={[className, dragging && accepts && 'can-drop', isOver && 'over'].filter(Boolean).join(' ')}>{children}</article>
}

export function RosterBoard({ myId }: { myId: string }) {
  const [state, setState] = useState<BoardState | null>(null)
  const [history, setHistory] = useState<RosterHistoryItem[]>([])
  const [dialog, setDialog] = useState<Dialog | null>(null)
  const [dragging, setDragging] = useState<Item | null>(null)
  const [search, setSearch] = useState('')
  const [draft, setDraft] = useState('')
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')
  const sensors = useSensors(useSensor(MouseSensor, { activationConstraint: { distance: 6 } }), useSensor(TouchSensor, { activationConstraint: { delay: 220, tolerance: 8 } }))

  async function load() {
    const [nextState, nextHistory] = await Promise.all([api.rosterState(), api.rosterHistory()])
    setState(nextState); setHistory(nextHistory)
  }
  useEffect(() => { load().catch((reason) => setError(message(reason, '명단을 불러오지 못했습니다.'))) }, [])

  function open(next: Dialog, value = '') { setDraft(value); setError(''); setDialog(next) }

  async function edit(change: RosterEdit) {
    if (!state || busy) return
    setError(''); setNotice(''); setBusy(true)
    const before = state
    try {
      // 규칙에 어긋나면 서버에 보내기 전에 바로 알려준다.
      setState(applyPlan(before, planEdit(change, before, myId, () => crypto.randomUUID()).plan, () => crypto.randomUUID()))
      setDialog(null)
      const result = await api.rosterEdit(change)
      setState(result.state); setNotice(result.label)
      setHistory(await api.rosterHistory().catch(() => history))
    } catch (reason) {
      setState(before); setError(message(reason, '저장하지 못했습니다.'))
      if (reason instanceof Error && reason.message.includes('그사이')) await load().catch(() => undefined)
    } finally { setBusy(false) }
  }

  const latest = history.find((item) => !item.undone)
  async function undo() {
    if (!latest || busy || !window.confirm(`되돌릴까요?\n${summaryText(latest.summary)}`)) return
    setError(''); setNotice(''); setBusy(true)
    try { await api.rosterUndo(latest.id); await load(); setNotice('되돌렸습니다: ' + summaryText(latest.summary)) }
    catch (reason) { setError(message(reason, '되돌리지 못했습니다.')) }
    finally { setBusy(false) }
  }

  if (!state) return error ? <p className="inline-error" role="alert">{error}</p> : <p role="status">명단을 불러오는 중…</p>

  const people = state.staff.filter((person) => person.active)
  const person = (id: string) => people.find((item) => item.id === id)
  const crews = state.crews.filter((crew) => crew.active).sort((a, b) => Number(isNewcomerCrew(b.name)) - Number(isNewcomerCrew(a.name)) || byName(a, b))
  const crewName = (id?: string) => crews.find((crew) => crew.id === id)?.name ?? ''
  const teachersOf = (crewId: string) => state.assignments.filter((item) => item.crewId === crewId && person(item.profileId)).sort((a, b) => Number(b.primary) - Number(a.primary))
  const crewIdOf = (item: Item) => item.kind === 'teacher' ? state.assignments.find((assignment) => assignment.profileId === item.id)?.crewId : state.students.find((student) => student.id === item.id)?.crewId
  const free = people.filter((item) => item.name !== ADMIN_NAME && !state.assignments.some((assignment) => assignment.profileId === item.id)).sort((a, b) => a.role.localeCompare(b.role) || byName(a, b))
  const query = nameKey(search)
  const matches = (name: string) => !!query && nameKey(name).includes(query)
  const removed = state.staff.filter((item) => !item.active).sort(byName)
  const noTeacher = crews.filter((crew) => !isNewcomerCrew(crew.name) && !teachersOf(crew.id).length)
  const idle = free.filter((item) => item.role === 'teacher')
  const sameNames = [...new Set(state.students.map((student) => student.name).filter((name, index, all) => all.indexOf(name) !== index))]
  const executives = people.filter((item) => item.role === 'executive' && item.name !== ADMIN_NAME)

  function place(item: Item, crewId: string) {
    if (crewIdOf(item) === crewId || (crewId === NONE && !crewIdOf(item))) return
    if (item.kind === 'student') return crewId === NONE ? undefined : void edit({ kind: 'move-student', membershipId: item.id, crewId })
    if (crewId === NONE) return void edit({ kind: 'place-teacher', profileId: item.id, crewId: null })
    if (teachersOf(crewId).length) return open({ type: 'share', profileId: item.id, crewId })
    void edit({ kind: 'place-teacher', profileId: item.id, crewId })
  }

  function drop(event: DragEndEvent) {
    const item = event.active.data.current as Item | undefined
    setDragging(null)
    if (item && event.over) place(item, String(event.over.id))
  }

  const chip = (item: Item, note?: string) => <Chip key={item.id} item={item} note={note} disabled={busy} faded={!!query && !matches(item.name)} found={matches(item.name)}
    onOpen={() => open({ type: 'move', item })} onRemove={item.id === myId ? undefined : () => open({ type: 'remove', item })} />

  function submitName(event: FormEvent, change: (name: string) => RosterEdit) { event.preventDefault(); void edit(change(draft)) }

  const problem = error && <p className="inline-error" role="alert">{error}</p>
  const leftMatch = dialog?.type === 'add' && dialog.kind === 'student' ? state.left.filter((student) => draft.trim().length > 1 && nameKey(student.name) === nameKey(draft)) : []

  return <section className="roster-board" aria-label="명단 편집">
    <div className="board-toolbar">
      <label className="board-search"><Search aria-hidden="true" /><input aria-label="이름 찾기" placeholder="이름 찾기" value={search} onChange={(event) => setSearch(event.target.value)} /></label>
      <button className="secondary-button" disabled={busy} onClick={() => open({ type: 'add', kind: 'teacher' })}><Plus /> 선생님</button>
      <button className="secondary-button" disabled={busy} onClick={() => open({ type: 'crew' })}><Plus /> 크루</button>
      <button className="secondary-button" disabled={busy || !latest} onClick={() => void undo()}><Undo2 /> 되돌리기</button>
    </div>
    <p className="board-help"><span className="mouse">이름을 끌어 다른 크루에 놓으면 바로 저장됩니다.</span><span className="touch">이름을 누르고 옮길 크루를 고르세요. 꾹 눌러 끌어도 됩니다. 바로 저장됩니다.</span></p>
    {query && !state.students.some((item) => matches(item.name)) && !people.some((item) => matches(item.name)) && <p role="status">‘{search.trim()}’ 이름이 지금 명단에 없습니다.</p>}
    {!dialog && problem}
    {(busy || notice) && <div className="board-toast" role="status"><span>{busy ? '저장 중…' : notice}</span>{!busy && latest && !notice.startsWith('되돌렸') && <button onClick={() => void undo()}>되돌리기</button>}</div>}

    {(!!noTeacher.length || !!idle.length || !!sameNames.length || executives.length < 2) && <div className="board-check"><strong>손봐야 할 곳</strong><ul>
      {!!noTeacher.length && <li>담당 선생님이 없는 크루: {noTeacher.map((crew) => <a key={crew.id} href={'#crew-' + crew.id} onClick={(event) => { event.preventDefault(); document.getElementById('crew-' + crew.id)?.scrollIntoView({ behavior: 'smooth', block: 'center' }) }}>{crew.name}</a>)}</li>}
      {!!idle.length && <li>크루가 없는 선생님 {idle.length}명: {idle.map((item) => item.name).join(', ')}</li>}
      {!!sameNames.length && <li>이름이 같은 학생: {sameNames.join(', ')}. 이름 뒤에 a, b를 붙이면 헷갈리지 않습니다.</li>}
      {executives.length < 2 && <li>{executives.length ? '임원이 한 명뿐입니다.' : '임원이 없습니다.'} 두 명 이상 두면 한 분이 안 계셔도 명단을 고칠 수 있습니다.</li>}
    </ul></div>}

    <DndContext sensors={sensors} collisionDetection={pointerWithin} onDragStart={(event) => { setNotice(''); setDragging(event.active.data.current as Item) }} onDragCancel={() => setDragging(null)} onDragEnd={drop}>
      <Drop id={NONE} dragging={dragging} accepts={dragging?.kind !== 'student'} className="board-crew board-free">
        <header><h2>크루를 맡지 않은 선생님</h2></header>
        <ul>{free.map((item) => chip({ kind: 'teacher', id: item.id, name: item.name }, item.role === 'executive' ? '임원' : undefined))}</ul>
        {!free.length && <p>모든 선생님이 크루를 맡고 있습니다.</p>}
      </Drop>
      <div className="board-crews">{crews.map((crew) => {
        const newcomers = isNewcomerCrew(crew.name)
        const teachers = teachersOf(crew.id)
        const students = state.students.filter((student) => student.crewId === crew.id)
        return <Drop key={crew.id} id={crew.id} dragging={dragging} accepts={!(newcomers && dragging?.kind === 'teacher')} className="board-crew">
          <header><h2>{crew.name}</h2><small>{students.length}명</small>
            {!newcomers && <button className="icon-button" disabled={busy} onClick={() => open({ type: 'crew', crewId: crew.id }, crew.name)} aria-label={`${crew.name} 이름 바꾸기`} title="크루 이름 바꾸기"><Pencil /></button>}
            {!newcomers && !students.length && <button className="icon-button" disabled={busy} onClick={() => open({ type: 'end-crew', crewId: crew.id })} aria-label={`${crew.name} 없애기`} title="크루 없애기"><Trash2 /></button>}</header>
          {!newcomers && <ul className="board-teachers">{teachers.map((item) => chip({ kind: 'teacher', id: item.profileId, name: person(item.profileId)!.name }, item.primary ? '선생님' : '함께'))}
            <li><button className={teachers.length ? 'board-add' : 'board-add needed'} disabled={busy} onClick={() => open({ type: 'add', kind: 'teacher', crewId: crew.id })} aria-label={`${crew.name}에 선생님 넣기`}><Plus />{teachers.length ? '' : '선생님 넣기'}</button></li></ul>}
          <ul>{students.map((student) => chip({ kind: 'student', id: student.id, name: student.name }, student.status === 'long_absence' ? '장기결석' : undefined))}
            <li><button className="board-add" disabled={busy} onClick={() => open({ type: 'add', kind: 'student', crewId: crew.id })} aria-label={`${crew.name}에 학생 넣기`}><Plus />학생</button></li></ul>
        </Drop>
      })}</div>
      <DragOverlay>{dragging && <div className={'board-chip board-lift ' + dragging.kind}><span className="board-name">{dragging.name}</span></div>}</DragOverlay>
    </DndContext>

    {(!!removed.length || !!state.left.length) && <details className="board-removed"><summary>빠진 사람 다시 넣기 (선생님 {removed.length}명, 학생 {state.left.length}명)</summary>
      {!!removed.length && <><h3>선생님</h3><ul>{removed.map((item) => <li key={item.id}><span>{item.name}</span><button disabled={busy} onClick={() => void edit({ kind: 'add-teacher', name: item.name, role: item.role })}>다시 넣기</button></li>)}</ul></>}
      {!!state.left.length && <><h3>학생</h3><ul>{state.left.map((item) => <li key={item.id}><span>{item.name}<small>{item.crew}</small></span><button disabled={busy} onClick={() => open({ type: 'restore', membershipId: item.id })}>다시 넣기</button></li>)}</ul></>}
    </details>}

    {dialog?.type === 'move' && (() => {
      const { item } = dialog
      const current = crewIdOf(item)
      const role = item.kind === 'teacher' ? person(item.id)?.role : undefined
      return <Sheet title={`${item.name} ${item.kind === 'teacher' ? '선생님' : '학생'}을 어디로 옮길까요?`} onClose={() => setDialog(null)}>
        {problem}
        <div className="board-choices">{crews.filter((crew) => !(item.kind === 'teacher' && isNewcomerCrew(crew.name))).map((crew) => <button key={crew.id} disabled={busy || crew.id === current} onClick={() => { setDialog(null); place(item, crew.id) }}>{crew.name}{crew.id === current && ' (지금)'}</button>)}
          {item.kind === 'teacher' && current && <button disabled={busy} onClick={() => { setDialog(null); place(item, NONE) }}>크루를 맡지 않음</button>}</div>
        {role && item.id !== myId && <button className="secondary-button" disabled={busy} onClick={() => void edit({ kind: 'set-role', profileId: item.id, role: role === 'executive' ? 'teacher' : 'executive' })}>{role === 'executive' ? '임원에서 담당교사로 바꾸기' : '임원으로 지정하기'}</button>}
      </Sheet>
    })()}

    {dialog?.type === 'share' && (() => {
      const mover = person(dialog.profileId)!
      const owner = person(teachersOf(dialog.crewId)[0].profileId)!
      const from = state.assignments.find((item) => item.profileId === mover.id)?.crewId
      return <Sheet title={`${crewName(dialog.crewId)}는 ${owner.name} 선생님이 맡고 있습니다`} onClose={() => setDialog(null)}>
        {problem}
        <div className="board-options">
          <button disabled={busy} onClick={() => void edit({ kind: 'place-teacher', profileId: mover.id, crewId: dialog.crewId, mode: 'swap' })}><strong>{from ? '서로 자리 바꾸기' : `${mover.name} 선생님으로 바꾸기`}</strong><small>{from ? `${owner.name} 선생님은 ${crewName(from)}로 갑니다.` : `${owner.name} 선생님은 맡은 크루가 없게 됩니다.`}</small></button>
          <button disabled={busy} onClick={() => void edit({ kind: 'place-teacher', profileId: mover.id, crewId: dialog.crewId, mode: 'join' })}><strong>두 분이 함께 맡기</strong><small>{owner.name} 선생님이 그대로 담당이고, {mover.name} 선생님도 출석을 체크합니다.</small></button>
          <button disabled={busy} onClick={() => setDialog(null)}><strong>그만두기</strong></button>
        </div></Sheet>
    })()}

    {dialog?.type === 'remove' && (() => {
      const { item } = dialog
      const from = crewName(crewIdOf(item))
      return <Sheet title={`${item.name} ${item.kind === 'teacher' ? '선생님' : '학생'}을 명단에서 뺄까요?`} onClose={() => setDialog(null)}>
        <p>{item.kind === 'teacher' ? `로그인 목록에서 사라져 앱에 들어올 수 없게 됩니다.${from ? ` ${from}의 담당에서도 빠집니다.` : ''}` : `${from} 출석부에서 사라집니다.`}</p>
        <p>지난 출석 기록은 남습니다. 나중에 아래 ‘빠진 사람 다시 넣기’에서 되살릴 수 있습니다.</p>
        {problem}
        <div className="board-confirm"><button className="secondary-button" disabled={busy} onClick={() => setDialog(null)}>취소</button>
          <button className="board-danger" disabled={busy} onClick={() => void edit(item.kind === 'teacher' ? { kind: 'remove-teacher', profileId: item.id } : { kind: 'remove-student', membershipId: item.id })}><Trash2 /> 네, 뺍니다</button></div>
      </Sheet>
    })()}

    {dialog?.type === 'add' && (() => {
      const { kind, crewId } = dialog
      return <Sheet title={kind === 'teacher' ? (crewId ? `${crewName(crewId)}에 선생님 넣기` : '새 선생님 넣기') : `${crewName(crewId)}에 학생 넣기`} onClose={() => setDialog(null)}>
        {kind === 'teacher' && crewId && !!free.length && <><p>이미 있는 선생님 중에서 고르기</p>
          <div className="board-choices">{free.map((item) => <button key={item.id} disabled={busy} onClick={() => { setDialog(null); place({ kind, id: item.id, name: item.name }, crewId) }}>{item.name}</button>)}</div></>}
        <form className="board-form" onSubmit={(event) => submitName(event, (name) => kind === 'teacher' ? { kind: 'add-teacher', name, crewId } : { kind: 'add-student', name, crewId: crewId! })}>
          <label>{kind === 'teacher' ? '새 선생님 이름' : '학생 이름'}<input autoFocus={!(kind === 'teacher' && crewId)} required minLength={2} maxLength={30} value={draft} onChange={(event) => setDraft(event.target.value)} /></label>
          <button className="primary-button" disabled={busy}>넣기</button></form>
        {leftMatch.map((student) => <button key={student.id} className="secondary-button" disabled={busy} onClick={() => void edit({ kind: 'restore-student', membershipId: student.id, crewId: crewId! })}>전에 {student.crew}에 있던 {student.name} 학생 다시 넣기</button>)}
        {problem}
      </Sheet>
    })()}

    {dialog?.type === 'crew' && <Sheet title={dialog.crewId ? '크루 이름 바꾸기' : '새 크루 만들기'} onClose={() => setDialog(null)}>
      <form className="board-form" onSubmit={(event) => submitName(event, (name) => dialog.crewId ? { kind: 'rename-crew', crewId: dialog.crewId, name } : { kind: 'add-crew', name })}>
        <label>크루 이름<input autoFocus required minLength={2} maxLength={30} placeholder="예: 홍길동크루" value={draft} onChange={(event) => setDraft(event.target.value)} /></label>
        <button className="primary-button" disabled={busy}>{dialog.crewId ? '바꾸기' : '만들기'}</button></form>{problem}</Sheet>}

    {dialog?.type === 'end-crew' && <Sheet title={`${crewName(dialog.crewId)}를 없앨까요?`} onClose={() => setDialog(null)}>
      <p>담당 선생님은 명단에 남고, 지난 출석 기록도 남습니다.</p>{problem}
      <div className="board-confirm"><button className="secondary-button" onClick={() => setDialog(null)}>취소</button><button className="board-danger" disabled={busy} onClick={() => void edit({ kind: 'end-crew', crewId: dialog.crewId })}><Trash2 /> 네, 없앱니다</button></div></Sheet>}

    {dialog?.type === 'restore' && <Sheet title={`${state.left.find((item) => item.id === dialog.membershipId)?.name ?? ''} 학생을 어느 크루에 넣을까요?`} onClose={() => setDialog(null)}>{problem}
      <div className="board-choices">{crews.map((crew) => <button key={crew.id} disabled={busy} onClick={() => void edit({ kind: 'restore-student', membershipId: dialog.membershipId, crewId: crew.id })}>{crew.name}</button>)}</div></Sheet>}
  </section>
}
