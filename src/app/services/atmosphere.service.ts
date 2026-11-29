import { Injectable, signal } from '@angular/core';

const STORAGE_KEY = 'lxvos.desktop.digital-rain';

@Injectable({ providedIn: 'root' })
export class AtmosphereService {
  private readonly rain = signal(true);

  readonly rainEnabled = this.rain.asReadonly();

  constructor() {
    this.hydrate();
  }

  setRainEnabled(enabled: boolean): void {
    this.rain.set(enabled);
    try {
      localStorage.setItem(STORAGE_KEY, enabled ? '1' : '0');
    } catch {
      // Keep the in-memory preference even if storage is unavailable.
    }
  }

  toggleRain(): void {
    this.setRainEnabled(!this.rain());
  }

  private hydrate(): void {
    try {
      const stored = localStorage.getItem(STORAGE_KEY);
      if (stored === '0') {
        this.rain.set(false);
      } else if (stored === '1') {
        this.rain.set(true);
      }
    } catch {
      this.rain.set(true);
    }
  }
}
