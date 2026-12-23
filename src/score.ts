/** Scores feature rows with a model exported by detector_eval/export.py. */

/** A decision tree as parallel arrays. A node whose left child is -1 is a leaf, and its split holds the leaf value. */
export interface Tree {
  feature: number[];
  split: number[];
  left: number[];
  right: number[];
}

/** One boosted-tree model and the positions of the features it sees. */
export interface BaseModel {
  view: number[];
  bias: number;
  trees: Tree[];
}

/** The exported detector. */
export interface Model {
  version: string;
  features: string[];
  /** The typical value of each feature in ordinary traffic. */
  normal: number[];
  /** Log-odds above which a window alerts. */
  threshold: number;
  bases: BaseModel[];
  /** Scaling, weights and intercept of the second-phase logistic regression. */
  regression: { mean: number[]; scale: number[]; weights: number[]; intercept: number };
}

/** Returns one base model's score for a feature row. */
export function baseScore(base: BaseModel, row: number[]): number {
  // XGBoost works in single precision, so round at the same points
  let total = Math.fround(base.bias);
  for (const tree of base.trees) {
    let node = 0;
    while (tree.left[node] !== -1) {
      const value = Math.fround(row[base.view[tree.feature[node]]]);
      node = value < Math.fround(tree.split[node]) ? tree.left[node] : tree.right[node];
    }
    total = Math.fround(total + Math.fround(tree.split[node]));
  }
  return total;
}

/**
 * Returns the log-odds that a window contains an attack.
 *
 * @throws If the row does not have one value per model feature.
 */
export function score(model: Model, row: number[]): number {
  if (row.length !== model.features.length) throw new Error(`expected ${model.features.length} features, got ${row.length}`);
  const bases = model.bases.map((base) => baseScore(base, row));
  const products = bases.flatMap((a, i) => bases.slice(i).map((b) => a * b)); // squares and pairwise products
  const { mean, scale, weights, intercept } = model.regression;
  return [...bases, ...products].reduce((sum, value, i) => sum + ((value - mean[i]) / scale[i]) * weights[i], intercept);
}
