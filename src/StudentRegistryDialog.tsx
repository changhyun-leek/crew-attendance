import { useEffect, useState, type FormEvent } from 'react'
import { X } from 'lucide-react'
import { api } from './lib/api'
import type { StudentRegistry } from './types'

const emptyRegistry: StudentRegistry = { newcomer: false, grade: '', school: '', birthDate: '', phone: '', guardian: '', guardianPhone: '' }

export function StudentRegistryDialog({ crewId, crewName, student, newcomer = true, onClose, onSaved }: {
  crewId: string
  crewName: string
  student?: { membershipId: string; name: string }
  newcomer?: boolean
  onClose: () => void
  onSaved: (name: string, details: StudentRegistry) => void
}) {
  const [name, setName] = useState(student?.name ?? '')
  const [fields, setFields] = useState({ ...emptyRegistry, newcomer })
  const [requestId] = useState(() => crypto.randomUUID())
  const [loading, setLoading] = useState(Boolean(student))
  const [loadFailed, setLoadFailed] = useState(false)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const membershipId = student?.membershipId
  useEffect(() => {
    if (!membershipId) return
    let active = true
    api.studentRegistry(membershipId).then((saved) => { if (active) setFields(saved) })
      .catch((reason: Error) => { if (active) { setLoadFailed(true); setError(reason.message) } })
      .finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [membershipId])

  function bind(key: Exclude<keyof StudentRegistry, 'newcomer'>) {
    return { value: fields[key], onChange: (event: React.ChangeEvent<HTMLInputElement>) => setFields((current) => ({ ...current, [key]: event.target.value })) }
  }

  async function save(event: FormEvent) {
    event.preventDefault()
    if (!name.trim() || busy || loading || loadFailed) return
    setError(''); setBusy(true)
    try {
      if (membershipId) await api.saveStudentRegistry(membershipId, fields)
      else await api.addStudent(crewId, name.trim(), fields, requestId)
      onSaved(name.trim(), fields)
    } catch (reason) { setError(reason instanceof Error ? reason.message : '학생을 저장하지 못했습니다.') }
    finally { setBusy(false) }
  }

  return <div className="modal-backdrop registry-overlay">
    <form className="details-sheet student-registry-sheet" role="dialog" aria-modal="true" aria-labelledby="student-registry-title" onSubmit={(event) => void save(event)}>
      <button className="icon-button close-button" type="button" onClick={onClose} disabled={busy} aria-label="닫기"><X /></button>
      <p className="eyebrow">{crewName}</p>
      <h2 id="student-registry-title">{student ? name + ' 교적부' : newcomer ? '새가족 등록' : '학생 등록'}</h2>
      {loading ? <p role="status">교적부를 불러오는 중…</p> : !loadFailed && <fieldset disabled={busy}>
        {!student && <label>학생 이름<input autoFocus required maxLength={30} value={name} onChange={(event) => setName(event.target.value)} placeholder="예: 정한별" /></label>}
        <details open={Boolean(student)}>
          <summary>교적부 인적사항 <small>선택 입력</small></summary>
          <div className="registry-fields">
            <label>학년<input {...bind('grade')} maxLength={20} placeholder="예: 중1" /></label>
            <label>학교<input {...bind('school')} maxLength={60} placeholder="예: 예시중학교" /></label>
            <label>생년월일<input type="date" {...bind('birthDate')} min="1900-01-01" /></label>
            <label>학생 연락처<input type="tel" {...bind('phone')} maxLength={20} /></label>
            <label>보호자 관계<input {...bind('guardian')} maxLength={20} placeholder="예: 모" /></label>
            <label>보호자 연락처<input type="tel" {...bind('guardianPhone')} maxLength={20} /></label>
            {student && <label className="registry-newcomer"><input type="checkbox" checked={fields.newcomer} onChange={(event) => setFields({ ...fields, newcomer: event.target.checked })} /> 새가족 표시</label>}
          </div>
        </details>
        <p className="privacy-note">학생 본인과 보호자에게 안내한 정보만 입력해주세요.</p>
        <button className="primary-button" disabled={busy}>{busy ? '저장 중…' : student ? '교적부 저장' : newcomer ? '새가족 저장' : '학생 저장'}</button>
      </fieldset>}
      {error && <p className="inline-error" role="alert">{error}</p>}
    </form>
  </div>
}
