from io import BytesIO

from PIL import Image, UnidentifiedImageError


class ImageDecodeError(ValueError):
    pass


def decode_image_bytes(content: bytes) -> Image.Image:
    if not content:
        raise ImageDecodeError("Uploaded image is empty.")

    try:
        with Image.open(BytesIO(content)) as image:
            image.load()
            return image.convert("RGB")
    except (OSError, UnidentifiedImageError, ValueError) as exc:
        raise ImageDecodeError("Uploaded file is not a readable image.") from exc
