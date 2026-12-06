import { useState, type ChangeEvent, type FormEvent } from 'react'
import { Check, FileSpreadsheet, Upload } from 'lucide-react'
import { api, isDemoMode } from './lib/api'
import { parseRoster } from './lib/rosterParse'
import type { AnnualCrew, AnnualRosterInput, AnnualRosterPreview, AnnualRosterResult, AnnualTeacher } from './types'

const thisYear = () => Number(new Intl.DateTimeFormat('en', { year: 'numeric', timeZone: 'Asia/Seoul' }).format(new Date()))
const sample = '예시 자료'

export function AnnualRosterPanel() {
  const [year, setYear] = useState(thisYear() + 1)
  const [staff, setStaff] = useState<AnnualTeacher[]>([])
  const [crews, setCrews] = useState<AnnualCrew[]>([])
  const [files, setFiles] = useState<string[]>([])
  const [issues, setIssues] = useState<string[]>([])
  const [preview, setPreview] = useState<AnnualRosterPreview | null>(null)
  const [confirmation, setConfirmation] = useState(false)
  const [result, setResult] = useState<AnnualRosterResult | null>(null)
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const input: AnnualRosterInput = { year, staff, crews }
  const studentCount = crews.reduce((total, crew) => total + crew.students.length, 0)

  function clearReview() { setPreview(null); setConfirmation(false); setResult(null); setError('') }

  async function read(event: ChangeEvent<HTMLInputElement>) {
    const selected = Array.from(event.target.files ?? [])
    event.target.value = ''
    if (!selected.length) return
    clearReview()
    setFiles([]); setIssues([]); setStaff([]); setCrews([])
    setBusy('파일을 읽는 중…')
    try {
      if (selected.length > 6) throw new Error('학생 교적부와 교사 명단을 6개 이하 파일로 선택해주세요.')
      const { readRosterFile } = await import('./lib/rosterFile')
      const parsed = []
      for (const file of selected) {
        try { parsed.push(await readRosterFile(file)) }
        catch (reason) { throw new Error(file.name + ' · ' + (reason instanceof Error ? reason.message : '파일을 읽지 못했습니다.')) }
      }
      const roster = parseRoster(parsed)
      setFiles(selected.map((file) => file.name))
      setIssues(roster.issues)
      setStaff(roster.staff)
      setCrews(roster.crews)
    } catch (reason) { setError(reason instanceof Error ? reason.message : '파일을 읽지 못했습니다.') }
    finally { setBusy('') }
  }

  function useSample() {
    clearReview(); setIssues([]); setFiles([sample])
    setStaff([{ name: '임원 관리자', role: 'executive', phoneLast4: '' }, { name: '박지훈', role: 'teacher', phoneLast4: '0000' }])
    setCrews([{ name: '햇살 크루', teacherName: '박지훈', students: ['김하늘', '정한별'] }])
  }

  async function makePreview(event: FormEvent) {
    event.preventDefault()
    clearReview()
    setBusy('현재 운영 명단과 비교하는 중…')
    try { setPreview(await api.annualRosterPreview(input)) }
    catch (reason) { setError(reason instanceof Error ? reason.message : '미리보기를 만들지 못했습니다.') }
    finally { setBusy('') }
  }

  async function apply() {
    if (!confirmation || !preview || busy) return
    setError('')
    setBusy('명단을 적용하는 중…')
    try { setResult(await api.annualRosterApply(input, preview)); setPreview(null); setConfirmation(false); setStaff([]); setCrews([]); setFiles([]) }
    catch (reason) { setError(reason instanceof Error ? reason.message : '명단을 적용하지 못했습니다.') }
    finally { setBusy('') }
  }

  return <section className="annual-roster" aria-label="연간 명단 가져오기">
    <div className="management-page roster-import">
      <div className="management-intro"><h2>새 운영 연도 명단</h2><p>학생 교적부와 교사 명단을 선택하고 현재 운영 명단과 비교하세요.</p></div>
      <form className="roster-import-form" onSubmit={makePreview}>
        <label>운영 연도<input aria-label="운영 연도" required type="number" min={thisYear()} max={thisYear() + 1} value={year || ''} disabled={!!busy} onChange={(event) => { setYear(Number(event.target.value)); clearReview() }} /></label>
        <label className="roster-file"><Upload /><span>명단 파일 선택<small>텍스트 PDF, XLSX, CSV · 여러 파일 선택 가능</small></span><input aria-label="명단 파일 선택" type="file" accept=".pdf,.xlsx,.csv" multiple disabled={!!busy} onChange={(event) => void read(event)} /></label>
        <a className="secondary-button" href={import.meta.env.BASE_URL + 'guide/roster-template.csv'} download><FileSpreadsheet /> CSV 예시 양식</a>
        {isDemoMode && <button type="button" className="secondary-button" onClick={useSample}>가상 명단 불러오기</button>}
        {!!files.length && <div className="roster-read-summary" role="status"><strong>교사 {staff.length}명 · 크루 {crews.length}개 · 학생 {studentCount}명</strong><p>{files.join(' · ')}</p></div>}
        {!!issues.length && <details className="roster-issues" open><summary>파일에서 확인할 항목 {issues.length}건</summary><ul>{issues.map((issue, index) => <li key={index}>{issue}</li>)}</ul><p>파일을 고쳐 다시 선택해주세요.</p></details>}
        {!!crews.length && <details className="roster-check" open={crews.some((crew) => crew.name !== '새가족' && !crew.teacherName)}>
          <summary>파일에서 읽은 크루와 담당교사</summary>
          <table><thead><tr><th>크루</th><th>담당교사 확인</th><th>학생</th></tr></thead><tbody>{crews.map((crew, index) => <tr key={crew.name}><th scope="row">{crew.name}</th>
            <td><select aria-label={crew.name + ' 담당교사'} disabled={!!busy} value={crew.teacherName} onChange={(event) => { const teacherName = event.target.value; setCrews((all) => all.map((item, position) => position === index ? { ...item, teacherName } : item)); clearReview() }}>
              <option value="">선택</option>
              {crew.teacherName && !staff.some((teacher) => teacher.name === crew.teacherName && teacher.role === 'teacher') && <option value={crew.teacherName}>{crew.teacherName} (확인 필요)</option>}
              {staff.filter((teacher) => teacher.role === 'teacher').map((teacher) => <option key={teacher.name}>{teacher.name}</option>)}
            </select></td><td>{crew.students.length}명</td></tr>)}</tbody></table>
        </details>}
        <button className="primary-button" disabled={!!busy || !studentCount || !staff.length || !!issues.length}>변경 미리보기</button>
      </form>
      {busy && <p className="roster-progress" role="status">{busy}</p>}
      {error && <p className="inline-error" role="alert">{error}</p>}
    </div>

    {preview && <div className="management-page roster-preview">
      <h2>{preview.year}년 적용 미리보기</h2>
      <div className="roster-preview-stats">
        <div><small>새 크루</small><strong>{preview.crews.length}개</strong></div>
        <div><small>새해 학생 명단</small><strong>{preview.students}명</strong></div>
        <div><small>새해 교사 명단</small><strong>{preview.staff.length}명</strong></div>
        <div><small>이전 크루 종료</small><strong>{preview.closingCrews.length}개</strong></div>
      </div>
      <div className="roster-preview-columns">
        <div className="roster-check"><h3>새 크루 배정</h3>{preview.crews.map((crew) => <details key={crew.name}><summary>{crew.name} · {crew.teacherName || '담당 미지정'} · {crew.students.length}명</summary><table><thead><tr><th>이름</th><th>같은 이름의 현재 소속</th></tr></thead><tbody>{crew.students.map((student) => <tr key={student.name}><th scope="row">{student.name}</th><td>{student.currentCrews.join(', ') || '—'}</td></tr>)}</tbody></table></details>)}</div>
        <div className="roster-check"><h3>담당교사·임원 계정</h3><table><thead><tr><th>이름</th><th>새 역할</th><th>변경</th></tr></thead><tbody>{preview.staff.map((teacher) => <tr key={teacher.name}><th scope="row">{teacher.name}</th><td>{teacher.role === 'executive' ? '임원' : '담당교사'}</td><td>{teacher.change}</td></tr>)}</tbody></table></div>
      </div>
      <div className="roster-review-removals">
        <details><summary>운영을 종료할 크루 {preview.closingCrews.length}개</summary><ul>{preview.closingCrews.map((crew) => <li key={crew.year + crew.name}>{crew.year}년 {crew.name}{crew.teacherName && ' · ' + crew.teacherName}</li>)}</ul></details>
        <details><summary>계정이 비활성화될 교사 {preview.retiringStaff.length}명</summary><p>{preview.retiringStaff.join(', ') || '없음'}</p></details>
        <details><summary>새 명단에 같은 이름이 없는 학생 {preview.outgoingStudents.length}명</summary><p>{preview.outgoingStudents.join(', ') || '없음'}</p></details>
      </div>
      <div className="roster-confirmation"><p>적용하면 새 명단이 즉시 열립니다. 이전 연도의 출석은 기록 화면에서 조회할 수 있습니다.</p>
        <label><input type="checkbox" checked={confirmation} onChange={(event) => setConfirmation(event.target.checked)} /> 새해 명단과 종료 목록을 확인했습니다.</label>
        <button className="primary-button" disabled={!confirmation || !!busy} onClick={() => void apply()}>{busy || year + '년 명단 적용'}</button>
      </div>
    </div>}
    {result && <div className="roster-result" role="status"><Check /> <div><strong>{result.year}년 명단 {result.alreadyApplied ? '적용 확인' : '적용 완료'}</strong><p>교사 {result.staff}명 · 크루 {result.crews}개 · 학생 {result.students}명</p></div></div>}
  </section>
}
