import React, { useEffect, useRef } from 'react';
import { AmbientEffect, useApp } from '../stores/AppContext';

interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  rotation: number;
  rotSpeed: number;
  swayAmp: number;
  swayFreq: number;
  swayPhase: number;
  flipPhase: number;
  flipSpeed: number;
  alpha: number;
  twinkleSpeed: number;
  variant: number; // 0..1 selector (e.g. crystal snowflake vs soft dot, or petal tint)
}

function getParticleCount(effect: AmbientEffect): number {
  switch (effect) {
    case 'snow':
      return 42;
    case 'sakura':
      return 38;
    case 'apricot':
      return 38;
    case 'stardust':
      return 42;
    default:
      return 0;
  }
}

function createParticle(effect: AmbientEffect, width: number, height: number, scatterY: boolean): Particle {
  const x = Math.random() * width;
  const y = scatterY ? Math.random() * height : effect === 'stardust' ? height + 10 + Math.random() * 40 : -18 - Math.random() * 60;

  if (effect === 'snow') {
    const isCrystal = Math.random() < 0.34;
    return {
      x,
      y,
      vx: (Math.random() - 0.5) * 14,
      vy: isCrystal ? 22 + Math.random() * 22 : 26 + Math.random() * 34,
      size: isCrystal ? 5.5 + Math.random() * 4.5 : 1.6 + Math.random() * 2.8,
      rotation: Math.random() * Math.PI * 2,
      rotSpeed: (Math.random() - 0.5) * 0.9,
      swayAmp: 12 + Math.random() * 22,
      swayFreq: 0.55 + Math.random() * 0.85,
      swayPhase: Math.random() * Math.PI * 2,
      flipPhase: 0,
      flipSpeed: 0,
      alpha: isCrystal ? 0.55 + Math.random() * 0.32 : 0.4 + Math.random() * 0.42,
      twinkleSpeed: 0,
      variant: isCrystal ? 1 : 0,
    };
  }

  if (effect === 'sakura') {
    return {
      x,
      y,
      vx: 8 + Math.random() * 18,
      vy: 28 + Math.random() * 28,
      size: 6 + Math.random() * 5,
      rotation: Math.random() * Math.PI * 2,
      rotSpeed: (Math.random() - 0.5) * 1.4,
      swayAmp: 18 + Math.random() * 26,
      swayFreq: 0.7 + Math.random() * 0.9,
      swayPhase: Math.random() * Math.PI * 2,
      flipPhase: Math.random() * Math.PI * 2,
      flipSpeed: 1.4 + Math.random() * 1.6,
      alpha: 0.62 + Math.random() * 0.28,
      twinkleSpeed: 0,
      variant: Math.random(),
    };
  }

  if (effect === 'apricot') {
    const isBlossom = Math.random() < 0.25;
    return {
      x,
      y,
      vx: 6 + Math.random() * 15,
      vy: 24 + Math.random() * 26,
      size: isBlossom ? 5.5 + Math.random() * 3.5 : 5.5 + Math.random() * 4.5,
      rotation: Math.random() * Math.PI * 2,
      rotSpeed: (Math.random() - 0.5) * 1.3,
      swayAmp: 16 + Math.random() * 24,
      swayFreq: 0.65 + Math.random() * 0.85,
      swayPhase: Math.random() * Math.PI * 2,
      flipPhase: Math.random() * Math.PI * 2,
      flipSpeed: 1.2 + Math.random() * 1.4,
      alpha: 0.68 + Math.random() * 0.26,
      twinkleSpeed: 0,
      variant: isBlossom ? 1 : 0,
    };
  }

  // stardust: gently floating luminous motes
  return {
    x,
    y,
    vx: (Math.random() - 0.5) * 10,
    vy: -(7 + Math.random() * 14),
    size: 1.4 + Math.random() * 2.4,
    rotation: 0,
    rotSpeed: 0,
    swayAmp: 6 + Math.random() * 14,
    swayFreq: 0.35 + Math.random() * 0.6,
    swayPhase: Math.random() * Math.PI * 2,
    flipPhase: Math.random() * Math.PI * 2,
    flipSpeed: 1.1 + Math.random() * 1.8,
    alpha: 0.28 + Math.random() * 0.52,
    twinkleSpeed: 1.2 + Math.random() * 2.0,
    variant: Math.random(),
  };
}

