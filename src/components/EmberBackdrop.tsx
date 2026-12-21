import { useEffect, useRef } from 'react';

interface Ember {
  x: number;
  y: number;
  size: number;
  vy: number;
  vx: number;
  alpha: number;
  hue: 'gold' | 'crimson';
  phase: number;
}

export function EmberBackdrop() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let width = window.innerWidth;
    let height = window.innerHeight;
    let rafId = 0;

    const resize = () => {
      width = window.innerWidth;
      height = window.innerHeight;
      canvas.width = width;
      canvas.height = height;
    };
    resize();

    const count = width < 768 ? 18 : 34;
    const embers: Ember[] = Array.from({ length: count }, () => ({
      x: Math.random() * width,
      y: Math.random() * height,
      size: 0.9 + Math.random() * 1.9,
      vy: 0.2 + Math.random() * 0.45,
      vx: (Math.random() - 0.5) * 0.25,
      alpha: 0.14 + Math.random() * 0.42,
      hue: Math.random() > 0.34 ? 'gold' : 'crimson',
      phase: Math.random() * Math.PI * 2,
    }));

    let tick = 0;
    const render = () => {
      tick += 0.015;
      ctx.clearRect(0, 0, width, height);

      for (const e of embers) {
        e.y -= e.vy;
        e.x += e.vx + Math.sin(tick + e.phase) * 0.18;

        if (e.y < -12) {
          e.y = height + 12;
          e.x = Math.random() * width;
        }
        if (e.x < -12) e.x = width + 12;
        if (e.x > width + 12) e.x = -12;

        const twinkle = 0.7 + 0.3 * Math.sin(tick * 2.2 + e.phase);
        const a = e.alpha * twinkle;
        ctx.beginPath();
        ctx.arc(e.x, e.y, e.size, 0, Math.PI * 2);
        ctx.fillStyle =
          e.hue === 'gold'
            ? `rgba(226, 192, 116, ${a.toFixed(3)})`
            : `rgba(196, 54, 54, ${(a * 0.85).toFixed(3)})`;
        ctx.fill();
      }

      rafId = window.requestAnimationFrame(render);
    };

    rafId = window.requestAnimationFrame(render);
    window.addEventListener('resize', resize);
    return () => {
      window.cancelAnimationFrame(rafId);
      window.removeEventListener('resize', resize);
    };
  }, []);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className="fixed inset-0 pointer-events-none z-0 opacity-75"
    />
  );
}
