import React, { useEffect, useMemo, useRef } from 'react';

interface Triangle {
  v: [number, number, number, number, number, number, number, number, number];
  n: [number, number, number];
}

export interface BinaryStlCanvasProps {
  buffer: ArrayBuffer;
  yawDeg: number;
  pitchDeg: number;
  zoomLevel: number;
  strokeColor?: string;
  fillBase?: [number, number, number];
  label?: string;
}

function parseBinaryStlSample(buffer: ArrayBuffer, maxTriangles = 5000): {
  triangles: Triangle[];
  totalTriangles: number;
} {
  if (buffer.byteLength < 84) {
    return { triangles: [], totalTriangles: 0 };
  }
  const view = new DataView(buffer);
  const count = view.getUint32(80, true);
  const expectedLength = 84 + count * 50;
  if (count === 0 || expectedLength > buffer.byteLength) {
    return { triangles: [], totalTriangles: count };
  }

  const stride = Math.max(1, Math.floor(count / maxTriangles));
  let minX = Infinity, minY = Infinity, minZ = Infinity;
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;

  const raw: Triangle[] = [];
  for (let i = 0; i < count; i += stride) {
    const off = 84 + i * 50;
    const nx = view.getFloat32(off, true);
    const ny = view.getFloat32(off + 4, true);
    const nz = view.getFloat32(off + 8, true);
    const x1 = view.getFloat32(off + 12, true);
    const y1 = view.getFloat32(off + 16, true);
    const z1 = view.getFloat32(off + 20, true);
    const x2 = view.getFloat32(off + 24, true);
    const y2 = view.getFloat32(off + 28, true);
    const z2 = view.getFloat32(off + 32, true);
    const x3 = view.getFloat32(off + 36, true);
    const y3 = view.getFloat32(off + 40, true);
    const z3 = view.getFloat32(off + 44, true);

    minX = Math.min(minX, x1, x2, x3);
    minY = Math.min(minY, y1, y2, y3);
    minZ = Math.min(minZ, z1, z2, z3);
    maxX = Math.max(maxX, x1, x2, x3);
    maxY = Math.max(maxY, y1, y2, y3);
    maxZ = Math.max(maxZ, z1, z2, z3);

    raw.push({
      n: [nx, ny, nz],
      v: [x1, y1, z1, x2, y2, z2, x3, y3, z3],
    });
  }

  const cx = (minX + maxX) / 2;
  const cy = (minY + maxY) / 2;
  const cz = (minZ + maxZ) / 2;
  const span = Math.max(maxX - minX, maxY - minY, maxZ - minZ, 1e-6);
  const invScale = 2.0 / span;

  const normalized = raw.map((t) => ({
    n: t.n,
    v: [
      (t.v[0] - cx) * invScale,
      (t.v[1] - cy) * invScale,
      (t.v[2] - cz) * invScale,
      (t.v[3] - cx) * invScale,
      (t.v[4] - cy) * invScale,
      (t.v[5] - cz) * invScale,
      (t.v[6] - cx) * invScale,
      (t.v[7] - cy) * invScale,
      (t.v[8] - cz) * invScale,
    ] as Triangle['v'],
  }));

  return { triangles: normalized, totalTriangles: count };
}

export const BinaryStlCanvas: React.FC<BinaryStlCanvasProps> = ({
  buffer,
  yawDeg,
  pitchDeg,
  zoomLevel,
  strokeColor = 'rgba(142, 197, 232, 0.35)',
  fillBase = [142, 197, 232],
  label,
}) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const parsed = useMemo(() => parseBinaryStlSample(buffer), [buffer]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const w = canvas.width;
    const h = canvas.height;
    ctx.clearRect(0, 0, w, h);

    if (parsed.triangles.length === 0) {
      ctx.fillStyle = '#94a3b8';
      ctx.font = '12px monospace';
      ctx.fillText('Unable to decode binary STL geometry', 36, h / 2);
      return;
    }

    const yaw = (yawDeg * Math.PI) / 180;
    const pitch = (pitchDeg * Math.PI) / 180;
    const cy = Math.cos(yaw);
    const sy = Math.sin(yaw);
    const cp = Math.cos(pitch);
    const sp = Math.sin(pitch);
    const scale = (Math.min(w, h) * 0.34) * (zoomLevel / 100);

    const project = (x: number, y: number, z: number): [number, number, number] => {
      // Yaw around Y-axis, then pitch around X-axis
      const x1 = x * cy - z * sy;
      const z1 = x * sy + z * cy;
      const y2 = y * cp - z1 * sp;
      const z2 = y * sp + z1 * cp;
      return [w / 2 + x1 * scale, h / 2 - y2 * scale, z2];
    };

    const projected = parsed.triangles.map((t) => {
      const p1 = project(t.v[0], t.v[1], t.v[2]);
      const p2 = project(t.v[3], t.v[4], t.v[5]);
      const p3 = project(t.v[6], t.v[7], t.v[8]);
      const nx1 = t.n[0] * cy - t.n[2] * sy;
      const nz1 = t.n[0] * sy + t.n[2] * cy;
      const ny2 = t.n[1] * cp - nz1 * sp;
      const nz2 = t.n[1] * sp + nz1 * cp;
      const light = Math.max(0.2, Math.min(1.0, Math.abs(nx1 * 0.35 + ny2 * 0.45 + nz2 * 0.82)));
      return {
        p1,
        p2,
        p3,
        depth: (p1[2] + p2[2] + p3[2]) / 3,
        light,
      };
    });

    projected.sort((a, b) => a.depth - b.depth);

    ctx.lineWidth = 0.5;
    ctx.strokeStyle = strokeColor;
    for (const tri of projected) {
      const r = Math.round(fillBase[0] * tri.light);
      const g = Math.round(fillBase[1] * tri.light);
      const b = Math.round(fillBase[2] * tri.light);
      ctx.fillStyle = `rgba(${r}, ${g}, ${b}, 0.85)`;
      ctx.beginPath();
      ctx.moveTo(tri.p1[0], tri.p1[1]);
      ctx.lineTo(tri.p2[0], tri.p2[1]);
      ctx.lineTo(tri.p3[0], tri.p3[1]);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    }
  }, [parsed, yawDeg, pitchDeg, zoomLevel, strokeColor, fillBase]);

  return (
    <div className="flex flex-col items-center justify-center">
      <canvas
        ref={canvasRef}
        width={320}
        height={260}
        className="max-w-full max-h-[260px]"
        aria-label={label || 'Interactive 3D STL Surface Mesh'}
      />
      <span className="text-[10px] font-mono text-muted mt-1">
        {label ? `${label} • ` : ''}
        {parsed.totalTriangles.toLocaleString()} triangles (Slicer STL)
      </span>
    </div>
  );
};
