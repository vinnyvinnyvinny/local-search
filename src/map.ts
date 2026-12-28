export interface Point {
  x: number;
  y: number;
}

const ROUNDS = 25;

const dot = (a: Float64Array, b: ArrayLike<number>): number => {
  let sum = 0;
  for (let i = 0; i < a.length; i++) sum += a[i]! * b[i]!;
  return sum;
};

/**
 * Flattens embeddings onto the two directions in which they differ most (principal components, found by
 * power iteration). `kept` is how much of their differences the flat picture shows, from 0 to 1.
 */
export function flatten(vectors: Float32Array[]): { points: Point[]; kept: number } {
  const size = vectors[0]?.length ?? 0;
  const mean = new Float64Array(size);
  for (const vector of vectors) for (let i = 0; i < size; i++) mean[i]! += vector[i]! / vectors.length;
  const rows = vectors.map(vector => Float64Array.from(vector, (value, i) => value - mean[i]!));
  const total = rows.reduce((sum, row) => sum + dot(row, row), 0);

  const axes: Float64Array[] = [];
  let shown = 0;
  for (let n = 0; n < 2; n++) {
    // Always the same start, so that the same documents give the same map.
    let axis = Float64Array.from({ length: size }, (_, i) => Math.sin(i * 12.9898 + n + 1));
    let spread = 0;
    for (let round = 0; round < ROUNDS; round++) {
      const next = new Float64Array(size);
      for (const row of rows) {
        const along = dot(axis, row);
        for (let i = 0; i < size; i++) next[i]! += along * row[i]!;
      }
      for (const earlier of axes) {
        const along = dot(earlier, next);
        for (let i = 0; i < size; i++) next[i]! -= along * earlier[i]!;
      }
      const length = Math.sqrt(dot(next, next));
      if (length < 1e-12) {
        axis = new Float64Array(size); // Nothing differs in any other direction.
        break;
      }
      axis = next.map(value => value / length);
    }
    for (const row of rows) spread += dot(axis, row) ** 2;
    shown += spread;
    axes.push(axis);
  }
  return {
    points: rows.map(row => ({ x: dot(axes[0]!, row), y: dot(axes[1]!, row) })),
    kept: total > 1e-12 ? Math.min(1, shown / total) : 1,
  };
}
