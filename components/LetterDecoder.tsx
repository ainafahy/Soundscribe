"use client";

/**
 * LetterDecoder — upload a previously generated Soundscribe "sound letter"
 * and reveal the hidden message. The waveform image slowly dissolves to expose
 * the written letter underneath. No audio, no TTS — decoding is entirely local
 * and credit-free. Two hidden channels are tried in order: the exact LSB copy
 * (lib/stego.ts, pristine PNGs) and the compression-tolerant watermark
 * (lib/watermark.ts, JPEG/resized copies from messaging apps).
 */

import { Syne_Tactile } from "next/font/google";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type DragEvent,
} from "react";
import { extractLetterPayload, type LetterPayload, type StegoPixels } from "@/lib/stego";
import { extractLetterWatermark } from "@/lib/watermark";
import styles from "@/app/machine.module.css";

const syneTactile = Syne_Tactile({ weight: "400", subsets: ["latin"] });

/** Reject images bigger than this before getImageData (40 MP RGBA ≈ 160 MB). */
const MAX_DECODE_PIXELS = 40_000_000;

class TooLargeError extends Error {}

/** Load a file's pixels at NATURAL size — no resize/smoothing, which would wipe the LSBs. */
async function pixelsFromFile(file: File): Promise<StegoPixels> {
  const bitmap = await createImageBitmap(file, {
    premultiplyAlpha: "none",
    colorSpaceConversion: "none",
  });
  try {
    if (bitmap.width * bitmap.height > MAX_DECODE_PIXELS) throw new TooLargeError();
    const canvas = document.createElement("canvas");
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) throw new Error("2d context unavailable");
    ctx.drawImage(bitmap, 0, 0);
    const image = ctx.getImageData(0, 0, bitmap.width, bitmap.height);
    return { data: image.data, width: image.width, height: image.height };
  } finally {
    bitmap.close();
  }
}

type Status = "idle" | "decoding" | "revealed";

