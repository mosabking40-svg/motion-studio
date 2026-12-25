import React, { useMemo, useState } from "react";
import { Img, type ImgProps, getStaticFiles, staticFile } from "remotion";

/**
 * Checks whether a local static path under `public/` is present in Remotion's
 * static file manifest (when available in browser/renderer context) and returns
 * a normalized resolved URL/`staticFile` path, or `undefined` if missing.
 */
export const resolvePublicStaticFile = (rawSrc?: string | null): string | undefined => {
  if (!rawSrc || typeof rawSrc !== "string") return undefined;
  const trimmed = rawSrc.trim().replace(/\\/g, "/");
  if (!trimmed) return undefined;

  if (
    trimmed.startsWith("http://") ||
    trimmed.startsWith("https://") ||
    trimmed.startsWith("data:") ||
    trimmed.startsWith("blob:")
  ) {
    return trimmed;
  }

  const cleanedLeading = trimmed.replace(/^(?:\.\/)+/, "").replace(/^\/+/, "");
  // CRITICAL: Remotion `getStaticFiles()` & `staticFile()` resolve relative to `public/`
  // so strip any accidental leading `public/` prefix saved by Python asset writers.
  const normalized = cleanedLeading.startsWith("public/")
    ? cleanedLeading.slice("public/".length)
    : cleanedLeading;
  if (!normalized || normalized.includes("..")) {
    return undefined;
  }

  if (typeof document !== "undefined") {
    try {
      const files = getStaticFiles();
      if (files.length > 0) {
        const hit = files.some(
          (f) => f.name.replace(/^\/+/, "") === normalized && f.sizeInBytes > 0,
        );
        if (!hit) {
          console.warn(`[SafeImg] Missing public static file skipped before fetch: ${normalized}`);
          return undefined;
        }
      }
    } catch {
      // Ignore if called outside bundled Remotion environment
    }
  }

  return trimmed.startsWith("/") && !trimmed.startsWith("/public/")
    ? trimmed
    : staticFile(normalized);
};

export interface SafeImgProps extends Omit<ImgProps, "src"> {
  src?: string | null;
  fallback?: React.ReactNode;
  onImageFail?: () => void;
}

/**
 * Crash-proof Remotion `<Img>` wrapper:
 * - Pre-checks `getStaticFiles()` to avoid 404 requests completely when missing on disk.
 * - Uses `maxRetries={0}` + `onError` + clean unmount to `fallback ?? null`, allowing
 *   Remotion `<Img>` cleanup to release its `delayRender` handle cleanly via `continueRender`
 *   instead of throwing `CancelledError`.
 */
export const SafeImg: React.FC<SafeImgProps> = ({
  src,
  fallback = null,
  onImageFail,
  onError,
  ...rest
}) => {
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const resolvedSrc = useMemo(() => resolvePublicStaticFile(src), [src]);

  if (!resolvedSrc || failedSrc === resolvedSrc) {
    return <>{fallback}</>;
  }

  return (
    <Img
      {...rest}
      src={resolvedSrc}
      maxRetries={0}
      onError={(e) => {
        console.warn(`[SafeImg] Image load failed gracefully for "${src}": using fallback.`);
        setFailedSrc(resolvedSrc);
        onError?.(e);
        onImageFail?.();
      }}
    />
  );
};
