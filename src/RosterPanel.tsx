import { useEffect, useState, type ChangeEvent } from 'react'
import { Check, Download, Upload } from 'lucide-react'
import { ADMIN_NAME, findPerson } from '../supabase/functions/crew-api/rosterPlan'
import { api, isDemoMode } from './lib/api'
import { csvRows, parseRoster } from './lib/rosterParse'
import { parseStaffText } from './lib/rosterSections'
import type { AnnualCrew, RosterChanges, RosterHistoryItem, RosterInput, RosterPreview, RosterState } from './types'

type Staff = NonNullable<RosterInput['staff']>
export const message = (reason: unknown, fallback: string) => reason instanceof Error ? reason.message : fallback
const when = (value: string) => new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value))

export function summaryText(changes: RosterChanges | { label: string }): string {
  if ('label' in changes) return changes.label
  const parts = [
    changes.staffAdded.length && `교사 추가 ${changes.staffAdded.length}`, changes.staffRemoved.length && `교사 제외 ${changes.staffRemoved.length}`,
    changes.roleChanges.length && `역할 변경 ${changes.roleChanges.length}`, changes.crews.filter((crew) => crew.isNew).length && (changes.newYear ? `${changes.year}년 크루 ${changes.crews.length}개로 전체 교체` : `새 크루 ${changes.crews.filter((crew) => crew.isNew).length}`),
    !changes.newYear && changes.crewsEnded.length && `없어지는 크루 ${changes.crewsEnded.length}`, changes.studentsAdded.length && `학생 추가 ${changes.studentsAdded.length}`,
    changes.studentsMoved.length && `크루 이동 ${changes.studentsMoved.length}`, changes.studentsLeft.length && `학생 제외 ${changes.studentsLeft.length}`,
  ].filter(Boolean)
  return parts.join(' · ')
}

function ChangeList({ title, items, open = false }: { title: string; items: string[]; open?: boolean }) {
  if (!items.length) return null
  return <details open={open}><summary>{title} {items.length}명</summary><p>{items.join(', ')}</p></details>
}

