import React, { useMemo, useRef, useState } from 'react';
import { Camera, CircleCheck, UserRound, X } from 'lucide-react';
import { compressAvatarImage } from '../services/avatarCache';
import type { ClassPhotoRecognition, RecognizedClassFace } from '../services/firebase/functions';
import { t } from '../i18n';

interface PhotoStudent {
  id: string;
  name: string;
  avatar?: string;
}

interface ClassPhotoAttendanceProps {
  /** Alunos ativos da unidade. */
  students: PhotoStudent[];
  /** Quem ja tem presenca nesta aula. */
  presentIds: Set<string>;
  errorById: Record<string, string>;
  onRecognize: (imageBase64: string) => Promise<ClassPhotoRecognition>;
  /** Grava a presenca de um aluno. Resolve false se falhou (o motivo fica em errorById). */
  onApprove: (studentId: string) => Promise<boolean>;
  onClose: () => void;
}

interface FaceRow {
  face: RecognizedClassFace;
  thumb: string;
  studentId: string;
  approved: boolean;
}

/** Recorta cada rosto da foto que esta no aparelho (o servidor so devolve as posicoes). */
async function cropFaces(dataUrl: string, faces: RecognizedClassFace[]): Promise<string[]> {
  const image = new Image();
  image.src = dataUrl;
  await image.decode();
  const canvas = document.createElement('canvas');
  canvas.width = 112;
  canvas.height = 112;
  const context = canvas.getContext('2d');
  if (!context) return faces.map(() => '');
  return faces.map(({ box }) => {
    const width = box.width * image.naturalWidth;
    const height = box.height * image.naturalHeight;
    const side = Math.max(width, height) * 1.3;
    context.fillStyle = '#16161e';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(
      image,
      box.x * image.naturalWidth + width / 2 - side / 2,
      box.y * image.naturalHeight + height / 2 - side / 2,
      side,
      side,
      0,
      0,
      canvas.width,
      canvas.height,
    );
    return canvas.toDataURL('image/jpeg', 0.85);
  });
}

