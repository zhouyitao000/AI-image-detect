"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Clipboard, ImageIcon, Upload, X } from "lucide-react";

const MAX_FILE_SIZE = 10 * 1024 * 1024;
const SUPPORTED_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);

interface ImageUploaderProps {
  file: File | null;
  imageUrl: string;
  urlInput: string;
  onFileSelect: (file: File) => void;
  onUrlInputChange: (value: string) => void;
  onUrlSelect: (url: string) => void;
  onClear: () => void;
  onError: (message: string) => void;
}

function formatFileSize(bytes: number) {
  if (bytes >= 1024 * 1024) {
    return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
  }

  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

function parseImageUrl(value: string) {
  const trimmedValue = value.trim();

  if (!trimmedValue) {
    return "";
  }

  try {
    const parsedUrl = new URL(trimmedValue);

    if (!["http:", "https:"].includes(parsedUrl.protocol)) {
      return "";
    }

    return parsedUrl.toString();
  } catch {
    return "";
  }
}

export function validateImageFile(file: File) {
  if (!SUPPORTED_TYPES.has(file.type)) {
    return "Unsupported file type. Please upload JPG, PNG, or WEBP.";
  }

  if (file.size > MAX_FILE_SIZE) {
    return "File is too large. Maximum size is 10MB.";
  }

  return "";
}

function extensionForType(type: string) {
  if (type === "image/jpeg") {
    return "jpg";
  }

  if (type === "image/webp") {
    return "webp";
  }

  return "png";
}

function fileFromBlob(blob: Blob, fallbackType = "image/png") {
  const type = (blob.type || fallbackType).toLowerCase();
  const extension = extensionForType(type);
  return new File([blob], `pasted-image.${extension}`, { type });
}

function blobToPngFile(blob: Blob) {
  return new Promise<File | null>((resolve) => {
    const image = new Image();
    const objectUrl = URL.createObjectURL(blob);

    image.onload = () => {
      const canvas = document.createElement("canvas");
      canvas.width = image.naturalWidth;
      canvas.height = image.naturalHeight;

      const context = canvas.getContext("2d");
      if (!context) {
        URL.revokeObjectURL(objectUrl);
        resolve(null);
        return;
      }

      context.drawImage(image, 0, 0);
      URL.revokeObjectURL(objectUrl);

      canvas.toBlob((pngBlob) => {
        resolve(pngBlob ? fileFromBlob(pngBlob, "image/png") : null);
      }, "image/png");
    };

    image.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      resolve(null);
    };

    image.src = objectUrl;
  });
}

async function normalizeClipboardBlob(blob: Blob, fallbackType: string) {
  const type = (blob.type || fallbackType).toLowerCase();

  if (SUPPORTED_TYPES.has(type)) {
    return fileFromBlob(blob, type);
  }

  if (type.startsWith("image/")) {
    const convertedFile = await blobToPngFile(blob);
    if (convertedFile) {
      return convertedFile;
    }
  }

  return null;
}

async function fileFromDataUrl(value: string) {
  if (!value.startsWith("data:image/")) {
    return null;
  }

  const response = await fetch(value);
  const blob = await response.blob();
  return normalizeClipboardBlob(blob, blob.type || "image/png");
}

async function imageFileFromClipboardItem(clipboardItem: ClipboardItem) {
  const supportedImageType = clipboardItem.types.find((type) => SUPPORTED_TYPES.has(type));

  if (supportedImageType) {
    const blob = await clipboardItem.getType(supportedImageType);
    return normalizeClipboardBlob(blob, supportedImageType);
  }

  const imageType = clipboardItem.types.find((type) => type.startsWith("image/"));

  if (imageType) {
    const blob = await clipboardItem.getType(imageType);
    return normalizeClipboardBlob(blob, imageType);
  }

  if (clipboardItem.types.includes("text/html")) {
    const htmlBlob = await clipboardItem.getType("text/html");
    const html = await htmlBlob.text();
    const src = new DOMParser().parseFromString(html, "text/html").querySelector("img")?.src;

    if (src) {
      return fileFromDataUrl(src);
    }
  }

  if (clipboardItem.types.includes("text/plain")) {
    const textBlob = await clipboardItem.getType("text/plain");
    return fileFromDataUrl((await textBlob.text()).trim());
  }

  return null;
}