export function RosterPanel() {
  const [state, setState] = useState<RosterState | null>(null)
  const [history, setHistory] = useState<RosterHistoryItem[]>([])
  const [year, setYear] = useState(0)
  const [staff, setStaff] = useState<Staff | null>(null)
  const [crews, setCrews] = useState<AnnualCrew[] | null>(null)
  const [source, setSource] = useState('')
  const [text, setText] = useState('')
  const [issues, setIssues] = useState<string[]>([])
  const [notes, setNotes] = useState<string[]>([])
  const [preview, setPreview] = useState<RosterPreview | null>(null)
  const [done, setDone] = useState('')
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')

  async function load() {
    try {
      const [nextState, nextHistory] = await Promise.all([api.rosterState(), api.rosterHistory()])
      setState(nextState); setHistory(nextHistory)
    } catch (reason) { setError(message(reason, '현재 명단을 불러오지 못했습니다.')) }
  }
  useEffect(() => { void load() }, [])

  const activeStaff = state?.staff.filter((person) => person.active) ?? []
  const currentYear = Math.max(0, ...(state?.crews.filter((crew) => crew.active).map((crew) => crew.year) ?? []))
  // 교사 명단도 함께 바꾸는 중이면 새 명단에서 담당교사를 고른다.
  const choices = [...new Set((staff ? [...staff, ...activeStaff.filter((person) => person.name === ADMIN_NAME)] : activeStaff).map((person) => person.name))]
  const known = (name: string) => { try { return findPerson(choices.map((item) => ({ name: item })), name)?.name } catch { return undefined } }

  function clearReview() { setPreview(null); setDone(''); setError('') }
  function reset() { clearReview(); setStaff(null); setCrews(null); setSource(''); setIssues([]); setNotes([]) }

  async function accept(parsed: ReturnType<typeof parseRoster>, label: string) {
    const nextStaff = parsed.staffListed ? parsed.staff.map(({ name, role }) => ({ name, role })) : null
    const nextCrews = parsed.crews.length ? parsed.crews : null
    if (!nextStaff && !nextCrews && !parsed.issues.length) throw new Error('교사나 학생 이름을 찾지 못했습니다. 아래 안내의 양식을 확인해주세요.')
    setSource(label); setStaff(nextStaff); setCrews(nextCrews); setIssues(parsed.issues); setNotes(parsed.notes)
    const nextYear = parsed.year ?? currentYear
    setYear(nextYear)
    if (!parsed.issues.length) await makePreview({ year: nextYear, staff: nextStaff, crews: nextCrews })
  }

  async function read(event: ChangeEvent<HTMLInputElement>) {
    const selected = Array.from(event.target.files ?? [])
    event.target.value = ''
    if (!selected.length) return
    reset(); setBusy('파일을 읽는 중…')
    try {
      if (selected.length > 6) throw new Error('파일은 6개까지 함께 올릴 수 있습니다.')
      const { readRosterFile } = await import('./lib/rosterFile')
      const files = []
      for (const file of selected) {
        try { files.push(await readRosterFile(file)) }
        catch (reason) { throw new Error(file.name + ' · ' + message(reason, '파일을 읽지 못했습니다.')) }
      }
      await accept(parseRoster(files), selected.map((file) => file.name).join(' · '))
    } catch (reason) { setError(message(reason, '파일을 읽지 못했습니다.')) }
    finally { setBusy('') }
  }

  async function readText() {
    reset()
    try {
      const rows = csvRows(text)
      const table = text.includes('\t') || /(^|\n)[^\n]*(이름|성명)[^\n]*,/.test(text) ? parseRoster([{ fileName: '붙여넣은 명단', tables: [rows.map((row) => row.map((cell) => cell.trim()))] }]) : null
      if (table && (table.staffListed || table.crews.length)) return await accept(table, '붙여넣은 명단')
      const people = parseStaffText(text)
      if (!people.length) throw new Error("이름을 찾지 못했습니다. '임원' 또는 '교사'라고 적은 줄 아래에 이름을 넣어주세요.")
      setSource('붙여넣은 교사 명단'); setStaff(people)
      await makePreview({ year, staff: people, crews: null })
    } catch (reason) { setError(message(reason, '붙여넣은 글을 읽지 못했습니다.')) }
  }

  function changeTeacher(index: number, teacherName: string) {
    if (!crews) return
    const next = crews.map((crew, position) => position === index ? { ...crew, teacherName } : crew)
    setCrews(next); void makePreview({ year, staff, crews: next })
  }

  async function makePreview(input: RosterInput) {
    clearReview(); setBusy('현재 명단과 비교하는 중…')
    try { setPreview(await api.rosterPreview(input)) }
    catch (reason) { setError(message(reason, '비교하지 못했습니다.')) }
    finally { setBusy('') }
  }

  async function apply() {
    if (!preview || busy || !window.confirm(`명단을 바꿀까요?\n${summaryText(preview.changes)}`)) return
    setError(''); setBusy('명단을 바꾸는 중…')
    try {
      await api.rosterApply({ year, staff, crews }, preview.revision)
      reset(); setText('')
      setDone(isDemoMode ? '연습이 끝났습니다. 실제 명단은 바뀌지 않았습니다.' : '명단을 바꿨습니다. 로그인 목록에도 바로 반영됩니다.')
      await load()
    } catch (reason) { setError(message(reason, '명단을 바꾸지 못했습니다.')) }
    finally { setBusy('') }
  }

  async function undo(item: RosterHistoryItem) {
    if (busy || !window.confirm(`${when(item.appliedAt)}에 바꾼 명단을 바꾸기 전으로 되돌릴까요?`)) return
    clearReview(); setBusy('이전 명단으로 되돌리는 중…')
    try { await api.rosterUndo(item.id); setDone('이전 명단으로 되돌렸습니다.'); await load() }
    catch (reason) { setError(message(reason, '되돌리지 못했습니다.')) }
    finally { setBusy('') }
  }

  async function download() {
    if (!state) return
    try { (await import('./lib/registryXlsx')).downloadRoster(state) }
    catch (reason) { setError(message(reason, '명단을 내려받지 못했습니다.')) }
  }

  const changes = preview?.changes
  const latest = history.find((item) => !item.undone)
  const nothing = !!changes && !summaryText(changes)

  const missingTeacher = crews?.filter((crew) => !crew.teacherName && crew.name !== '새가족').length ?? 0
  return <section className="annual-roster" aria-label="명단 교체">
    <label className="roster-file roster-drop"><Upload /><span>{source ? '다른 명단 파일 넣기' : '명단 파일 넣기'}<small>평소 쓰는 크루 편성표 엑셀을 그대로 넣으세요. 확인 버튼을 누르기 전에는 바뀌지 않습니다.</small></span><input aria-label="명단 파일 넣기" type="file" accept=".pdf,.xlsx,.csv" multiple disabled={!!busy || !state} onChange={(event) => void read(event)} /></label>
    {!source && <div className="roster-other">
      <details className="roster-check"><summary>교사 명단은 글로 붙여넣어도 됩니다</summary>
        <p>한글 문서에서 복사한 명단을 그대로 붙여넣으세요. ‘임원’, ‘교사’처럼 구분이 적힌 줄이 있어야 합니다.</p>
        <textarea aria-label="교사 명단 붙여넣기" rows={7} value={text} disabled={!!busy} onChange={(event) => setText(event.target.value)} placeholder={'임원\n홍길동, 김은혜\n교사\n박지훈, 정가람'} />
        <button type="button" className="secondary-button" disabled={!!busy || !state || !text.trim()} onClick={() => void readText()}>이 글로 비교하기</button>
      </details>
      <details className="roster-check"><summary>몇 명만 고치고 싶을 때</summary>
        <p>지금 명단을 엑셀로 받아 고친 뒤 위에 다시 넣으세요. 한두 명이면 <strong>명단 편집</strong>에서 끌어 옮기는 편이 빠릅니다.</p>
        <button type="button" className="secondary-button" disabled={!state} onClick={() => void download()}><Download /> 지금 명단 엑셀로 받기</button>
      </details>
    </div>}
    {busy && <p className="roster-progress" role="status">{busy}</p>}
    {error && <p className="inline-error" role="alert">{error}</p>}
    {done && <div className="roster-result" role="status"><Check /> <div><strong>{done}</strong></div></div>}

    {source && <div className="management-page roster-preview">
      <div className="roster-read-summary" role="status"><h2>{changes?.newYear ? `${changes.year}년 새 명단` : '바뀌는 내용'}</h2><p>{source} · {staff ? `교사 ${staff.length}명` : '교사 명단 없음'} · {crews ? `크루 ${crews.length}개, 학생 ${crews.reduce((sum, crew) => sum + crew.students.length, 0)}명` : '학생 명단 없음(그대로 둠)'}</p></div>
      {!!issues.length && <div className="roster-issues"><strong>파일에서 고칠 곳 {issues.length}건</strong><ul>{issues.map((issue, index) => <li key={index}>{issue}</li>)}</ul><p>파일을 고쳐 다시 넣어주세요.</p></div>}
      {nothing && <p>지금 명단과 같습니다. 바꿀 내용이 없습니다.</p>}
      {changes && !nothing && <>
        {crews && <div className="roster-preview-stats">
          <div><small>교체 후 학생</small><strong>{changes.total}명</strong></div>
          <div><small>새로 들어옴</small><strong>{changes.studentsAdded.length}명</strong></div>
          <div><small>크루 이동</small><strong>{changes.studentsMoved.length}명</strong></div>
          <div><small>명단에서 빠짐</small><strong>{changes.studentsLeft.length}명</strong></div>
        </div>}
        <div className="roster-review-removals">
          <ChangeList open title="빠지는 교사" items={changes.staffRemoved} />
          <ChangeList open title="새로 들어오는 교사" items={changes.staffAdded} />
          <ChangeList open title="역할이 바뀌는 교사" items={changes.roleChanges.map((item) => `${item.name} → ${item.role === 'executive' ? '임원' : '담당교사'}`)} />
          <ChangeList open title="빠지는 학생" items={changes.studentsLeft.map((item) => `${item.name}(${item.crew})`)} />
          <ChangeList title="새로 들어오는 학생" items={changes.studentsAdded.map((item) => `${item.name}(${item.crew})`)} />
          <ChangeList title="크루를 옮기는 학생" items={changes.studentsMoved.map((item) => `${item.name} ${item.from} → ${item.to}`)} />
          {/* 새해 명단은 크루 전체가 바뀌므로 지난 크루를 따로 알리지 않는다. */}
          {!changes.newYear && !!changes.crewsEnded.length && <details open><summary>없어지는 크루 {changes.crewsEnded.length}개</summary><p>{changes.crewsEnded.join(', ')}</p></details>}
        </div>
      </>}
      {!!notes.length && <details className="roster-check"><summary>파일에서 확인해볼 점 {notes.length}건</summary><ul>{notes.map((note, index) => <li key={index}>{note}</li>)}</ul></details>}
      {crews && !issues.length && <details className="roster-check">
        <summary>{missingTeacher ? `담당교사가 없는 크루 ${missingTeacher}개 · 여기서 고를 수 있습니다` : '담당교사나 연도 고치기'}</summary>
        <label>운영 연도<select aria-label="운영 연도" value={year} disabled={!!busy} onChange={(event) => { const next = Number(event.target.value); setYear(next); void makePreview({ year: next, staff, crews }) }}>
          {[...new Set([year, currentYear, currentYear + 1])].sort().map((value) => <option key={value} value={value}>{value}년</option>)}</select></label>
        <table><thead><tr><th>크루</th><th>담당교사</th><th>학생</th></tr></thead><tbody>{crews.map((crew, index) => <tr key={crew.name}><th scope="row">{crew.name}</th>
          <td><select aria-label={crew.name + ' 담당교사'} disabled={!!busy} value={known(crew.teacherName) ?? crew.teacherName} onChange={(event) => changeTeacher(index, event.target.value)}>
            <option value="">선택</option>
            {crew.teacherName && !known(crew.teacherName) && <option value={crew.teacherName}>{crew.teacherName} (새로 추가)</option>}
            {choices.map((name) => <option key={name}>{name}</option>)}
          </select>{!!crew.assistants?.length && <small>함께: {crew.assistants.join(', ')}</small>}</td><td>{crew.students.length}명</td></tr>)}</tbody></table>
      </details>}
      <div className="roster-confirmation">
        {changes && !nothing && <><button className="primary-button" disabled={!!busy} onClick={() => void apply()}>이 명단으로 바꾸기</button>
          <p>지난 출석 기록은 지워지지 않습니다. 바꾼 뒤에도 되돌릴 수 있습니다.</p></>}
        <button className="secondary-button" disabled={!!busy} onClick={reset}>{changes && !nothing ? '바꾸지 않고 닫기' : '닫기'}</button>
      </div>
    </div>}

    {!!history.length && <div className="management-list"><h2>최근에 바꾼 기록</h2>{history.map((item) => <article key={item.id} className={item.undone ? 'inactive' : ''}>
      <div><strong>{when(item.appliedAt)}{item.appliedBy && ` · ${item.appliedBy}`}</strong><small>{item.undone ? '되돌림 · ' : ''}{summaryText(item.summary) || '변경 없음'}</small></div>
      {item.id === latest?.id && <div className="management-actions"><button disabled={!!busy} onClick={() => void undo(item)}>되돌리기</button></div>}</article>)}</div>}
  </section>
}
