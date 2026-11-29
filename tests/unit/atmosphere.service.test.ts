import { beforeEach, describe, expect, it } from 'bun:test';
import { AtmosphereService } from '../../src/app/services/atmosphere.service';

describe('AtmosphereService', () => {
  beforeEach(() => {
    try {
      localStorage.removeItem('lxvos.desktop.digital-rain');
    } catch {
      // jsdom may not persist between files
    }
  });

  it('enables digital rain by default', () => {
    const service = new AtmosphereService();
    expect(service.rainEnabled()).toBe(true);
  });

  it('persists the rain toggle', () => {
    const service = new AtmosphereService();
    service.setRainEnabled(false);
    expect(localStorage.getItem('lxvos.desktop.digital-rain')).toBe('0');

    const restored = new AtmosphereService();
    expect(restored.rainEnabled()).toBe(false);

    restored.toggleRain();
    expect(restored.rainEnabled()).toBe(true);
    expect(localStorage.getItem('lxvos.desktop.digital-rain')).toBe('1');
  });
});