async function imageFileFromClipboardData(clipboardData: DataTransfer) {
  const imageItem = Array.from(clipboardData.items).find(
    (item) => item.kind === "file" && (item.type.startsWith("image/") || !item.type),
  );
  const imageFile = imageItem?.getAsFile();

  if (imageFile) {
    return normalizeClipboardBlob(imageFile, imageFile.type || imageItem?.type || "image/png");
  }

  const html = clipboardData.getData("text/html");
  const src = html
    ? new DOMParser().parseFromString(html, "text/html").querySelector("img")?.src
    : "";

  if (src) {
    return fileFromDataUrl(src);
  }

  return fileFromDataUrl(clipboardData.getData("text/plain").trim());
}

function hasClipboardImageCandidate(clipboardData: DataTransfer) {
  if (
    Array.from(clipboardData.items).some(
      (item) => item.kind === "file" && (item.type.startsWith("image/") || !item.type),
    )
  ) {
    return true;
  }

  const html = clipboardData.getData("text/html");
  const text = clipboardData.getData("text/plain").trim();

  return html.includes("data:image/") || text.startsWith("data:image/");
}

export default function ImageUploader({
  file,
  imageUrl,
  urlInput,
  onFileSelect,
  onUrlInputChange,
  onUrlSelect,
  onClear,
  onError,
}: ImageUploaderProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const pasteTargetRef = useRef<HTMLButtonElement>(null);
  const pasteCatcherRef = useRef<HTMLDivElement>(null);
  const nativePasteHandledRef = useRef(false);
  const pasteStartedFromPointerRef = useRef(false);
  const pasteModeTimeoutRef = useRef<number | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [isReadingClipboard, setIsReadingClipboard] = useState(false);
  const [isPasteMode, setIsPasteMode] = useState(false);
  const [filePreviewUrl, setFilePreviewUrl] = useState("");

  useEffect(() => {
    if (!file) {
      setFilePreviewUrl("");
      return;
    }

    const objectUrl = URL.createObjectURL(file);
    setFilePreviewUrl(objectUrl);

    return () => URL.revokeObjectURL(objectUrl);
  }, [file]);

  const previewUrl = filePreviewUrl || imageUrl;

  const clearPasteMode = useCallback(() => {
    setIsPasteMode(false);

    if (pasteModeTimeoutRef.current !== null) {
      window.clearTimeout(pasteModeTimeoutRef.current);
      pasteModeTimeoutRef.current = null;
    }
  }, []);

  const startPasteMode = useCallback(() => {
    pasteCatcherRef.current?.focus();
    setIsPasteMode(true);

    if (pasteModeTimeoutRef.current !== null) {
      window.clearTimeout(pasteModeTimeoutRef.current);
    }

    pasteModeTimeoutRef.current = window.setTimeout(() => {
      setIsPasteMode(false);
      pasteModeTimeoutRef.current = null;
    }, 8000);
  }, []);

  useEffect(() => {
    return () => {
      if (pasteModeTimeoutRef.current !== null) {
        window.clearTimeout(pasteModeTimeoutRef.current);
      }
    };
  }, []);

  const validateAndSet = useCallback((nextFile: File | null | undefined, options?: { silent?: boolean }) => {
    if (!nextFile) {
      return false;
    }

    const validationError = validateImageFile(nextFile);

    if (validationError) {
      if (!options?.silent) {
        onError(validationError);
      }
      return false;
    }

    clearPasteMode();
    onFileSelect(nextFile);
    return true;
  }, [clearPasteMode, onError, onFileSelect]);

  async function readClipboardImage() {
    if (!navigator.clipboard?.read) {
      return false;
    }

    const clipboardItems = await navigator.clipboard.read();

    for (const clipboardItem of clipboardItems) {
      try {
        const pastedFile = await imageFileFromClipboardItem(clipboardItem);

        if (!pastedFile) {
          continue;
        }

        if (validateAndSet(pastedFile, { silent: true })) {
          return true;
        }
      } catch {
        continue;
      }
    }

    return false;
  }

  async function tryNativePasteCommand() {
    nativePasteHandledRef.current = false;
    pasteCatcherRef.current?.focus();

    try {
      if (!document.queryCommandSupported?.("paste") || !document.execCommand("paste")) {
        return false;
      }
    } catch {
      return false;
    }

    await new Promise((resolve) => window.setTimeout(resolve, 80));
    if (pasteCatcherRef.current) {
      pasteCatcherRef.current.textContent = "";
    }
    return nativePasteHandledRef.current;
  }

  async function pasteFromClipboard() {
    pasteCatcherRef.current?.focus();

    setIsReadingClipboard(true);

    try {
      if ((await readClipboardImage()) || (await tryNativePasteCommand())) {
        return;
      }

      startPasteMode();
    } catch {
      if (await tryNativePasteCommand()) {
        return;
      }

      startPasteMode();
    } finally {
      setIsReadingClipboard(false);
    }
  }

  function handlePastePointerDown(event: React.PointerEvent<HTMLButtonElement>) {
    if (event.button !== 0 || isReadingClipboard) {
      return;
    }

    event.preventDefault();
    pasteStartedFromPointerRef.current = true;
    void pasteFromClipboard();
  }

  function handlePasteClick() {
    if (pasteStartedFromPointerRef.current) {
      pasteStartedFromPointerRef.current = false;
      return;
    }

    if (!isReadingClipboard) {
      void pasteFromClipboard();
    }
  }

  useEffect(() => {
    function handleNativePaste(event: ClipboardEvent) {
      if (!event.clipboardData) {
        return;
      }

      if (!hasClipboardImageCandidate(event.clipboardData)) {
        if (isPasteMode) {
          event.preventDefault();
          onError(
            "Clipboard does not contain an image. On Mac, use Control+Command+Shift+4 or upload the saved screenshot file.",
          );
        }

        return;
      }

      event.preventDefault();
      nativePasteHandledRef.current = true;

      void imageFileFromClipboardData(event.clipboardData).then((pastedFile) => {
        if (!pastedFile) {
          onError(
            "Clipboard does not contain an image. On Mac, use Control+Command+Shift+4 or upload the saved screenshot file.",
          );
          return;
        }

        validateAndSet(pastedFile);
      });
    }

    window.addEventListener("paste", handleNativePaste);

    return () => {
      window.removeEventListener("paste", handleNativePaste);
    };
  }, [isPasteMode, onError, validateAndSet]);

  function handleUrlChange(value: string) {
    onUrlInputChange(value);

    const parsedUrl = parseImageUrl(value);

    if (parsedUrl) {
      onUrlSelect(parsedUrl);
    }
  }

  return (
    <div className="grid min-w-0 gap-4">
      <div
        ref={pasteCatcherRef}
        contentEditable
        role="textbox"
        tabIndex={-1}
        aria-label="Paste image target"
        className="fixed left-0 top-0 h-px w-px overflow-hidden opacity-0"
      />

      <input
        ref={inputRef}
        type="file"
        accept="image/jpeg,image/png,image/webp"
        className="sr-only"
        onChange={(event) => validateAndSet(event.target.files?.[0])}
      />

      <section
        onDragEnter={(event) => {
          event.preventDefault();
          setIsDragging(true);
        }}
        onDragOver={(event) => {
          event.preventDefault();
          setIsDragging(true);
        }}
        onDragLeave={(event) => {
          event.preventDefault();
          setIsDragging(false);
        }}
        onDrop={(event) => {
          event.preventDefault();
          setIsDragging(false);
          validateAndSet(event.dataTransfer.files[0]);
        }}
        className={`relative flex h-[360px] w-full min-w-0 flex-col overflow-hidden rounded-lg border border-dashed p-5 transition sm:h-[420px] ${
          isDragging || isPasteMode ? "border-[#111827] bg-[#f3f4f6]" : "border-[#d9dee7] bg-[#f8fafc]"
        }`}
      >
        {previewUrl ? (
          <div className="absolute inset-x-5 bottom-20 top-5 flex items-center justify-center rounded-md bg-white">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={previewUrl} alt="Selected image preview" className="max-h-full max-w-full object-contain" />
          </div>
        ) : (
          <div className="flex h-full flex-col items-center justify-center pb-20 text-center">
            <span className="mb-5 flex h-16 w-16 items-center justify-center rounded-md bg-[#111827] text-white">
              <ImageIcon size={28} aria-hidden />
            </span>
            <p className="max-w-sm text-sm leading-6 text-[#64748b]">
              {isPasteMode ? "Press Command+V to paste the image" : "JPG, PNG, WEBP · Max 10MB"}
            </p>
          </div>
        )}

        <div className="absolute inset-x-5 bottom-5 z-10 grid grid-cols-1 gap-3 sm:grid-cols-2">
          <button
            ref={pasteTargetRef}
            type="button"
            onPointerDown={handlePastePointerDown}
            onClick={handlePasteClick}
            disabled={isReadingClipboard}
            className="inline-flex min-h-12 min-w-0 items-center justify-center gap-2 rounded-md border border-[#d9dee7] bg-white px-4 text-sm font-semibold text-[#111827] shadow-sm transition hover:border-[#111827]"
          >
            <Clipboard size={18} aria-hidden />
            <span className="truncate">
              {isReadingClipboard ? "Reading clipboard" : isPasteMode ? "Press Command+V" : "Paste image"}
            </span>
          </button>
          <button
            type="button"
            onClick={() => {
              if (inputRef.current) {
                inputRef.current.value = "";
              }
              inputRef.current?.click();
            }}
            className="inline-flex min-h-12 min-w-0 items-center justify-center gap-2 rounded-md bg-[#111827] px-4 text-sm font-semibold text-white shadow-sm transition hover:bg-[#020617]"
          >
            <Upload size={18} aria-hidden />
            <span className="truncate">Upload image</span>
          </button>
        </div>
      </section>

      <div className="grid min-w-0 gap-2">
        <input
          id="image-url"
          type="url"
          value={urlInput}
          onChange={(event) => handleUrlChange(event.target.value)}
          onBlur={(event) => {
            const parsedUrl = parseImageUrl(event.target.value);

            if (event.target.value.trim() && !parsedUrl) {
              onError("Enter a valid http or https image URL.");
            }
          }}
          placeholder="https://example.com/image.jpg"
          className="min-h-12 w-full min-w-0 truncate rounded-md border border-[#d9dee7] bg-white px-4 text-sm text-[#111827] outline-none transition placeholder:text-[#94a3b8] focus:border-[#111827]"
        />
      </div>

      {file || imageUrl ? (
        <div className="flex min-w-0 flex-wrap items-center justify-between gap-3 overflow-hidden rounded-md border border-[#e2e8f0] bg-white px-4 py-3">
          <div className="flex min-w-0 flex-1 items-center gap-3">
            <ImageIcon className="shrink-0 text-[#111827]" size={20} aria-hidden />
            <div className="min-w-0 flex-1">
              <p className="max-w-full truncate text-sm font-medium text-[#111827]">{file?.name ?? imageUrl}</p>
              <p className="text-xs text-[#64748b]">{file ? formatFileSize(file.size) : "Remote image URL"}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => {
              onClear();
              if (inputRef.current) {
                inputRef.current.value = "";
              }
            }}
            className="inline-flex h-9 w-9 items-center justify-center rounded-md border border-[#d9dee7] text-[#64748b] transition hover:border-[#111827] hover:text-[#111827]"
            aria-label="Remove image"
          >
            <X size={18} aria-hidden />
          </button>
        </div>
      ) : null}
    </div>
  );
}
