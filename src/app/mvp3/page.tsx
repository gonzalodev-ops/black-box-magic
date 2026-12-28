'use client';

/**
 * /mvp3 — Prueba de evaluación de fotos (Multi Llantas), versión exigente
 *
 * Una sola pantalla, pensada para el celular. Se toma o sube una foto del punto
 * de venta, se elige el tipo (opcional) y se muestran los criterios con su
 * estado y el puntaje. Sin login y sin cuentas.
 *
 * Con el motor en dos pasadas encendido en el servidor, la misma pantalla
 * acepta hasta cinco fotos de la misma visita y muestra un solo resultado: los
 * veredictos se juntan criterio por criterio, así que una zona que una foto no
 * alcanza a ver la puede resolver otra. La pantalla lo pregunta a
 * /api/mvp/capabilities al abrir; si el modo nuevo falla, cae sola al de una
 * foto, que es el de hoy.
 */

import { useCallback, useEffect, useRef, useState } from 'react';

/** Logo de Multi Llantas Nieto, embebido para que la prueba no dependa de su sitio. */
const LOGO = 'data:image/png;base64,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';

const MAX_EDGE = 1600;
const JPEG_QUALITY = 0.85;
/** Con varias fotos en un mismo envío conviene bajarlas un poco: pesan juntas. */
const VISIT_MAX_EDGE = 1280;
const VISIT_JPEG_QUALITY = 0.8;
/** Tope de fotos por visita si el servidor no dice otra cosa. */
const MAX_PHOTOS = 5;
/** Presupuesto de base64 para el cuerpo del POST (Vercel corta en 4.5 MB). */
const PAYLOAD_BUDGET = 3_500_000;
/** Vercel corta la función a los 120 s; se aborta un poco antes para caer al modo de una foto. */
const VISIT_TIMEOUT_MS = 110_000;
/** Si decodificar la foto en el teléfono tarda más que esto, se manda el archivo tal cual. */
const ENCODE_TIMEOUT_MS = 20_000;

interface PreparedPhoto {
  file: File;
  base64: string;
  mimeType: string;
  previewUrl: string;
  /** Toma del recorrido que el promotor eligió para esta foto. */
  toma: string;
}

interface Hallazgo {
  titulo: string;
  porque: string;
}

interface ReporteToma {
  corregir: Hallazgo[];
  bien: string[];
  photoUrl: string;
  label: string;
  /** false cuando la foto no es de la zona de esta toma. */
  zonaOk: boolean;
}

interface HallazgosResponse {
  ok: boolean;
  zona_ok?: boolean;
  corregir: Hallazgo[];
  bien: string[];
  meta?: { processing_time_ms?: number; cost_usd?: number };
}

/**
 * Reporte de una foto: qué corregir y qué está bien en esa zona. Sustituye al
 * veredicto criterio por criterio; la pregunta al modelo es qué se ve.
 */
async function sendReporte(
  photo: PreparedPhoto,
): Promise<{ payload: HallazgosResponse } | { error: string }> {
  try {
    const res = await fetch('/api/mvp/hallazgos3', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ image: photo.base64, mime_type: photo.mimeType, toma: photo.toma }),
    });
    if (!res.ok) {
      return { error: await readServerError(res, 'No se pudo evaluar la foto.') };
    }
    const payload = await res.json().catch(() => null);
    if (!payload?.ok) {
      return { error: payload?.error || 'La respuesta del servidor vino incompleta. Intenta de nuevo.' };
    }
    return { payload: payload as HallazgosResponse };
  } catch {
    return {
      error:
        'Se cortó la conexión antes de que el servidor contestara. Revisa tu red e intenta otra vez, dejando esta página abierta.',
    };
  }
}

