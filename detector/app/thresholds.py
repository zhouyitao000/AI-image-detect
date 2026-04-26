from typing import Literal

from typing_extensions import TypedDict

DetectionVerdict = Literal["likely_ai", "likely_human", "uncertain"]

LIKELY_AI_THRESHOLD = 70.0
LIKELY_HUMAN_THRESHOLD = 30.0


class DetectionThresholds(TypedDict):
    likely_ai: float
    likely_human: float


def clamp_probability(value: float) -> float:
    return max(0.0, min(100.0, value))


def verdict_for(ai_probability: float) -> DetectionVerdict:
    probability = clamp_probability(ai_probability)

    if probability >= LIKELY_AI_THRESHOLD:
        return "likely_ai"

    if probability <= LIKELY_HUMAN_THRESHOLD:
        return "likely_human"

    return "uncertain"


def thresholds() -> DetectionThresholds:
    return {
        "likely_ai": LIKELY_AI_THRESHOLD,
        "likely_human": LIKELY_HUMAN_THRESHOLD,
    }
