import { describe, expect, it } from 'vitest';
import { MAX_VISIT_PHOTOS, visitCapabilities } from '@/lib/engine/visit-capabilities';

function env(values: Record<string, string>): NodeJS.ProcessEnv {
  return values as unknown as NodeJS.ProcessEnv;
}

describe('visitCapabilities', () => {
  it('sin el motor nuevo, la página se queda en una foto', () => {
    const out = visitCapabilities(env({}));
    expect(out.visit).toBe(false);
    expect(out.engine).toBe('single');
    expect(out.maxPhotos).toBe(MAX_VISIT_PHOTOS);
  });

  it('con el modo en dos pasadas pero sin llave, sigue en una foto', () => {
    const out = visitCapabilities(env({ BBM_ENGINE_MODE: 'two-pass' }));
    expect(out.visit).toBe(false);
  });

  it('con el modo en dos pasadas y la llave de OpenRouter, la visita se enciende', () => {
    const out = visitCapabilities(env({ BBM_ENGINE_MODE: 'two-pass', OPENROUTER_API_KEY: 'k' }));
    expect(out.visit).toBe(true);
    expect(out.engine).toBe('two-pass');
    expect(out.maxPhotos).toBe(MAX_VISIT_PHOTOS);
  });

  it('con la llave pero el modo apagado, no se enciende: hay un solo interruptor', () => {
    const out = visitCapabilities(env({ BBM_ENGINE_MODE: 'single', OPENROUTER_API_KEY: 'k' }));
    expect(out.visit).toBe(false);
    expect(out.engine).toBe('single');
  });
});