function drawSnowflakeCrystal(ctx: CanvasRenderingContext2D, r: number, stroke: string) {
  ctx.strokeStyle = stroke;
  ctx.lineWidth = Math.max(0.8, r * 0.14);
  ctx.lineCap = 'round';
  ctx.beginPath();
  for (let i = 0; i < 6; i++) {
    const angle = (i * Math.PI) / 3;
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    ctx.moveTo(0, 0);
    ctx.lineTo(cos * r, sin * r);

    // Delicate side barbs at 62% branch length
    const bx = cos * r * 0.62;
    const by = sin * r * 0.62;
    const barbLen = r * 0.28;
    ctx.moveTo(bx, by);
    ctx.lineTo(bx + Math.cos(angle + 0.65) * barbLen, by + Math.sin(angle + 0.65) * barbLen);
    ctx.moveTo(bx, by);
    ctx.lineTo(bx + Math.cos(angle - 0.65) * barbLen, by + Math.sin(angle - 0.65) * barbLen);
  }
  ctx.stroke();
}

function drawSakuraPetal(ctx: CanvasRenderingContext2D, r: number, variant: number) {
  const grad = ctx.createLinearGradient(0, -r, 0, r);
  if (variant < 0.5) {
    grad.addColorStop(0, '#FECDD3');
    grad.addColorStop(0.55, '#FDA4AF');
    grad.addColorStop(1, '#FB7185');
  } else {
    grad.addColorStop(0, '#FFE4E6');
    grad.addColorStop(0.6, '#FBCFE8');
    grad.addColorStop(1, '#F472B6');
  }
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.moveTo(0, r * 0.85);
  ctx.bezierCurveTo(r * 0.82, r * 0.35, r * 0.72, -r * 0.65, r * 0.16, -r * 0.92);
  ctx.lineTo(0, -r * 0.62); // signature sakura petal notch
  ctx.lineTo(-r * 0.16, -r * 0.92);
  ctx.bezierCurveTo(-r * 0.72, -r * 0.65, -r * 0.82, r * 0.35, 0, r * 0.85);
  ctx.closePath();
  ctx.fill();
}

