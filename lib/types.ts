export type DetectionVerdict = "likely_ai" | "likely_human" | "uncertain";

export interface DetectionThresholds {
  likelyAi: number;
  likelyHuman: number;
}

export interface DetectionResult {
  aiProbability: number;
  verdict: DetectionVerdict;
  summary: string;
  scores: Record<string, number>;
  modelId: string;
  device: string;
  inferenceMs: number;
  thresholds: DetectionThresholds;
  usage?: DetectionUsage;
}

export interface DetectorModelOption {
  id: string;
  model_id: string;
  label: string;
  description: string;
  tags: string[];
}

export interface DetectionUsage {
  used: number;
  limit: number;
  remaining: number;
  premium: boolean;
}
