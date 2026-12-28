import { useEffect, useRef, useState } from 'react'
import { Check, Search, X } from 'lucide-react'
import { nameKey } from '../supabase/functions/crew-api/rosterPlan'
import { api } from './lib/api'
import { toggledAttendanceStatus } from './lib/attendanceState'
import { thisWeekSunday } from './lib/date'
import type { AllAttendanceCrew, AttendanceStatus } from './types'

// 임원 한 명이 모든 크루의 출석을 한 화면에서 체크한다. 크루별 출석 화면과 같은 기록을 쓴다.
export function AllAttendance({ actorName, onLeave }: { actorName: string; onLeave: () => void }) {
  const [date, setDate] = useState(thisWeekSunday())
  const [data, setData] = useState<{ date: string; crews: AllAttendanceCrew[] } | null>(null)
  const [saving, setSaving] = useState<Record<string, boolean>>({})
  const [search, setSearch] = useState('')
  const [onlyUnchecked, setOnlyUnchecked] = useState(false)
  const [error, setError] = useState('')
  const [loadError, setLoadError] = useState('')
  const sequence = useRef(0)
  const pending = useRef(0)
  const dateRef = useRef(date)
  dateRef.current = date

  async function load() {
    const current = ++sequence.current
    try {
      const crews = await api.allAttendance(date)
      // 불러오는 사이에 체크했거나 날짜를 바꿨으면 늦게 온 명단으로 덮지 않는다.
      if (current === sequence.current) { setData({ date, crews }); setLoadError('') }
    } catch (reason) {
      if (current === sequence.current) setLoadError(reason instanceof Error ? reason.message : '출석 명단을 불러오지 못했습니다.')
    }
  }
  useEffect(() => {
    void load()
    // 다른 선생님이 크루 화면에서 체크한 내용도 따라온다.
    const refresh = () => { if (!document.hidden && !pending.current) void load() }
    const timer = window.setInterval(refresh, 30_000)
    document.addEventListener('visibilitychange', refresh)
    return () => { window.clearInterval(timer); document.removeEventListener('visibilitychange', refresh) }
  }, [date])
  useEffect(() => onLeave, [])

  const stale = data?.date !== date
  const crews = stale ? [] : data!.crews
  const everyone = crews.flatMap((crew) => crew.members)
  const count = (status: AttendanceStatus, members = everyone) => members.filter((member) => member.status === status).length
  const unchecked = count('unchecked')

  function update(changes: Map<string, { status: AttendanceStatus; actorName: string }>) {
    setData((current) => current && { ...current, crews: current.crews.map((crew) => ({ ...crew, members: crew.members.map((member) => ({ ...member, ...changes.get(member.membershipId) })) })) })
  }

  async function save(crew: AllAttendanceCrew, members: AllAttendanceCrew['members'], status: AttendanceStatus) {
    const targets = members.filter((member) => !saving[member.membershipId])
    if (!targets.length || stale) return
    const ids = targets.map((member) => member.membershipId)
    const before = new Map(targets.map((member) => [member.membershipId, { status: member.status, actorName: member.actorName }]))
    const flag = (value: boolean) => setSaving((state) => ({ ...state, ...Object.fromEntries(ids.map((id) => [id, value])) }))
    sequence.current += 1; pending.current += 1
    setError(''); flag(true)
    update(new Map(ids.map((id) => [id, { status, actorName }])))
    let failed: string[] = ids, message = ''
    try { failed = await api.markAll(date, crew.crewId, ids, status) }
    catch (reason) { message = reason instanceof Error ? reason.message : '' }
    pending.current -= 1; flag(false)
    if (failed.length) {
      if (dateRef.current === date) update(new Map(failed.map((id) => [id, before.get(id)!])))
      const names = targets.filter((member) => failed.includes(member.membershipId)).map((member) => member.name)
      setError(`${date} ${crew.crewName} ${names.join(', ')} 저장 실패. ${message || '다시 눌러주세요.'}`)
    }
  }

  function allPresent(crew: AllAttendanceCrew) {
    const targets = crew.members.filter((member) => member.status === 'unchecked')
    if (window.confirm(`${crew.crewName} 미체크 ${targets.length}명을 모두 출석으로 할까요?`)) void save(crew, targets, 'present')
  }

  function restAbsent() {
    if (!window.confirm(`전체 크루의 미체크 ${unchecked}명을 모두 결석 처리할까요?`)) return
    for (const crew of crews) void save(crew, crew.members.filter((member) => member.status === 'unchecked'), 'absent')
  }

  const query = nameKey(search)
  const visible = crews.map((crew) => ({ crew, members: crew.members.filter((member) =>
    (!query || nameKey(member.name).includes(query) || nameKey(crew.crewName).includes(query)) && (!onlyUnchecked || member.status === 'unchecked')) })).filter(({ members }) => members.length)

  return <section className="all-attendance" aria-label="전체 출석체크">
    <div className="all-top">
      <div className="all-controls">
        <input aria-label="출석 날짜" type="date" value={date} onChange={(event) => { if (event.target.value) { setError(''); setLoadError(''); setDate(event.target.value) } }} />
        <label className="board-search"><Search aria-hidden="true" /><input aria-label="학생이나 크루 찾기" placeholder="학생·크루 찾기" value={search} onChange={(event) => setSearch(event.target.value)} /></label>
      </div>
      <div className="all-counts" role="status"><span>출석 <strong>{count('present')}</strong></span><span>결석 <strong>{count('absent')}</strong></span><span>미체크 <strong>{unchecked}</strong></span>
        <button aria-pressed={onlyUnchecked} onClick={() => setOnlyUnchecked(!onlyUnchecked)}>{onlyUnchecked ? '전체 보기' : '미체크만 보기'}</button></div>
    </div>
    {loadError && <div className="error-block" role="alert"><span>{loadError}</span><button onClick={() => void load()}>다시 시도</button></div>}
    {stale && !loadError && <p role="status">전체 명단을 불러오는 중…</p>}
    {!stale && !visible.length && <p className="empty-result">{!everyone.length ? '이 날짜에 출석을 기록할 학생이 없습니다.' : onlyUnchecked && !query ? '모두 체크했습니다.' : '찾는 학생이 없습니다.'}</p>}
    <div className="all-crews">{visible.map(({ crew, members }) => {
      const left = count('unchecked', crew.members)
      return <article className="all-crew" key={crew.crewId}>
        <header><div><h2>{crew.crewName}</h2><small>{crew.teachers.length ? crew.teachers.join(', ') + ' 선생님 · ' : ''}출석 {count('present', crew.members)}/{crew.members.length}</small></div>
          {left > 0 && <button onClick={() => allPresent(crew)}>{left === crew.members.length ? '모두 출석' : '나머지 출석'}</button>}</header>
        <ul>{members.map((member) => <li key={member.membershipId}>
          <div><strong>{member.name}</strong>{saving[member.membershipId] ? <small>저장 중…</small> : member.status !== 'unchecked' && member.actorName && <small>{member.actorName} 체크</small>}</div>
          <div className="status-buttons">
            <button disabled={saving[member.membershipId]} aria-label={member.name + ' 출석'} aria-pressed={member.status === 'present'} className={member.status === 'present' ? 'selected-present' : ''} onClick={() => void save(crew, [member], toggledAttendanceStatus(member.status, 'present'))}><Check />출석</button>
            <button disabled={saving[member.membershipId]} aria-label={member.name + ' 결석'} aria-pressed={member.status === 'absent'} className={member.status === 'absent' ? 'selected-absent' : ''} onClick={() => void save(crew, [member], toggledAttendanceStatus(member.status, 'absent'))}><X />결석</button>
          </div></li>)}</ul>
      </article>
    })}</div>
    {unchecked > 0 && !query && <button className="outline-danger all-rest" onClick={restAbsent}>미체크 {unchecked}명 모두 결석 처리</button>}
    {error && <div className="board-toast" role="alert"><span>{error}</span><button onClick={() => setError('')}>닫기</button></div>}
  </section>
}