function drawApricotPetal(ctx: CanvasRenderingContext2D, r: number, isBlossom: boolean) {
  if (isBlossom) {
    // Soft 5-petal golden hoa mai blossom
    ctx.fillStyle = '#FACC15';
    for (let i = 0; i < 5; i++) {
      const angle = (i * Math.PI * 2) / 5;
      ctx.save();
      ctx.rotate(angle);
      ctx.beginPath();
      ctx.ellipse(0, -r * 0.56, r * 0.36, r * 0.48, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
    ctx.fillStyle = '#D97706';
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.24, 0, Math.PI * 2);
    ctx.fill();
    return;
  }

  // Single rounded golden apricot petal
  const grad = ctx.createLinearGradient(0, -r, 0, r);
  grad.addColorStop(0, '#FEF08A');
  grad.addColorStop(0.6, '#FACC15');
  grad.addColorStop(1, '#F59E0B');
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.moveTo(0, r * 0.75);
  ctx.bezierCurveTo(r * 0.8, r * 0.35, r * 0.82, -r * 0.68, 0, -r * 0.88);
  ctx.bezierCurveTo(-r * 0.82, -r * 0.68, -r * 0.8, r * 0.35, 0, r * 0.75);
  ctx.closePath();
  ctx.fill();
}

export const AmbientCanvasEffects: React.FC = () => {
  const { ambientEffect, isDarkTheme } = useApp();
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const darkRef = useRef(isDarkTheme);

  useEffect(() => {
    darkRef.current = isDarkTheme;
  }, [isDarkTheme]);

  useEffect(() => {
    if (ambientEffect === 'none') return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let width = window.innerWidth;
    let height = window.innerHeight;
    let dpr = Math.min(window.devicePixelRatio || 1, 2);

    const resize = () => {
      width = window.innerWidth;
      height = window.innerHeight;
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();

    const count = getParticleCount(ambientEffect);
    const particles: Particle[] = Array.from({ length: count }, () =>
      createParticle(ambientEffect, width, height, true)
    );

    let rafId: number | null = null;
    let lastTime = performance.now();
    let elapsed = 0;

    const step = (now: number) => {
      if (document.hidden) {
        rafId = null;
        return;
      }
      const dt = Math.min(0.05, Math.max(0.001, (now - lastTime) / 1000));
      lastTime = now;
      elapsed += dt;

      ctx.clearRect(0, 0, width, height);
      const isDark = darkRef.current;

      for (let i = 0; i < particles.length; i++) {
        const p = particles[i];
        const swayVx = Math.cos(elapsed * p.swayFreq + p.swayPhase) * p.swayAmp;
        p.x += (p.vx + swayVx) * dt;
        p.y += p.vy * dt;
        p.rotation += p.rotSpeed * dt;
        p.flipPhase += p.flipSpeed * dt;

        // Recycle particles smoothly when leaving viewport
        if (ambientEffect === 'stardust') {
          if (p.y < -24) {
            particles[i] = createParticle(ambientEffect, width, height, false);
            continue;
          }
          if (p.x < -20) p.x = width + 18;
          else if (p.x > width + 20) p.x = -18;
        } else {
          if (p.y > height + 26) {
            particles[i] = createParticle(ambientEffect, width, height, false);
            continue;
          }
          if (p.x < -30) p.x = width + 24;
          else if (p.x > width + 30) p.x = -24;
        }

        ctx.save();
        ctx.translate(p.x, p.y);

        if (ambientEffect === 'snow') {
          ctx.globalAlpha = p.alpha;
          if (p.variant === 1) {
            ctx.rotate(p.rotation);
            const stroke = isDark ? 'rgba(241, 245, 249, 0.9)' : 'rgba(100, 145, 200, 0.72)';
            drawSnowflakeCrystal(ctx, p.size, stroke);
          } else {
            const rad = ctx.createRadialGradient(0, 0, 0, 0, 0, p.size);
            if (isDark) {
              rad.addColorStop(0, 'rgba(255, 255, 255, 0.95)');
              rad.addColorStop(1, 'rgba(226, 232, 240, 0)');
            } else {
              rad.addColorStop(0, 'rgba(130, 170, 220, 0.85)');
              rad.addColorStop(1, 'rgba(148, 184, 225, 0)');
            }
            ctx.fillStyle = rad;
            ctx.beginPath();
            ctx.arc(0, 0, p.size, 0, Math.PI * 2);
            ctx.fill();
          }
        } else if (ambientEffect === 'sakura') {
          ctx.globalAlpha = p.alpha;
          ctx.rotate(p.rotation);
          const scaleX = 0.45 + 0.55 * Math.abs(Math.cos(p.flipPhase));
          ctx.scale(scaleX, 1);
          drawSakuraPetal(ctx, p.size, p.variant);
        } else if (ambientEffect === 'apricot') {
          ctx.globalAlpha = p.alpha;
          ctx.rotate(p.rotation);
          const scaleX = p.variant === 1 ? 0.72 + 0.28 * Math.abs(Math.cos(p.flipPhase)) : 0.48 + 0.52 * Math.abs(Math.cos(p.flipPhase));
          ctx.scale(scaleX, 1);
          drawApricotPetal(ctx, p.size, p.variant === 1);
        } else if (ambientEffect === 'stardust') {
          const twinkle = 0.35 + 0.65 * (0.5 + 0.5 * Math.sin(p.flipPhase));
          ctx.globalAlpha = p.alpha * twinkle;
          const haloR = p.size * 3.1;
          const grad = ctx.createRadialGradient(0, 0, 0, 0, 0, haloR);
          if (isDark) {
            if (p.variant < 0.45) {
              grad.addColorStop(0, 'rgba(254, 240, 138, 0.95)');
              grad.addColorStop(0.45, 'rgba(251, 146, 60, 0.38)');
              grad.addColorStop(1, 'rgba(251, 146, 60, 0)');
            } else {
              grad.addColorStop(0, 'rgba(224, 242, 254, 0.95)');
              grad.addColorStop(0.45, 'rgba(122, 162, 247, 0.38)');
              grad.addColorStop(1, 'rgba(122, 162, 247, 0)');
            }
          } else {
            if (p.variant < 0.5) {
              grad.addColorStop(0, 'rgba(234, 88, 12, 0.85)');
              grad.addColorStop(0.5, 'rgba(251, 146, 60, 0.28)');
              grad.addColorStop(1, 'rgba(251, 146, 60, 0)');
            } else {
              grad.addColorStop(0, 'rgba(217, 119, 6, 0.8)');
              grad.addColorStop(0.5, 'rgba(250, 204, 21, 0.26)');
              grad.addColorStop(1, 'rgba(250, 204, 21, 0)');
            }
          }
          ctx.fillStyle = grad;
          ctx.beginPath();
          ctx.arc(0, 0, haloR, 0, Math.PI * 2);
          ctx.fill();
        }

        ctx.restore();
      }

      rafId = window.requestAnimationFrame(step);
    };

    const startLoop = () => {
      if (rafId === null && !document.hidden) {
        lastTime = performance.now();
        rafId = window.requestAnimationFrame(step);
      }
    };

    const stopLoop = () => {
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
        rafId = null;
      }
    };

    const onVisibilityChange = () => {
      if (document.hidden) stopLoop();
      else startLoop();
    };

    window.addEventListener('resize', resize);
    document.addEventListener('visibilitychange', onVisibilityChange);
    startLoop();

    return () => {
      stopLoop();
      window.removeEventListener('resize', resize);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, [ambientEffect]);

  if (ambientEffect === 'none') return null;

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className="fixed inset-0 pointer-events-none z-50"
    />
  );
};
