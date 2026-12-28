'use client';

/**
 * /mvp — Prueba de evaluación de fotos (Multi Llantas)
 *
 * Una sola pantalla, pensada para el celular: se toma o sube una foto del punto
 * de venta, se elige el tipo (opcional) y se muestran los seis criterios con su
 * estado y el puntaje. Sin login y sin cuentas.
 */

import { useCallback, useRef, useState } from 'react';
import type { EngineV3Result, CriterionStatus } from '@/types/engine';
import { MVP_PHOTO_TYPES } from '@/lib/engine/mvp/multillantas-mvp-config';

const MAX_EDGE = 1600;
const JPEG_QUALITY = 0.85;

interface AnalyzeResponse {
  ok: boolean;
  photo_type: string | null;
  result: EngineV3Result;
  meta: {
    engine: string;
    model: string;
    tokens: { input: number; output: number; total: number };
    processing_time_ms: number;
    config: string;
    config_version: number;
  };
}

const STATUS_LABEL: Record<CriterionStatus, string> = {
  pass: 'Cumple',
  fail: 'No cumple',
  not_visible: 'No se ve',
};

const STATUS_MARK: Record<CriterionStatus, string> = {
  pass: '+',
  fail: 'x',
  not_visible: '?',
};

const OUTCOME_LABEL: Record<string, string> = {
  passed: 'Cumple',
  failed: 'No cumple',
  inconclusive: 'Repetir foto',
};

