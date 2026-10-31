import { describe, expect, it } from 'vitest';
import { MENU_VIEWPORT_MARGIN, placeContextMenu } from './menuPlacement';

const VW = 1200;
const VH = 800;
const W = 200;
const H = 240;
const M = MENU_VIEWPORT_MARGIN;

const place = (x: number, y: number, w = W, h = H) =>
  placeContextMenu(x, y, w, h, VW, VH);

describe('placeContextMenu', () => {
  it('opens down-and-right from the click when there is room', () => {
    const p = place(300, 200);
    expect(p.left).toBeGreaterThan(300);
    expect(p.top).toBeGreaterThan(200);
    expect(p.left + W).toBeLessThan(VW - M);
    expect(p.top + H).toBeLessThan(VH - M);
  });

  it('flips to the left of the cursor near the right edge', () => {
    const p = place(VW - 40, 200);
    expect(p.left).toBeLessThan(VW - 40);
    expect(p.left + W).toBeLessThanOrEqual(VW - M);
  });

  it('flips above the cursor near the bottom edge', () => {
    const p = place(300, VH - 40);
    expect(p.top).toBeLessThan(VH - 40);
    expect(p.top + H).toBeLessThanOrEqual(VH - M);
  });

  it('flips on both axes in the bottom-right corner', () => {
    const p = place(VW - 5, VH - 5);
    expect(p.left + W).toBeLessThanOrEqual(VW - M);
    expect(p.top + H).toBeLessThanOrEqual(VH - M);
    expect(p.left).toBeGreaterThanOrEqual(M);
    expect(p.top).toBeGreaterThanOrEqual(M);
  });

  it('never leaves the viewport, wherever it is clicked', () => {
    for (const x of [0, 1, 40, 600, VW - 1, VW]) {
      for (const y of [0, 1, 40, 400, VH - 1, VH]) {
        const p = place(x, y);
        expect(p.left).toBeGreaterThanOrEqual(M);
        expect(p.top).toBeGreaterThanOrEqual(M);
        expect(p.left + W).toBeLessThanOrEqual(VW - M);
        expect(p.top + Math.min(H, p.maxHeight)).toBeLessThanOrEqual(VH - M);
      }
    }
  });

  it('clamps instead of flipping when the menu is taller than the window', () => {
    const p = place(300, 400, W, VH * 2);
    expect(p.top).toBe(M);
    expect(p.maxHeight).toBe(VH - M * 2);
  });

  it('clamps a menu wider than the window to the left margin', () => {
    const p = place(300, 200, VW * 2, H);
    expect(p.left).toBe(M);
  });

  it('caps the height at the viewport regardless of where it opens', () => {
    expect(place(10, 10).maxHeight).toBe(VH - M * 2);
  });
});
