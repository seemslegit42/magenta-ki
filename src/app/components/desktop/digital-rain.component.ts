import { isPlatformBrowser } from '@angular/common';
import {
  afterNextRender,
  Component,
  DestroyRef,
  ElementRef,
  inject,
  PLATFORM_ID,
  viewChild,
} from '@angular/core';

const GLYPHS = '01ΛΞアイウエオカキクケコサシスセソ01';
const HEAD = 'rgba(245, 255, 250, 0.7)';
const TRAIL_A = 'rgba(62, 185, 145, 0.45)';
const TRAIL_B = 'rgba(224, 33, 138, 0.32)';

interface Column {
  x: number;
  y: number;
  speed: number;
  trail: number;
  magenta: boolean;
}

@Component({
  selector: 'app-digital-rain',
  standalone: true,
  template: `<canvas #surface class="block h-full w-full" aria-hidden="true"></canvas>`,
  styles: `
    :host {
      display: block;
      position: absolute;
      inset: 0;
      pointer-events: none;
      mix-blend-mode: screen;
      opacity: 0.72;
      z-index: 1;
    }
  `,
})
export class DigitalRainComponent {
  private readonly surface = viewChild.required<ElementRef<HTMLCanvasElement>>('surface');
  private readonly destroyRef = inject(DestroyRef);
  private readonly platformId = inject(PLATFORM_ID);

  constructor() {
    afterNextRender(() => this.start());
  }

  private start(): void {
    if (!isPlatformBrowser(this.platformId)) {
      return;
    }
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      return;
    }

    const canvas = this.surface().nativeElement;
    const ctx = canvas.getContext('2d', { alpha: true });
    if (!ctx) {
      return;
    }

    let columns: Column[] = [];
    let glyphSize = 14;
    let frame = 0;
    let paused = document.hidden;

    const resize = (): void => {
      const host = canvas.parentElement ?? canvas;
      const width = Math.max(1, host.clientWidth);
      const height = Math.max(1, host.clientHeight);
      const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      glyphSize = width < 640 ? 15 : 14;
      const count = Math.max(12, Math.floor(width / (width < 640 ? 18 : 16)));
      columns = Array.from({ length: count }, (_, i) => this.spawnColumn(i, count, width, height));
    };

    const tick = (): void => {
      if (paused) {
        frame = requestAnimationFrame(tick);
        return;
      }
      const width = canvas.clientWidth;
      const height = canvas.clientHeight;
      ctx.clearRect(0, 0, width, height);
      ctx.font = `${glyphSize}px ui-monospace, SFMono-Regular, Menlo, monospace`;
      ctx.textBaseline = 'top';

      for (const col of columns) {
        col.y += col.speed;
        if (col.y - col.trail * glyphSize > height + glyphSize) {
          const index = columns.indexOf(col);
          columns[index] = this.spawnColumn(index, columns.length, width, height, true);
          continue;
        }
        for (let i = 0; i < col.trail; i++) {
          const gy = col.y - i * glyphSize;
          if (gy < -glyphSize || gy > height) {
            continue;
          }
          const fade = 1 - i / col.trail;
          ctx.fillStyle = i === 0 ? HEAD : col.magenta ? TRAIL_B : TRAIL_A;
          ctx.globalAlpha = fade * (i === 0 ? 0.9 : 0.55);
          const ch = GLYPHS[(Math.floor(col.y / glyphSize) + i + Math.floor(col.x)) % GLYPHS.length];
          ctx.fillText(ch, col.x, gy);
        }
        ctx.globalAlpha = 1;
      }

      frame = requestAnimationFrame(tick);
    };

    const onVisibility = (): void => {
      paused = document.hidden;
    };

    resize();
    const observer = new ResizeObserver(() => resize());
    observer.observe(canvas.parentElement ?? canvas);
    document.addEventListener('visibilitychange', onVisibility);
    frame = requestAnimationFrame(tick);

    this.destroyRef.onDestroy(() => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      document.removeEventListener('visibilitychange', onVisibility);
    });
  }

  private spawnColumn(index: number, count: number, width: number, height: number, recycle = false): Column {
    const gutter = width / count;
    return {
      x: index * gutter + gutter * 0.25,
      y: recycle ? -Math.random() * height * 0.4 : Math.random() * height,
      speed: 0.55 + Math.random() * 0.85,
      trail: 8 + Math.floor(Math.random() * 7),
      magenta: index % 5 === 0,
    };
  }
}