/** Presenca por foto do grupo: a IA sugere, o professor confere e so entao a presenca e gravada. */
const ClassPhotoAttendance: React.FC<ClassPhotoAttendanceProps> = ({
  students,
  presentIds,
  errorById,
  onRecognize,
  onApprove,
  onClose,
}) => {
  const inputRef = useRef<HTMLInputElement>(null);
  const [photo, setPhoto] = useState('');
  const [rows, setRows] = useState<FaceRow[] | null>(null);
  const [enrolledCount, setEnrolledCount] = useState(0);
  const [busy, setBusy] = useState<'analyze' | 'save' | null>(null);
  const [error, setError] = useState('');
  const [savedCount, setSavedCount] = useState<number | null>(null);

  // Gravados agora: contam como presentes antes de o Firestore atualizar a lista.
  const [savedIds, setSavedIds] = useState<string[]>([]);
  const isPresent = (studentId: string) => presentIds.has(studentId) || savedIds.includes(studentId);

  const studentById = useMemo(() => new Map(students.map((student) => [student.id, student])), [students]);
  const sortedStudents = useMemo(() => [...students].sort((left, right) => left.name.localeCompare(right.name)), [students]);
  const usedIds = new Set((rows ?? []).map((row) => row.studentId).filter(Boolean));
  const toSave = (rows ?? []).filter((row) => row.approved && row.studentId && !isPresent(row.studentId));

  async function handleFile(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    setBusy('analyze');
    setError('');
    setRows(null);
    setSavedCount(null);
    try {
      // Grande o bastante para os rostos do fundo; o servidor trabalha neste mesmo tamanho.
      const image = await compressAvatarImage(file, 2560, 0.88);
      if (!image) throw new Error(t('Nao foi possivel ler a foto.'));
      setPhoto(image.dataUrl);
      const result = await onRecognize(image.dataUrl);
      const thumbs = await cropFaces(image.dataUrl, result.faces);
      setEnrolledCount(result.enrolledCount);
      setRows(result.faces.map((face, index) => ({
        face,
        thumb: thumbs[index],
        studentId: face.userId && studentById.has(face.userId) ? face.userId : '',
        // So a sugestao de alta confianca vem marcada; o "talvez" o professor precisa marcar.
        approved: face.confidence === 'high',
      })));
    } catch (caught) {
      setError(caught instanceof Error && caught.message ? caught.message : t('Não foi possível analisar a foto.'));
    } finally {
      setBusy(null);
    }
  }

  function updateRow(index: number, patch: Partial<FaceRow>) {
    setRows((current) => current?.map((row, position) => (position === index ? { ...row, ...patch } : row)) ?? null);
  }

  async function handleSave() {
    setBusy('save');
    setSavedCount(null);
    let saved = 0;
    for (const row of toSave) {
      if (await onApprove(row.studentId)) {
        saved += 1;
        setSavedIds((current) => [...current, row.studentId]);
      }
    }
    setSavedCount(saved);
    setBusy(null);
  }

  function renderRow(row: FaceRow, index: number) {
    const student = row.studentId ? studentById.get(row.studentId) : undefined;
    const present = !!row.studentId && isPresent(row.studentId);
    const suggested = !!student && row.studentId === row.face.userId;
    return (
      <li key={index} className="rd-photo__row">
        <img className="rd-photo__face" src={row.thumb} alt={t('Rosto {number} da foto', { number: index + 1 })} />
        <span className="rd-photo__face rd-photo__face--profile" aria-hidden="true">
          {student?.avatar ? <img src={student.avatar} alt="" /> : student ? student.name.trim().charAt(0).toLocaleUpperCase() : <UserRound size={18} />}
        </span>
        <div className="rd-photo__who">
          <select
            className="app-input"
            aria-label={t('Quem é o rosto {number}', { number: index + 1 })}
            value={row.studentId}
            disabled={busy !== null || present}
            onChange={(event) => updateRow(index, { studentId: event.target.value, approved: event.target.value !== '' })}
          >
            <option value="">{t('Não identificado')}</option>
            {sortedStudents.map((option) => (
              <option key={option.id} value={option.id} disabled={option.id !== row.studentId && usedIds.has(option.id)}>
                {option.name}
              </option>
            ))}
          </select>
          {present ? (
            <span className="rd-photo__note is-ok">{t('Já tem presença')}</span>
          ) : suggested ? (
            <span className={`rd-photo__note ${row.face.confidence === 'high' ? 'is-ok' : 'is-maybe'}`}>
              {row.face.confidence === 'high' ? t('Sugestão da IA') : t('Talvez seja. Confira a foto.')}
            </span>
          ) : null}
          {row.studentId && !present && errorById[row.studentId] ? (
            <span className="rd-photo__note is-error" role="alert">{errorById[row.studentId]}</span>
          ) : null}
        </div>
        {present ? (
          <CircleCheck size={22} className="rd-photo__done" aria-hidden="true" />
        ) : (
          <input
            type="checkbox"
            className="rd-photo__check"
            checked={row.approved && !!row.studentId}
            disabled={busy !== null || !row.studentId}
            aria-label={student ? t('Aprovar presença de {name}', { name: student.name }) : t('Aprovar presença')}
            onChange={(event) => updateRow(index, { approved: event.target.checked })}
          />
        )}
      </li>
    );
  }

  return (
    <div className="lv-backdrop rd-photo-backdrop" onClick={() => { if (!busy) onClose(); }}>
      <section className="rd-finish rd-photo" role="dialog" aria-modal="true" aria-labelledby="rd-photo-title" onClick={(event) => event.stopPropagation()}>
        <header className="rd-photo__head">
          <h2 id="rd-photo-title">{t('Presença por foto do grupo')}</h2>
          <button type="button" className="app-button app-button--ghost app-button--icon" onClick={onClose} disabled={busy !== null} aria-label={t('Fechar')}>
            <X size={18} />
          </button>
        </header>

        {photo ? (
          <div className="rd-photo__picture">
            <img src={photo} alt={t('Foto do grupo')} />
            {(rows ?? []).map(({ face, studentId }, index) => (
              <span
                key={index}
                className={`rd-photo__box${studentId ? ' is-known' : ''}`}
                style={{ left: `${face.box.x * 100}%`, top: `${face.box.y * 100}%`, width: `${face.box.width * 100}%`, height: `${face.box.height * 100}%` }}
              />
            ))}
          </div>
        ) : (
          <p className="rd-photo__copy">
            {t('Junte a turma, com todos de frente e boa luz. A IA sugere quem está na foto e você aprova antes de gravar.')}
          </p>
        )}

        {error ? <div className="app-alert app-alert--error" role="alert">{error}</div> : null}
        {busy === 'analyze' ? <p className="rd-photo__copy" role="status">{t('Procurando os alunos na foto...')}</p> : null}

        {rows ? (
          <>
            <p className="rd-photo__copy" role="status">
              {rows.length === 0
                ? t('Nenhum rosto encontrado. Tente uma foto mais próxima e com mais luz.')
                : t('{found} de {total} rostos identificados. Alunos com rosto cadastrado: {enrolled}.', {
                  found: rows.filter((row) => row.face.userId).length,
                  total: rows.length,
                  enrolled: enrolledCount,
                })}
            </p>
            {rows.length > 0 ? <ul className="rd-photo__list">{rows.map(renderRow)}</ul> : null}
          </>
        ) : null}

        {savedCount ? (
          <div className="app-alert app-alert--success" role="status">
            {savedCount === 1 ? t('1 presença gravada.') : t('{count} presenças gravadas.', { count: savedCount })}
          </div>
        ) : null}

        <div className="rd-photo__actions">
          {toSave.length > 0 || busy === 'save' ? (
            <button type="button" className="lv-btn lv-btn--primary lv-btn--block" disabled={busy !== null} onClick={() => void handleSave()}>
              <CircleCheck size={16} aria-hidden="true" />
              {busy === 'save'
                ? t('Gravando...')
                : toSave.length === 1 ? t('Aprovar 1 presença') : t('Aprovar {count} presenças', { count: toSave.length })}
            </button>
          ) : null}
          <button
            type="button"
            className={`lv-btn lv-btn--block ${photo ? 'lv-btn--neutral' : 'lv-btn--primary'}`}
            disabled={busy !== null}
            onClick={() => inputRef.current?.click()}
          >
            <Camera size={16} aria-hidden="true" />
            {busy === 'analyze' ? t('Analisando...') : photo ? t('Usar outra foto') : t('Tirar ou escolher foto')}
          </button>
        </div>
        <input ref={inputRef} type="file" accept="image/*" hidden onChange={(event) => void handleFile(event)} />
      </section>
    </div>
  );
};

export default ClassPhotoAttendance;