async function fileToResizedBase64(
  file: File,
  maxEdge: number = MAX_EDGE,
  quality: number = JPEG_QUALITY,
): Promise<{ base64: string; mimeType: string }> {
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

  const scale = Math.min(1, maxEdge / Math.max(image.width, image.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(image.width * scale);
  canvas.height = Math.round(image.height * scale);
  const context = canvas.getContext('2d');
  if (!context) throw new Error('No se pudo preparar la foto');
  context.drawImage(image, 0, 0, canvas.width, canvas.height);

  const resized = canvas.toDataURL('image/jpeg', quality);
  return { base64: resized.split(',')[1], mimeType: 'image/jpeg' };
}

/** Lee el archivo tal cual, sin pasar por el canvas: respaldo cuando decodificar falla o tarda. */
function fileToRawBase64(file: File): Promise<{ base64: string; mimeType: string }> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result);
      const comma = result.indexOf(',');
      resolve({ base64: comma >= 0 ? result.slice(comma + 1) : result, mimeType: file.type || 'image/jpeg' });
    };
    reader.onerror = () => reject(new Error('No se pudo leer la foto'));
    reader.readAsDataURL(file);
  });
}

/** Carrera contra el reloj: si la promesa no contesta a tiempo, se rechaza. */
function withTimeout<T>(work: Promise<T>, ms: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('timeout')), ms);
    work.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

/** Suma de los base64 de una visita, en caracteres. */
function payloadSize(photos: PreparedPhoto[]): number {
  return photos.reduce((total, photo) => total + photo.base64.length, 0);
}

/**
 * Si la visita no cabe en el cuerpo del POST, se vuelve a comprimir cada foto
 * desde el archivo original: bajar la calidad se nota menos que perder una foto.
 */
async function fitBudget(photos: PreparedPhoto[]): Promise<PreparedPhoto[]> {
  if (payloadSize(photos) <= PAYLOAD_BUDGET) return photos;
  const tighter: PreparedPhoto[] = [];
  for (const photo of photos) {
    const encoded = await fileToResizedBase64(photo.file, 1024, 0.65);
    tighter.push({ ...photo, base64: encoded.base64, mimeType: encoded.mimeType });
  }
  return tighter;
}

/**
 * Traduce la respuesta de error del servidor a algo que la persona pueda hacer.
 * El servidor ya manda un texto propio en casi todos los casos; cuando no
 * (por ejemplo un 413 del borde de Vercel, que contesta en texto plano), se
 * arma el mensaje con el código, sin culpar a la red.
 */
async function readServerError(res: Response, fallback: string): Promise<string> {
  const payload = await res.json().catch(() => null);
  if (payload?.error) return String(payload.error);
  if (res.status === 413) {
    return 'Las fotos pesan más de lo que el servidor acepta. Intenta con menos fotos o con fotos más ligeras.';
  }
  if (res.status === 429) {
    return 'Demasiadas evaluaciones seguidas desde este dispositivo. Espera unos minutos e intenta de nuevo.';
  }
  if (res.status === 503) {
    return 'La evaluación no está disponible en este momento. Intenta de nuevo en un rato.';
  }
  if (res.status === 502 || res.status === 504) {
    return 'El servidor tardó demasiado en contestar. Intenta de nuevo, si puedes con menos fotos.';
  }
  return `${fallback} (código ${res.status})`;
}