export default function LetterDecoder({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const [status, setStatus] = useState<Status>("idle");
  const [payload, setPayload] = useState<LetterPayload | null>(null);
  const [imageUrl, setImageUrl] = useState<string | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const imageUrlRef = useRef<string | null>(null);
  const toastTimer = useRef<number | null>(null);

  const flashToast = useCallback((msg: string) => {
    setToast(msg);
    if (toastTimer.current) window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(null), 3200);
  }, []);

  const setImage = useCallback((url: string | null) => {
    if (imageUrlRef.current) URL.revokeObjectURL(imageUrlRef.current);
    imageUrlRef.current = url;
    setImageUrl(url);
  }, []);

  const reset = useCallback(() => {
    setImage(null);
    setPayload(null);
    setStatus("idle");
  }, [setImage]);

  // Reset to the drop zone as we close, so the next open starts fresh.
  const handleClose = useCallback(() => {
    reset();
    onClose();
  }, [reset, onClose]);

  const handleFile = useCallback(
    async (file: File) => {
      const isImage =
        /^image\/(png|jpeg|webp)$/.test(file.type) || /\.(png|jpe?g|webp)$/i.test(file.name);
      if (!isImage) {
        flashToast("that doesn't look like a sound letter image");
        return;
      }
      setStatus("decoding");
      try {
        const pixels = await pixelsFromFile(file);
        // Exact LSB channel first (pristine PNGs), then the compression-
        // tolerant watermark (JPEG/resized copies from messaging apps).
        const found = extractLetterPayload(pixels) ?? (await extractLetterWatermark(pixels));
        if (!found) {
          setStatus("idle");
          flashToast(
            "no hidden letter found — screenshots and cropped copies can't be decoded, and letters made before decoding existed carry no message",
          );
          return;
        }
        setImage(URL.createObjectURL(file));
        setPayload(found);
        setStatus("revealed");
      } catch (err) {
        setStatus("idle");
        if (err instanceof TooLargeError) flashToast("that image is too large to scan");
        else {
          console.error("[decode]", err);
          flashToast("couldn't read that image");
        }
      }
    },
    [flashToast, setImage],
  );

  const onFileInputChange = useCallback(
    (e: ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0];
      e.target.value = ""; // allow re-selecting the same file
      if (file) void handleFile(file);
    },
    [handleFile],
  );

  const onDrop = useCallback(
    (e: DragEvent<HTMLLabelElement>) => {
      e.preventDefault();
      setIsDragging(false);
      const file = e.dataTransfer.files?.[0];
      if (file) void handleFile(file);
    },
    [handleFile],
  );
  const onDragOver = useCallback((e: DragEvent<HTMLLabelElement>) => {
    e.preventDefault();
    setIsDragging(true);
  }, []);
  const onDragLeave = useCallback((e: DragEvent<HTMLLabelElement>) => {
    e.preventDefault();
    setIsDragging(false);
  }, []);

  // Escape closes while open.
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") handleClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, handleClose]);

  // Revoke the last object URL on unmount.
  useEffect(
    () => () => {
      if (imageUrlRef.current) URL.revokeObjectURL(imageUrlRef.current);
      if (toastTimer.current) window.clearTimeout(toastTimer.current);
    },
    [],
  );

  const f = payload?.fields;

  return (
    <>
      <div
        className={`${styles.decoderBackdrop} ${open ? styles.open : ""}`}
        onClick={handleClose}
      />
      <aside
        className={`${styles.decoderPanel} ${open ? styles.open : ""}`}
        aria-hidden={!open}
        role="dialog"
        aria-label="Decode a sound letter"
      >
        <button className={styles.aboutClose} onClick={handleClose} aria-label="Close">
          ×
        </button>
        <h2 className={`${styles.aboutTitle} ${syneTactile.className}`}>Decode</h2>
        <p className={styles.aboutLede}>
          Upload a sound letter and watch its waveform dissolve to reveal the words hidden inside.
        </p>

        {status !== "revealed" ? (
          <label
            className={`${styles.decoderDrop} ${isDragging ? styles.drag : ""} ${
              status === "decoding" ? styles.decoding : ""
            }`}
            onDrop={onDrop}
            onDragOver={onDragOver}
            onDragEnter={onDragOver}
            onDragLeave={onDragLeave}
          >
            <input
              ref={fileInputRef}
              type="file"
              accept="image/png,image/jpeg,image/webp"
              onChange={onFileInputChange}
            />
            <span className={styles.decoderDropIcon}>{status === "decoding" ? "◌" : "+"}</span>
            <span className={styles.decoderDropText}>
              {status === "decoding" ? "scanning…" : "drop a sound letter, or click to choose"}
            </span>
          </label>
        ) : (
          <>
            <div className={styles.revealStack}>
              <div className={`${styles.revealLetter} ${styles.revealing}`}>
                <div className={styles.revealAddress}>
                  {f?.address1 && <div>{f.address1}</div>}
                  {f?.address2 && <div>{f.address2}</div>}
                  {f?.address3 && <div>{f.address3}</div>}
                </div>
                {f?.dear && (
                  <div className={`${styles.revealDear} ${syneTactile.className}`}>{f.dear}</div>
                )}
                {f?.body && <div className={styles.revealBody}>{f.body}</div>}
                {(f?.conclusion || f?.signature) && (
                  <div className={styles.revealClosing}>
                    {f?.conclusion && <div>{f.conclusion}</div>}
                    {f?.signature && (
                      <div className={syneTactile.className}>{f.signature}</div>
                    )}
                  </div>
                )}
              </div>
              {imageUrl && (
                // eslint-disable-next-line @next/next/no-img-element
                <img className={styles.revealImage} src={imageUrl} alt="" />
              )}
            </div>
            <button className={styles.decoderAgain} onClick={reset}>
              decode another
            </button>
          </>
        )}

        <div className={`${styles.decoderToast} ${toast ? styles.show : ""}`}>{toast}</div>
      </aside>
    </>
  );
}
