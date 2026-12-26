import type { PredictionBucket } from "@krikbuzz/schema";

const BUCKET_INDEX: Record<PredictionBucket, number> = {
  "0-5": 0,
  "6-10": 1,
  "11+": 2,
};

/**
 * Maps total runs in an over (including extras) to its prediction bucket.
 * Edges: 0-5 -> "0-5", 6-10 -> "6-10", 11+ -> "11+"
 */
export function runsToBucket(runs: number): PredictionBucket {
  if (runs <= 5) return "0-5";
  if (runs <= 10) return "6-10";
  return "11+";
}

/**
 * Scores a fan prediction against actual over runs.
 * 10 points for exact bucket, 3 for adjacent bucket, 0 otherwise.
 */
export function scorePrediction(predicted: PredictionBucket, actualRuns: number): {
  points: number;
  actualBucket: PredictionBucket;
  exact: boolean;
} {
  const actualBucket = runsToBucket(actualRuns);
  const diff = Math.abs(BUCKET_INDEX[predicted] - BUCKET_INDEX[actualBucket]);
  if (diff === 0) return { points: 10, actualBucket, exact: true };
  if (diff === 1) return { points: 3, actualBucket, exact: false };
  return { points: 0, actualBucket, exact: false };
}
