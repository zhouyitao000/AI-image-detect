from dataclasses import dataclass

from .model import DEFAULT_MODEL_ID


@dataclass(frozen=True)
class ModelOption:
    id: str
    model_id: str
    label: str
    description: str
    tags: tuple[str, ...]


MODEL_OPTIONS = (
    ModelOption(
        id="cifake-vit",
        model_id=DEFAULT_MODEL_ID,
        label="CIFAKE ViT baseline",
        description="Small ViT baseline trained on CIFAKE. Fast local default for smoke tests.",
        tags=("fast", "baseline", "general"),
    ),
    ModelOption(
        id="capcheck-vit",
        model_id="capcheck/ai-image-detection",
        label="CapCheck ViT",
        description="ViT detector derived from the CIFAKE lineage with clearer Real/Fake labels.",
        tags=("fast", "general"),
    ),
    ModelOption(
        id="deepfake-vit-v2",
        model_id="prithivMLmods/Deep-Fake-Detector-v2-Model",
        label="Deep-Fake Detector v2",
        description="ViT detector tuned for real/deepfake imagery. Useful as a second opinion.",
        tags=("face", "deepfake", "vit"),
    ),
    ModelOption(
        id="airealnet-swinv2",
        model_id="Modotte/AIRealNet",
        label="AIRealNet SwinV2",
        description="SwinV2 image classifier for AI-generated vs real human photographs.",
        tags=("stronger", "human-photo", "swinv2"),
    ),
)

MODEL_OPTIONS_BY_ID = {option.id: option for option in MODEL_OPTIONS}
MODEL_OPTIONS_BY_MODEL_ID = {option.model_id: option for option in MODEL_OPTIONS}


def default_model_option() -> ModelOption:
    return MODEL_OPTIONS[0]


def list_model_options() -> list[ModelOption]:
    return list(MODEL_OPTIONS)


def resolve_model_id(value: str | None) -> str:
    requested = (value or "").strip()

    if not requested:
        return default_model_option().model_id

    option = MODEL_OPTIONS_BY_ID.get(requested) or MODEL_OPTIONS_BY_MODEL_ID.get(requested)

    if option:
        return option.model_id

    raise ValueError(f"Unsupported detector model: {requested}")