async function fileToResizedBase64(file: File): Promise<{ base64: string; mimeType: string }> {
  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error('No se pudo leer la foto'));
    reader.readAsDataURL(file);
  });

  const image = await new Promise<HTMLImageElement>((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('No se pudo abrir la foto'));
    img.src = dataUrl;
  });

  const scale = Math.min(1, MAX_EDGE / Math.max(image.width, image.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(image.width * scale);
  canvas.height = Math.round(image.height * scale);
  const context = canvas.getContext('2d');
  if (!context) throw new Error('No se pudo preparar la foto');
  context.drawImage(image, 0, 0, canvas.width, canvas.height);

  const resized = canvas.toDataURL('image/jpeg', JPEG_QUALITY);
  return { base64: resized.split(',')[1], mimeType: 'image/jpeg' };
}

export default function MvpPage() {
  const cameraRef = useRef<HTMLInputElement>(null);
  const galleryRef = useRef<HTMLInputElement>(null);

  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [base64, setBase64] = useState<string | null>(null);
  const [photoType, setPhotoType] = useState('general');
  const [status, setStatus] = useState<'idle' | 'analyzing' | 'done'>('idle');
  const [elapsed, setElapsed] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [response, setResponse] = useState<AnalyzeResponse | null>(null);

  const reset = useCallback(() => {
    setPreviewUrl(null);
    setBase64(null);
    setResponse(null);
    setError(null);
    setStatus('idle');
    setElapsed(0);
    if (cameraRef.current) cameraRef.current.value = '';
    if (galleryRef.current) galleryRef.current.value = '';
  }, []);

  const onPick = useCallback(async (files: FileList | null) => {
    const file = files?.[0];
    if (!file) return;
    setError(null);
    setResponse(null);
    setStatus('idle');
    try {
      const prepared = await fileToResizedBase64(file);
      setBase64(prepared.base64);
      setPreviewUrl(URL.createObjectURL(file));
    } catch {
      setError('No se pudo preparar esa foto. Intenta con otra.');
    }
  }, []);

  const analyze = useCallback(async () => {
    if (!base64) return;
    setStatus('analyzing');
    setError(null);
    setResponse(null);
    const startedAt = Date.now();
    const timer = setInterval(() => setElapsed(Math.round((Date.now() - startedAt) / 1000)), 500);
    try {
      const res = await fetch('/api/mvp/analyze', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ image: base64, mime_type: 'image/jpeg', photo_type: photoType }),
      });
      const payload = await res.json();
      if (!res.ok || !payload?.ok) {
        setError(payload?.error || 'No se pudo analizar la foto. Intenta de nuevo.');
        setStatus('idle');
        return;
      }
      setResponse(payload as AnalyzeResponse);
      setStatus('done');
    } catch {
      setError('No hubo conexión con el servidor. Revisa tu red e intenta otra vez.');
      setStatus('idle');
    } finally {
      clearInterval(timer);
    }
  }, [base64, photoType]);

  const result = response?.result;
  const criteria = result?.areas.flatMap((area) => area.criteria) ?? [];
  const counts = {
    total: criteria.length,
    pass: criteria.filter((criterion) => criterion.status === 'pass').length,
    fail: criteria.filter((criterion) => criterion.status === 'fail').length,
    hidden: criteria.filter((criterion) => criterion.status === 'not_visible').length,
  };
  const scoreLabel =
    result && result.globalScore !== null ? Math.round(result.globalScore).toString() : '—';

  return (
    <main className="mvp">
      <header className="mvp__header">
        <p className="mvp__kicker">Multi Llantas · prueba</p>
        <h1 className="mvp__title">Evalúa una foto del punto de venta</h1>
        <p className="mvp__lead">
          Toma o sube una foto. La revisamos contra los 64 criterios del catálogo y te decimos
          cuáles cumple, cuáles no y cuáles la foto no alcanza a mostrar.
        </p>
      </header>

      <input
        ref={cameraRef}
        type="file"
        accept="image/*"
        capture="environment"
        hidden
        onChange={(event) => void onPick(event.target.files)}
      />
      <input
        ref={galleryRef}
        type="file"
        accept="image/*"
        hidden
        onChange={(event) => void onPick(event.target.files)}
      />

      {!previewUrl && (
        <section className="mvp__capture">
          <button className="btn btn--primary mvp__big" onClick={() => cameraRef.current?.click()}>
            Tomar foto
          </button>
          <button className="btn btn--secondary mvp__big" onClick={() => galleryRef.current?.click()}>
            Subir de la galería
          </button>
          <p className="mvp__hint">
            La foto se manda al modelo y se evalúa al momento. No se guarda en ningún lado.
          </p>
        </section>
      )}

      {previewUrl && (
        <section className="mvp__capture">
          <img className="mvp__preview" src={previewUrl} alt="Foto del punto de venta" />
          <label className="mvp__field">
            <span>Tipo de foto (opcional)</span>
            <select value={photoType} onChange={(event) => setPhotoType(event.target.value)}>
              {MVP_PHOTO_TYPES.map((type) => (
                <option key={type.value} value={type.value}>
                  {type.label}
                </option>
              ))}
            </select>
          </label>
          <div className="mvp__actions">
            <button
              className="btn btn--primary mvp__grow"
              onClick={() => void analyze()}
              disabled={status === 'analyzing'}
            >
              {status === 'analyzing' ? `Evaluando… ${elapsed}s` : 'Evaluar foto'}
            </button>
            <button className="btn btn--secondary" onClick={reset} disabled={status === 'analyzing'}>
              Otra
            </button>
          </div>
        </section>
      )}

      {status === 'analyzing' && (
        <section className="mvp__loading">
          <span className="spinner" />
          <p>El modelo está revisando la foto. Suele tardar entre 5 y 15 segundos.</p>
        </section>
      )}

      {error && <p className="mvp__error">{error}</p>}

      {result && (
        <section className="mvp__result">
          <div className="mvp__score-row">
            <div className="mvp__score">
              <span className="mvp__score-value">{scoreLabel}</span>
              <span className="mvp__score-max">/100</span>
            </div>
            <span className={`badge ${badgeClass(result.outcome)}`}>
              {OUTCOME_LABEL[result.outcome] ?? result.outcome}
            </span>
          </div>

          {result.summary && <p className="mvp__summary">{result.summary}</p>}

          {result.retakeRequired && (
            <div className="mvp__retake">
              <strong>Conviene repetir la foto.</strong>
              <ul>
                {result.retakeReasons.map((reason) => (
                  <li key={reason}>{reason}</li>
                ))}
              </ul>
            </div>
          )}

          <p className="mvp__counts">
            {counts.total} criterios · {counts.pass} cumplen · {counts.fail} no cumplen ·{' '}
            {counts.hidden} no se ven
          </p>

          {result.areas.map((area) => (
            <section key={area.areaId} className="mvp__area">
              <header className="mvp__area-head">
                <h2 className="mvp__area-name">{area.areaName}</h2>
                <span className={`badge ${badgeClass(area.status)}`}>
                  {area.score === null ? 'Sin evidencia' : `${Math.round(area.score)}/100`}
                </span>
              </header>
              <ul className="mvp__criteria">
                {area.criteria.map((criterion) => (
                  <li
                    key={criterion.criterionId}
                    className={`mvp__criterion mvp__criterion--${criterion.status}`}
                  >
                    <div className="mvp__criterion-head">
                      <span className="mvp__criterion-mark">{STATUS_MARK[criterion.status]}</span>
                      <span className="mvp__criterion-name">{criterion.criterionName}</span>
                      <span className="mvp__criterion-status">{STATUS_LABEL[criterion.status]}</span>
                    </div>
                    {criterion.status === 'fail' && (
                      <p className="mvp__criterion-note">
                        {criterion.failureReason || 'No se ve cumplido en la foto.'}
                      </p>
                    )}
                    {criterion.status === 'not_visible' && (
                      <p className="mvp__criterion-note mvp__criterion-note--muted">
                        {criterion.observation || 'La foto no permite verlo.'}
                      </p>
                    )}
                  </li>
                ))}
              </ul>
            </section>
          ))}

          <p className="mvp__meta">
            {response?.meta.model} · {((response?.meta.processing_time_ms ?? 0) / 1000).toFixed(1)} s
            · cobertura {Math.round(result.coverage)}%
          </p>
          <p className="mvp__disclaimer">
            Resultado generado por un modelo de visión. Es una prueba: no sustituye la revisión de
            la visita.
          </p>
          <button className="btn btn--primary mvp__big" onClick={reset}>
            Probar con otra foto
          </button>
        </section>
      )}

      <style jsx>{`
        .mvp {
          max-width: 520px;
          margin: 0 auto;
          padding: 1.25rem 1rem 3rem;
          display: flex;
          flex-direction: column;
          gap: 1.25rem;
        }
        .mvp__kicker {
          font-size: 0.7rem;
          font-weight: 700;
          letter-spacing: 0.12em;
          text-transform: uppercase;
          color: var(--text-muted);
        }
        .mvp__title {
          font-size: 1.5rem;
          font-weight: 900;
          line-height: 1.15;
          margin-top: 0.35rem;
        }
        .mvp__lead {
          font-size: 0.9rem;
          color: var(--text-muted);
          margin-top: 0.5rem;
        }
        .mvp__capture {
          display: flex;
          flex-direction: column;
          gap: 0.75rem;
        }
        .mvp__big {
          width: 100%;
          padding: 1.1rem;
          font-size: 1rem;
        }
        .mvp__hint {
          font-size: 0.75rem;
          color: var(--text-muted);
          text-align: center;
        }
        .mvp__preview {
          width: 100%;
          max-height: 46vh;
          object-fit: cover;
          border: 2px solid var(--border);
        }
        .mvp__field {
          display: flex;
          flex-direction: column;
          gap: 0.35rem;
          font-size: 0.75rem;
          font-weight: 700;
          text-transform: uppercase;
          letter-spacing: 0.05em;
          color: var(--text-muted);
        }
        .mvp__field select {
          font-family: var(--font);
          font-size: 0.95rem;
          padding: 0.7rem;
          border: 2px solid var(--border);
          background: var(--bg-white);
          color: var(--text);
        }
        .mvp__actions {
          display: flex;
          gap: 0.5rem;
        }
        .mvp__grow {
          flex: 1;
        }
        .mvp__loading {
          display: flex;
          align-items: center;
          gap: 0.75rem;
          font-size: 0.85rem;
          color: var(--text-muted);
        }
        .mvp__error {
          font-size: 0.85rem;
          font-weight: 600;
          color: var(--accent-red);
        }
        .mvp__result {
          display: flex;
          flex-direction: column;
          gap: 0.9rem;
        }
        .mvp__score-row {
          display: flex;
          align-items: baseline;
          justify-content: space-between;
        }
        .mvp__score {
          display: flex;
          align-items: baseline;
          gap: 0.25rem;
        }
        .mvp__score-value {
          font-size: 3rem;
          font-weight: 900;
          line-height: 1;
        }
        .mvp__score-max {
          font-size: 0.9rem;
          color: var(--text-muted);
        }
        .mvp__summary {
          font-size: 0.9rem;
        }
        .mvp__retake {
          border: 2px solid var(--accent-yellow);
          padding: 0.75rem;
          font-size: 0.8rem;
        }
        .mvp__retake ul {
          margin: 0.35rem 0 0 1.1rem;
        }
        .mvp__counts {
          font-size: 0.8rem;
          color: var(--text-muted);
        }
        .mvp__area {
          display: flex;
          flex-direction: column;
          gap: 0.4rem;
          padding-top: 0.6rem;
          border-top: 1px solid var(--border-light);
        }
        .mvp__area-head {
          display: flex;
          align-items: center;
          justify-content: space-between;
          gap: 0.5rem;
        }
        .mvp__area-name {
          font-size: 0.95rem;
          font-weight: 800;
        }
        .mvp__criteria {
          list-style: none;
          display: flex;
          flex-direction: column;
          gap: 0.5rem;
        }
        .mvp__criterion {
          border: 2px solid var(--border-light);
          border-left-width: 6px;
          padding: 0.7rem 0.8rem;
        }
        .mvp__criterion--pass {
          border-left-color: var(--accent-green);
        }
        .mvp__criterion--fail {
          border-left-color: var(--accent-red);
        }
        .mvp__criterion--not_visible {
          border-left-color: var(--accent-yellow);
        }
        .mvp__criterion-head {
          display: flex;
          align-items: center;
          gap: 0.5rem;
        }
        .mvp__criterion-mark {
          font-weight: 900;
        }
        .mvp__criterion-name {
          font-weight: 700;
          font-size: 0.9rem;
          flex: 1;
        }
        .mvp__criterion-status {
          font-size: 0.7rem;
          font-weight: 700;
          text-transform: uppercase;
          letter-spacing: 0.05em;
          color: var(--text-muted);
        }
        .mvp__criterion-note {
          font-size: 0.8rem;
          margin-top: 0.35rem;
        }
        .mvp__criterion-note--muted {
          color: var(--text-muted);
        }
        .mvp__meta {
          font-family: var(--mono);
          font-size: 0.7rem;
          color: var(--text-muted);
        }
        .mvp__disclaimer {
          font-size: 0.7rem;
          color: var(--text-muted);
        }
      `}</style>
    </main>
  );
}

function badgeClass(outcome: string): string {
  if (outcome === 'passed') return 'badge--green';
  if (outcome === 'failed') return 'badge--red';
  return 'badge--yellow';
}
