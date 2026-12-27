import React, { useEffect, useRef, useState } from 'react';
import { Camera, Trash2 } from 'lucide-react';
import { useConfirm } from './ConfirmDialog';
import { compressAvatarImage } from '../services/avatarCache';
import { backendFunctions } from '../services/firebase/functions';
import { t } from '../i18n';

// Igual a MAX_FACE_PHOTOS do backend (functions/src/modules/faceRecognition.ts).
const MAX_FACE_PHOTOS = 5;
const RECOMMENDED_FACE_PHOTOS = 3;

interface FacePhotoPanelProps {
  /** Aluno que a equipe esta cadastrando. Sem isso, e o proprio usuario. */
  studentId?: string;
  photoCount: number;
  birthDate?: string;
  kidsCategory?: string;
}

/** Mesma conta do backend (isMinor em functions/src/modules/faceRecognition.ts), que e quem decide. */
function isMinor(birthDate?: string, kidsCategory?: string): boolean {
  const birth = birthDate ? new Date(birthDate) : null;
  if (!birth || Number.isNaN(birth.valueOf())) {
    return !!kidsCategory;
  }
  const adultAt = new Date(birth);
  adultAt.setUTCFullYear(adultAt.getUTCFullYear() + 18);
  return adultAt.getTime() > Date.now();
}

/** Cadastro das fotos de rosto usadas na presenca por foto do grupo (Perfil do aluno e ficha do aluno). */
const FacePhotoPanel: React.FC<FacePhotoPanelProps> = ({ studentId, photoCount, birthDate, kidsCategory }) => {
  const confirm = useConfirm();
  const inputRef = useRef<HTMLInputElement>(null);
  const [count, setCount] = useState(photoCount);
  const [consent, setConsent] = useState(photoCount > 0);
  const [busy, setBusy] = useState<'add' | 'remove' | null>(null);
  const [feedback, setFeedback] = useState('');
  const [error, setError] = useState('');

  useEffect(() => setCount(photoCount), [photoCount]);

  const minor = isMinor(birthDate, kidsCategory);
  const consentText = studentId
    ? (minor
      ? t('O responsável legal autorizou o uso do rosto deste aluno para registrar presença.')
      : t('O aluno autorizou o uso do rosto dele para registrar presença.'))
    : (minor
      ? t('Sou o responsável legal e autorizo o uso do rosto do aluno para registrar presença.')
      : t('Autorizo o uso do meu rosto para registrar presença.'));

  async function run(kind: 'add' | 'remove', action: () => Promise<{ photoCount: number }>, success: string) {
    setBusy(kind);
    setFeedback('');
    setError('');
    try {
      const result = await action();
      setCount(result.photoCount);
      if (kind === 'remove') setConsent(false);
      setFeedback(success);
    } catch (caught) {
      // Mensagens do backend chegam em pt-BR; t() traduz as que estao no catalogo.
      setError(caught instanceof Error && caught.message ? t(caught.message) : t('Não foi possível concluir esta operação agora.'));
    } finally {
      setBusy(null);
    }
  }

  function handleFile(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    void run('add', async () => {
      const image = await compressAvatarImage(file, 1280, 0.9);
      if (!image) throw new Error('Nao foi possivel ler a foto.');
      return backendFunctions.addFacePhoto({
        userId: studentId,
        imageBase64: image.dataUrl,
        consent,
        guardianConsent: minor && consent,
      });
    }, t('Foto cadastrada.'));
  }

  async function handleRemove() {
    const accepted = await confirm({
      title: t('Apagar cadastro facial?'),
      message: t('O app deixa de reconhecer este rosto nas fotos do grupo.'),
      confirmLabel: t('Apagar'),
      tone: 'danger',
    });
    if (accepted) {
      void run('remove', () => backendFunctions.removeFacePhotos({ userId: studentId }), t('Cadastro facial apagado.'));
    }
  }

  return (
    <div className="face-photo-panel">
      <p className="text-sm text-[color:var(--text-muted)]">
        {t('Com o rosto cadastrado, o professor tira uma foto do grupo e o app sugere quem treinou. Use {count} fotos: de frente, de lado e sorrindo, só com o rosto do aluno.', { count: RECOMMENDED_FACE_PHOTOS })}
      </p>
      <p className="text-sm font-bold">
        {count === 0
          ? t('Nenhuma foto cadastrada')
          : t('{count} de {max} fotos cadastradas', { count, max: MAX_FACE_PHOTOS })}
      </p>
      <label className="face-photo-panel__consent">
        <input type="checkbox" checked={consent} disabled={busy !== null || count > 0} onChange={(event) => setConsent(event.target.checked)} />
        <span>
          {consentText} {t('As fotos não ficam guardadas, só um código do rosto, que pode ser apagado quando quiser.')}
        </span>
      </label>
      {feedback ? <div className="app-alert app-alert--success" role="status">{feedback}</div> : null}
      {error ? <div className="app-alert app-alert--error" role="alert">{error}</div> : null}
      <div className="face-photo-panel__actions">
        <button
          type="button"
          className="app-button app-button--gold app-button--small"
          disabled={!consent || busy !== null || count >= MAX_FACE_PHOTOS}
          onClick={() => inputRef.current?.click()}
        >
          <Camera size={16} />
          {busy === 'add' ? t('Analisando...') : t('Adicionar foto do rosto')}
        </button>
        {count > 0 ? (
          <button type="button" className="app-button app-button--ghost app-button--small" disabled={busy !== null} onClick={() => void handleRemove()}>
            <Trash2 size={16} />
            {busy === 'remove' ? t('Apagando...') : t('Apagar cadastro')}
          </button>
        ) : null}
      </div>
      <input ref={inputRef} type="file" accept="image/*" hidden onChange={handleFile} />
    </div>
  );
};

export default FacePhotoPanel;
