import { StoryManager } from './storyManager.ts';

/**
 * Weathered architectural ink blueprint ([M] key) for St. Jude's Asylum.
 * Intentionally excludes enemy radar positions to preserve survival-horror tension.
 */
export class AsylumMap {
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly overlayEl: HTMLElement;
  private open = false;
  private lastDrawMs = 0;

  constructor() {
    this.overlayEl = document.getElementById('blueprint-overlay')!;
    this.canvas = document.getElementById('blueprint-canvas') as HTMLCanvasElement;
    this.ctx = this.canvas.getContext('2d')!;
  }

  isOpen(): boolean {
    return this.open;
  }

  setOpen(open: boolean): void {
    this.open = open;
    if (open) this.lastDrawMs = 0;
    this.overlayEl.classList.toggle('hidden', !open);
  }

  toggle(): boolean {
    this.setOpen(!this.open);
    return this.open;
  }

  render(playerX: number, playerZ: number, playerYaw: number, story: StoryManager): void {
    if (!this.open) return;
    const now = performance.now();
    if (this.lastDrawMs > 0 && now - this.lastDrawMs < 66) return;
    this.lastDrawMs = now;
    const w = this.canvas.width;
    const h = this.canvas.height;
    const ctx = this.ctx;

    ctx.fillStyle = '#0b0c0e';
    ctx.fillRect(0, 0, w, h);

    // Subtle faded drafting grid
    ctx.strokeStyle = 'rgba(207, 200, 186, 0.06)';
    ctx.lineWidth = 1;
    for (let gx = 0; gx < w; gx += 32) {
      ctx.beginPath();
      ctx.moveTo(gx, 0);
      ctx.lineTo(gx, h);
      ctx.stroke();
    }
    for (let gy = 0; gy < h; gy += 32) {
      ctx.beginPath();
      ctx.moveTo(0, gy);
      ctx.lineTo(w, gy);
      ctx.stroke();
    }

    const toPx = (wx: number, wz: number): [number, number] => {
      const u = (wx + 80) / 160;
      const v = (wz + 80) / 160;
      return [u * w, v * h];
    };

    const drawRect = (x0: number, z0: number, x1: number, z1: number, label: string, fill: string, stroke: string) => {
      const [px0, py0] = toPx(x0, z0);
      const [px1, py1] = toPx(x1, z1);
      ctx.fillStyle = fill;
      ctx.fillRect(px0, py0, px1 - px0, py1 - py0);
      ctx.strokeStyle = stroke;
      ctx.lineWidth = 1.5;
      ctx.strokeRect(px0, py0, px1 - px0, py1 - py0);
      ctx.fillStyle = 'rgba(207, 200, 186, 0.52)';
      ctx.font = '10px ui-monospace, monospace';
      ctx.textAlign = 'center';
      ctx.fillText(label, (px0 + px1) * 0.5, (py0 + py1) * 0.5 + 3);
    };

    // Architectural zones (North top -> South bottom)
    drawRect(-26, -74, 26, -52, 'GEN YARD', 'rgba(30, 34, 40, 0.45)', 'rgba(207, 200, 186, 0.28)');
    drawRect(-17, -52, 17, -28, 'NORTH MORGUE', 'rgba(48, 22, 24, 0.35)', 'rgba(207, 200, 186, 0.38)');
    drawRect(-16, -28, 16, 2, 'MAIN FOYER', 'rgba(38, 36, 34, 0.5)', 'rgba(207, 200, 186, 0.44)');
    drawRect(16, -28, 56, 2, 'WARD B (EAST)', 'rgba(32, 34, 38, 0.48)', 'rgba(207, 200, 186, 0.38)');
    drawRect(-56, -28, -16, 2, 'SURGERY (WEST)', 'rgba(32, 34, 38, 0.48)', 'rgba(207, 200, 186, 0.38)');
    drawRect(-26, 2, 26, 46, 'COURTYARD', 'rgba(24, 28, 30, 0.38)', 'rgba(207, 200, 186, 0.28)');
    drawRect(-12, 46, 12, 76, 'ARRIVAL ROAD', 'rgba(24, 28, 30, 0.38)', 'rgba(207, 200, 186, 0.25)');

    // Morgue bulkhead status line
    const [mx0, my] = toPx(-3.2, -28);
    const [mx1] = toPx(3.2, -28);
    ctx.strokeStyle = story.morgueDoorOpen ? '#56a35e' : '#b82424';
    ctx.lineWidth = 3.5;
    ctx.beginPath();
    ctx.moveTo(mx0, my);
    ctx.lineTo(mx1, my);
    ctx.stroke();

    // Uncollected cassette markers
    for (const t of story.tapes) {
      if (t.collected) continue;
      const [tx, ty] = toPx(t.x, t.z);
      ctx.fillStyle = '#c98a3b';
      ctx.fillRect(tx - 3, ty - 2, 6, 4);
    }

    // Breaker markers
    for (const b of story.breakers) {
      const [bx, by] = toPx(b.x, b.z);
      ctx.fillStyle = b.activated ? '#56a35e' : '#8c1419';
      ctx.beginPath();
      ctx.arc(bx, by, 5, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#cfc8ba';
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.fillStyle = '#cfc8ba';
      ctx.font = 'bold 9px ui-monospace, monospace';
      ctx.fillText(b.key, bx, by - 8);
    }

    // Extraction beacon once active
    if (story.breakers[2].activated) {
      const [ex, ey] = toPx(story.extractionPoint.x, story.extractionPoint.z);
      ctx.strokeStyle = '#56a35e';
      ctx.lineWidth = 2;
      ctx.strokeRect(ex - 7, ey - 7, 14, 14);
      ctx.fillStyle = '#56a35e';
      ctx.font = 'bold 9px ui-monospace, monospace';
      ctx.fillText('EXTRACT', ex, ey + 17);
    }

    // Player heading chevron
    const [px, py] = toPx(playerX, playerZ);
    ctx.save();
    ctx.translate(px, py);
    ctx.rotate(-playerYaw);
    ctx.fillStyle = '#cfc8ba';
    ctx.beginPath();
    ctx.moveTo(0, -8);
    ctx.lineTo(5.5, 6);
    ctx.lineTo(0, 3);
    ctx.lineTo(-5.5, 6);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }
}