export default function MvpPage() {
  const cameraRef = useRef<HTMLInputElement>(null);
  const galleryRef = useRef<HTMLInputElement>(null);
  const [tomas, setTomas] = useState<Toma[]>([]);
  const [ready, setReady] = useState(false);
  const [step, setStep] = useState<Step>('intro');
  const [index, setIndex] = useState(0);
  const [shots, setShots] = useState<Shot[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reportes, setReportes] = useState<Record<string, ReporteToma>>({});
  const [evalState, setEvalState] = useState<Record<string, TomaState>>({});
  /** Índice del hallazgo que se está viendo en grande; null cuando el visor está cerrado. */
  const [foto, setFoto] = useState<number | null>(null);
  /** Dónde empezó el dedo en el visor, para pasar de foto deslizando. */
  const visorDesde = useRef<number | null>(null);

  // El recorrido viene del servidor: son las mismas tomas del protocolo, en orden.
  useEffect(() => {
    let cancelled = false;
    fetch('/api/mvp/capabilities')
      .then((res) => (res.ok ? res.json() : null))
      .then((payload) => {
        if (cancelled || !Array.isArray(payload?.tomas)) return;
        setTomas(
          payload.tomas.filter(
            (t: unknown): t is Toma =>
              typeof t === 'object' && t !== null && typeof (t as { id?: unknown }).id === 'string',
          ),
        );
      })
      .catch(() => {
        /* sin tomas no hay recorrido: se queda en la entrada */
      })
      .finally(() => {
        if (!cancelled) setReady(true);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // Al llegar al repaso, el resultado se arma en cuanto termina la última toma evaluada.
  useEffect(() => {
    if (step !== 'analyzing') return;
    const pending = Object.values(evalState).some((state) => state === 'running');
    if (!pending) setStep('result');
  }, [evalState, step]);

  const goNext = useCallback(
    (next: number) => {
      if (next >= tomas.length) {
        setStep('review');
        return;
      }
      setIndex(next);
      setStep('capture');
    },
    [tomas.length],
  );

  /**
   * Evalúa una sola toma en cuanto llega su foto. Así el recorrido no depende
   * de una petición larga al final: si se corta la conexión, lo ya evaluado
   * queda y se puede seguir con la toma siguiente.
   */
  const evaluateShot = useCallback(async (toma: Toma, shot: Shot) => {
    setEvalState((current) => ({ ...current, [toma.id]: 'running' }));
    const result = await sendReporte({
      file: shot.file,
      base64: shot.base64,
      mimeType: shot.mimeType,
      previewUrl: shot.previewUrl,
      toma: shot.toma,
    });
    if ('error' in result) {
      setEvalState((current) => ({ ...current, [toma.id]: 'error' }));
      setError(result.error);
      return;
    }
    setReportes((current) => ({
      ...current,
      [toma.id]: {
        corregir: result.payload.corregir ?? [],
        bien: result.payload.bien ?? [],
        photoUrl: shot.previewUrl,
        label: toma.label,
        zonaOk: result.payload.zona_ok !== false,
      },
    }));
    setEvalState((current) => ({ ...current, [toma.id]: 'done' }));
  }, []);

  const onPick = useCallback(
    async (files: FileList | null) => {
      const toma = tomas[index];
      if (!files || files.length === 0 || !toma) return;
      const file = files[0];
      setBusy(true);
      setError(null);
      // La toma cuenta como cargada en cuanto la persona elige la foto: si la
      // decodificación falla o se queda colgada, la foto no se pierde del recorrido.
      const previewUrl = URL.createObjectURL(file);
      const base: Shot = {
        file,
        base64: '',
        mimeType: file.type || 'image/jpeg',
        previewUrl,
        toma: toma.id,
        tomaLabel: toma.label,
      };
      setShots((current) => [...current.filter((item) => item.toma !== toma.id), base]);
      setReportes((current) =>
        // Si se repite una toma, su reporte viejo se va antes de juzgar la nueva foto.
        Object.fromEntries(Object.entries(current).filter(([key]) => key !== toma.id)),
      );
      setEvalState((current) => ({ ...current, [toma.id]: 'running' }));
      goNext(index + 1);
      try {
        let encoded: { base64: string; mimeType: string };
        try {
          encoded = await withTimeout(
            fileToResizedBase64(file, VISIT_MAX_EDGE, VISIT_JPEG_QUALITY),
            ENCODE_TIMEOUT_MS,
          );
        } catch {
          // El teléfono no pudo decodificarla a tiempo: se manda el archivo tal cual.
          encoded = await fileToRawBase64(file);
        }
        setShots((current) =>
          current.map((item) => (item.previewUrl === previewUrl ? { ...item, ...encoded } : item)),
        );
        void evaluateShot(toma, { ...base, ...encoded });
      } catch {
        setEvalState((current) => ({ ...current, [toma.id]: 'error' }));
        setError(`No se pudo preparar la foto de "${toma.label}". Intenta con otra; la toma quedó marcada.`);
      } finally {
        setBusy(false);
        if (cameraRef.current) cameraRef.current.value = '';
        if (galleryRef.current) galleryRef.current.value = '';
      }
    },
    [evaluateShot, goNext, index, tomas],
  );

  const startResult = useCallback(() => {
    if (shots.length === 0) {
      setError('Toma al menos una foto para evaluar.');
      return;
    }
    setError(null);
    setStep('analyzing');
  }, [shots.length]);

  const restart = useCallback(() => {
    setShots((current) => {
      current.forEach((shot) => URL.revokeObjectURL(shot.previewUrl));
      return [];
    });
    setReportes({});
    setEvalState({});
    setError(null);
    setIndex(0);
    setStep('intro');
  }, []);

  // Lo que el resultado muestra sale de los reportes de cada foto: hallazgos por
  // un lado, confirmaciones por el otro. Nada de criterios sin veredicto.
  const corregir = Object.entries(reportes).flatMap(([tomaId, reporte]) =>
    reporte.corregir.map((hallazgo) => ({ ...hallazgo, tomaId, photoUrl: reporte.photoUrl, label: reporte.label })),
  );
  // Las confirmaciones se juntan de las doce fotos y se quedan las primeras: en
  // un teléfono, cuarenta líneas de "esto está bien" no las lee nadie.
  const bienTodas = Object.entries(reportes).flatMap(([tomaId, reporte]) =>
    reporte.bien.map((linea) => ({ linea, tomaId, label: reporte.label })),
  );
  const bien: typeof bienTodas = [];
  for (const item of bienTodas) {
    const clave = item.linea.toLowerCase().slice(0, 40);
    if (bien.some((previa) => previa.linea.toLowerCase().slice(0, 40) === clave)) continue;
    bien.push(item);
    if (bien.length >= 8) break;
  }

  // Fotos que no son de la zona: se avisa con la toma a la que pertenecen y se
  // ofrece volver a tomarla, en lugar de dejar el resultado en blanco.
  const noZona = Object.entries(reportes)
    .filter(([, reporte]) => reporte.zonaOk === false)
    .map(([tomaId, reporte]) => ({ tomaId, label: reporte.label }));

  // Las tomas que faltan se piden aquí, antes de cerrar, no en el resultado.
  const missedTomas = tomas.filter((toma) => !shots.some((shot) => shot.toma === toma.id));

  const evaluated = Object.values(evalState).filter((state) => state === 'done').length;
  const running = Object.values(evalState).some((state) => state === 'running');
  // Reloj visible mientras se evalúa: si tarda, que se vea que sigue trabajando.
  const [elapsed, setElapsed] = useState(0);
  useEffect(() => {
    if (!running) {
      setElapsed(0);
      return;
    }
    const started = Date.now();
    const timer = setInterval(() => setElapsed(Math.round((Date.now() - started) / 1000)), 1000);
    return () => clearInterval(timer);
  }, [running]);
  const progress = tomas.length > 0 ? Math.round((shots.length / tomas.length) * 100) : 0;
  const currentState = tomas[index] ? evalState[tomas[index].id] : undefined;

  return (
    <main className="mvp">
      <div className="mvp__top">
        <img className="mvp__logo" src={LOGO} alt="Multi Llantas" />
      </div>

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

      {step === 'intro' && (
        <section className="mvp__intro">
          <h1 className="mvp__title">Recorrido del punto de venta</h1>
          <p className="mvp__lead">
            Vamos a recorrer la sucursal toma por toma. En cada una te decimos qué fotografiar. Al final te decimos qué
            hay que corregir.
          </p>
          <button
            className="btn btn--primary mvp__big"
            onClick={() => {
              setIndex(0);
              setStep('capture');
            }}
            disabled={!ready || tomas.length === 0}
          >
            {ready && tomas.length > 0 ? 'Empezar' : 'Preparando…'}
          </button>
        </section>
      )}

      {step === 'capture' && tomas[index] && (
        <section className="mvp__step">
          <div className="mvp__bar">
            <span style={{ width: `${Math.round((index / tomas.length) * 100)}%` }} />
          </div>
          <p className="mvp__count">
            Toma {index + 1} de {tomas.length}
          </p>
          <h1 className="mvp__toma">{tomas[index].label}</h1>
          <p className="mvp__detail">{tomas[index].detail}</p>

          <button
            className="btn btn--primary mvp__big"
            onClick={() => cameraRef.current?.click()}
            disabled={busy}
          >
            Tomar foto
          </button>
          <button
            className="btn btn--secondary mvp__big"
            onClick={() => galleryRef.current?.click()}
            disabled={busy}
          >
            Subir de la galería
          </button>
          <button className="mvp__skip" onClick={() => goNext(index + 1)} disabled={busy}>
            No la puedo tomar
          </button>

          {evaluated > 0 && (
            <p className="mvp__status">
              {evaluated} de {shots.length} tomas evaluadas
              {running ? ' · evaluando…' : ''}
            </p>
          )}
          {currentState === 'error' && error && <p className="mvp__error">{error}</p>}
        </section>
      )}

      {step === 'review' && (
        <section className="mvp__step">
          <div className="mvp__bar">
            <span style={{ width: `${progress}%` }} />
          </div>
          <h1 className="mvp__title">
            Llevas {shots.length} de {tomas.length} fotos
          </h1>
          <p className="mvp__status">
            {running
              ? 'Terminando de evaluar la última toma…'
              : evaluated === shots.length
                ? 'Todas las tomas están evaluadas.'
                : `Evaluadas ${evaluated} de ${shots.length}.`}
          </p>
          {missedTomas.length > 0 && (
            <p className="mvp__detail">
              Te falta{missedTomas.length === 1 ? '' : 'n'} {missedTomas.length} toma
              {missedTomas.length === 1 ? '' : 's'}: {missedTomas.map((toma) => toma.label).join(', ')}. Tómala
              {missedTomas.length === 1 ? '' : 's'} ahora tocándola en la lista; si no, el resultado sale con lo que
              llevas.
            </p>
          )}
          <button
            className="btn btn--primary mvp__big"
            onClick={startResult}
            disabled={shots.length === 0 || running}
            aria-busy={running}
          >
            {running
              ? `Evaluando ${evaluated} de ${shots.length}… ${elapsed} s`
              : shots.length === 0
                ? 'Falta cargar fotos'
                : `Evaluar ${shots.length} foto${shots.length === 1 ? '' : 's'}`}
          </button>
          {running && (
            <p className="mvp__detail">
              Faltan {shots.length - evaluated} toma{shots.length - evaluated === 1 ? '' : 's'} por evaluar. Cada una
              tarda unos segundos; no cierres esta página.
            </p>
          )}
          <ul className="mvp__list">
            {tomas.map((toma, position) => {
              const taken = shots.some((shot) => shot.toma === toma.id);
              return (
                <li key={toma.id}>
                  <button
                    onClick={() => {
                      setIndex(position);
                      setStep('capture');
                    }}
                  >
                    <span className={taken ? 'mvp__check' : 'mvp__dash'}>{taken ? '✓' : '—'}</span>
                    <span>
                      {position + 1}. {toma.label}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
          {error && <p className="mvp__error">{error}</p>}
        </section>
      )}

      {step === 'analyzing' && (
        <section className="mvp__step">
          <h1 className="mvp__title">Terminando de evaluar</h1>
          <div className="mvp__bar mvp__bar--busy">
            <span />
          </div>
          <p className="mvp__detail">
            {evaluated} de {shots.length} tomas evaluadas · {elapsed} s. No cierres esta página: el resultado sale solo
            en cuanto terminen las que faltan.
          </p>
        </section>
      )}

      {step === 'result' && (
        <section className="mvp__result">
          <h1 className="mvp__title">Resultado de la visita</h1>

          {(corregir.length > 0 || noZona.length === 0) && (
            <h2 className="mvp__section">Esto hay que corregir</h2>
          )}
          {corregir.length === 0 ? (
            noZona.length === 0 ? (
              <p className="mvp__none">Con estas fotos no encontramos nada que corregir.</p>
            ) : null
          ) : (
            <ul className="mvp__findings">
              {corregir.map((hallazgo, position) => (
                <li key={`${hallazgo.tomaId}-${hallazgo.titulo}`}>
                  <button
                    type="button"
                    className="mvp__thumb"
                    onClick={() => setFoto(position)}
                    aria-label={`Ver en grande la foto de ${hallazgo.titulo}`}
                  >
                    <img src={hallazgo.photoUrl} alt="" />
                  </button>
                  <div>
                    <strong>{hallazgo.titulo}</strong>
                    <p>{hallazgo.porque || hallazgo.label}</p>
                  </div>
                </li>
              ))}
            </ul>
          )}

          {noZona.length > 0 && (
            <>
              <h2 className="mvp__section">Fotos que no corresponden</h2>
              <ul className="mvp__findings">
                {noZona.map((item) => (
                  <li key={item.tomaId} style={{ display: 'block' }}>
                    <div>
                      <strong>La foto no muestra la zona de esta toma</strong>
                      <p>{item.label}</p>
                      <button
                        type="button"
                        className="mvp__retry"
                        onClick={() => {
                          const next = tomas.findIndex((toma) => toma.id === item.tomaId);
                          if (next >= 0) {
                            setIndex(next);
                            setStep('capture');
                          }
                        }}
                      >
                        Volver a tomar esta foto
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            </>
          )}

          {bien.length > 0 && (
            <>
              <h2 className="mvp__section">Esto está bien</h2>
              <ul className="mvp__good">
                {bien.map((item) => (
                  <li key={`${item.tomaId}-${item.linea}`}>
                    <span className="mvp__check">✓</span>
                    <span>{item.linea}</span>
                  </li>
                ))}
              </ul>
            </>
          )}

          <button className="btn btn--primary mvp__big" onClick={restart}>
            Hacer otra visita
          </button>

          {foto !== null && corregir[foto] && (
            <div
              className="mvp__viewer"
              role="dialog"
              aria-modal="true"
              onClick={() => setFoto(null)}
              onTouchStart={(event) => {
                const toque = event.touches[0];
                if (toque) visorDesde.current = toque.clientX;
              }}
              onTouchEnd={(event) => {
                const toque = event.changedTouches[0];
                const desde = visorDesde.current;
                visorDesde.current = null;
                if (!toque || desde === null) return;
                const delta = toque.clientX - desde;
                if (Math.abs(delta) < 50) return;
                setFoto((actual) => {
                  if (actual === null) return actual;
                  return delta < 0 ? (actual + 1) % corregir.length : (actual - 1 + corregir.length) % corregir.length;
                });
              }}
            >
              <div className="mvp__viewer-card" onClick={(event) => event.stopPropagation()}>
              <img src={corregir[foto].photoUrl} alt="" />
              <div className="mvp__viewer-text">
                <strong>{corregir[foto].titulo}</strong>
                <p>{corregir[foto].porque || corregir[foto].label}</p>
              </div>
              <div className="mvp__viewer-nav" onClick={(event) => event.stopPropagation()}>
                <button
                  type="button"
                  onClick={() =>
                    setFoto((foto - 1 + corregir.length) % corregir.length)
                  }
                  aria-label="Foto anterior"
                >
                  ‹
                </button>
                <span>
                  {foto + 1} de {corregir.length}
                </span>
                <button
                  type="button"
                  onClick={() => setFoto((foto + 1) % corregir.length)}
                  aria-label="Foto siguiente"
                >
                  ›
                </button>
              </div>
              <button
                type="button"
                className="mvp__viewer-close"
                onClick={(event) => {
                  event.stopPropagation();
                  setFoto(null);
                }}
              >
                Cerrar
              </button>
              </div>
            </div>
          )}
        </section>
      )}

      <style jsx>{`
        .mvp {
          --azul: #005c96;
          --rojo: #e32323;
          --tinta: #14202b;
          --gris: #5d6b78;
          --linea: #dde4ea;
          --fondo: #f2f5f8;
          min-height: 100vh;
          background: var(--fondo);
          padding: 0 0 2.5rem;
          color: var(--tinta);
          font-family: system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif;
        }
        .mvp__top {
          background: #fff;
          padding: 0.9rem 1rem;
          border-bottom: 1px solid var(--linea);
          display: flex;
          align-items: center;
          justify-content: flex-start;
        }
        .mvp__logo {
          height: 64px;
          width: auto;
          max-width: 100%;
          object-fit: contain;
          display: block;
        }
        .mvp__intro,
        .mvp__step,
        .mvp__result {
          margin: 1rem;
          background: #fff;
          border-radius: 14px;
          box-shadow: 0 1px 3px rgba(16, 42, 67, 0.12);
          padding: 1.1rem;
        }
        .mvp__title {
          font-size: 1.5rem;
          line-height: 1.2;
          margin: 0 0 0.6rem;
        }
        .mvp__lead {
          margin: 0 0 1.2rem;
          font-size: 1rem;
          line-height: 1.45;
          color: var(--gris);
        }
        .mvp__count {
          margin: 0.8rem 0 0.2rem;
          font-size: 0.85rem;
          letter-spacing: 0.04em;
          text-transform: uppercase;
          color: var(--gris);
        }
        .mvp__toma {
          font-size: 1.5rem;
          line-height: 1.2;
          margin: 0 0 0.5rem;
        }
        .mvp__detail {
          margin: 0 0 1.1rem;
          font-size: 1rem;
          line-height: 1.45;
          color: var(--gris);
        }
        .mvp__status {
          margin: 0.9rem 0 0;
          font-size: 0.85rem;
          color: #1a7f37;
        }
        .mvp__bar {
          height: 6px;
          border-radius: 999px;
          background: #e6ecf1;
          overflow: hidden;
        }
        .mvp__bar span {
          display: block;
          height: 100%;
          background: var(--azul);
          transition: width 0.25s ease;
        }
        .mvp__bar--busy span {
          width: 40%;
          animation: mvp-slide 1.1s ease-in-out infinite;
        }
        @keyframes mvp-slide {
          0% {
            transform: translateX(-40%);
          }
          100% {
            transform: translateX(260%);
          }
        }
        .mvp__skip {
          display: block;
          width: 100%;
          margin-top: 0.9rem;
          padding: 0.9rem;
          background: none;
          border: 0;
          color: var(--gris);
          font-size: 0.95rem;
          text-decoration: underline;
        }
        .mvp__list,
        .mvp__findings,
        .mvp__good,
        .mvp__missing {
          list-style: none;
          margin: 1rem 0 0;
          padding: 0;
        }
        .mvp__list li + li {
          border-top: 1px solid var(--linea);
        }
        .mvp__list button {
          display: flex;
          gap: 0.6rem;
          align-items: baseline;
          width: 100%;
          padding: 0.75rem 0;
          background: none;
          border: 0;
          text-align: left;
          font-size: 0.95rem;
          color: var(--tinta);
        }
        .mvp__check {
          color: #1a7f37;
        }
        .mvp__dash {
          color: var(--gris);
        }
        .mvp__section {
          margin: 1.6rem 0 0.6rem;
          font-size: 1.1rem;
        }
        .mvp__findings li {
          display: flex;
          gap: 0.8rem;
          padding: 0.8rem 0;
          border-top: 1px solid var(--linea);
        }
        .mvp__findings img {
          width: 84px;
          height: 84px;
          object-fit: cover;
          border-radius: 8px;
          flex: 0 0 auto;
          background: #e6ecf1;
        }
        .mvp__findings strong {
          display: block;
          font-size: 0.98rem;
          line-height: 1.3;
          margin-bottom: 0.25rem;
        }
        .mvp__findings p {
          margin: 0;
          font-size: 0.9rem;
          line-height: 1.4;
          color: var(--gris);
        }
        .mvp__good li {
          padding: 0.5rem 0;
          border-top: 1px solid var(--linea);
          font-size: 0.95rem;
        }
        .mvp__missing li {
          padding: 0.6rem 0;
          border-top: 1px solid var(--linea);
        }
        .mvp__missing strong {
          display: block;
          font-size: 0.95rem;
        }
        .mvp__missing span {
          font-size: 0.85rem;
          color: var(--gris);
        }
        .mvp__none {
          margin: 0;
          font-size: 0.95rem;
          color: var(--gris);
        }
        .mvp__retry {
          margin: 0.7rem 0 0;
          padding: 0.7rem 1.2rem;
          border: 1px solid var(--linea);
          border-radius: 8px;
          background: #fff;
          color: inherit;
          font: inherit;
          font-size: 0.95rem;
          cursor: pointer;
        }
        .mvp__retry:active {
          background: #f2f2f2;
        }
        .mvp__error {
          margin: 1rem 0 0;
          padding: 0.75rem;
          border-radius: 8px;
          background: #fdecea;
          color: #8a1c12;
          font-size: 0.9rem;
          line-height: 1.4;
        }
        .mvp__big {
          display: block;
          width: 100%;
          min-height: 58px;
          margin-top: 0.7rem;
          border-radius: 12px;
          font-size: 1.05rem;
          font-weight: 600;
        }
        .btn {
          border: 0;
          cursor: pointer;
          font-family: inherit;
        }
        .btn--primary {
          background: var(--rojo);
          color: #fff;
        }
        .btn--secondary {
          background: #fff;
          color: var(--azul);
          border: 2px solid var(--azul);
        }
        .btn:disabled {
          opacity: 0.6;
          cursor: default;
        }
        .mvp__good li {
          display: flex;
          align-items: flex-start;
          gap: 0.5rem;
        }
        .mvp__good li .mvp__check {
          flex: 0 0 auto;
          margin-top: 0.15rem;
        }
        .mvp__thumb {
          padding: 0;
          border: 0;
          background: none;
          cursor: zoom-in;
          border-radius: 10px;
          overflow: hidden;
          display: block;
        }
        .mvp__thumb img {
          display: block;
        }
        .mvp__viewer {
          position: fixed;
          inset: 0;
          z-index: 1000;
          background: #0a0e12;
          display: flex;
          flex-direction: column;
          justify-content: center;
          gap: 0.9rem;
          padding: 1rem 1rem 1.4rem;
        }
        .mvp__viewer-card {
          width: min(100%, 560px);
          margin: 0 auto;
          padding: 0.7rem 0.7rem 0.9rem;
          background: #171c22;
          border: 1px solid rgba(255, 255, 255, 0.08);
          border-radius: 16px;
          display: flex;
          flex-direction: column;
          gap: 0.6rem;
        }
        .mvp__viewer img {
          width: 100%;
          max-height: 56vh;
          object-fit: contain;
          border-radius: 10px;
          background: #0a0e12;
        }
        .mvp__viewer-text {
          color: #fff;
          font-size: 0.95rem;
          line-height: 1.35;
        }
        .mvp__viewer-text strong {
          display: block;
          font-size: 1.08rem;
          margin-bottom: 0.25rem;
        }
        .mvp__viewer-text p {
          margin: 0;
          color: #d8dee4;
        }
        .mvp__viewer-nav {
          display: flex;
          align-items: center;
          justify-content: center;
          gap: 1.1rem;
          color: #fff;
          font-size: 0.95rem;
        }
        .mvp__viewer-nav button {
          background: rgba(255, 255, 255, 0.16);
          color: #fff;
          border: 0;
          border-radius: 10px;
          min-width: 64px;
          min-height: 46px;
          font-size: 1.5rem;
          line-height: 1;
          cursor: pointer;
        }
        .mvp__viewer-close {
          align-self: center;
          background: #fff;
          color: #14202b;
          border: 0;
          border-radius: 10px;
          padding: 0.8rem 2rem;
          font-size: 1rem;
          font-weight: 600;
          cursor: pointer;
        }
      `}</style>
    </main>
  );
}

type TomaState = 'running' | 'done' | 'error';

interface Shot {
  file: File;
  base64: string;
  mimeType: string;
  previewUrl: string;
  toma: string;
  tomaLabel: string;
}

/** Una toma del recorrido, tal como la manda el servidor. */
interface Toma {
  id: string;
  label: string;
  detail: string;
  criteria: string[];
}

/** Pantalla del recorrido. */
type Step = 'intro' | 'capture' | 'review' | 'analyzing' | 'result';
