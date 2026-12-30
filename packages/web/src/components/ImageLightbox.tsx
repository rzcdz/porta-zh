import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { IconX } from "./Icons";
import { useI18n } from "../i18n";

interface Props {
  src: string;
  alt?: string;
  onClose: () => void;
}

/** Fullscreen image lightbox with close button, Escape key, and swipe-down-to-dismiss */
export function ImageLightbox({ src, alt = "Expanded", onClose }: Props) {
  const { t } = useI18n();
  const [dragY, setDragY] = useState(0);
  const [dragging, setDragging] = useState(false);
  const startY = useRef(0);
  const DISMISS_THRESHOLD = 120;

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [onClose]);

  const handleTouchStart = useCallback((e: React.TouchEvent) => {
    startY.current = e.touches[0].clientY;
    setDragging(true);
  }, []);

  const handleTouchMove = useCallback((e: React.TouchEvent) => {
    const dy = e.touches[0].clientY - startY.current;
    // Only allow downward drag
    setDragY(Math.max(0, dy));
  }, []);

  const handleTouchEnd = useCallback(() => {
    setDragging(false);
    if (dragY > DISMISS_THRESHOLD) {
      onClose();
    } else {
      setDragY(0);
    }
  }, [dragY, onClose]);

  const progress = Math.min(dragY / DISMISS_THRESHOLD, 1);
  const overlayOpacity = 0.9 - progress * 0.5;

  return createPortal(
    <div
      className="lightbox-overlay"
      style={{ backgroundColor: `rgba(0, 0, 0, ${overlayOpacity})` }}
      onClick={onClose}
    >
      <button
        type="button"
        className="lightbox-close"
        aria-label={t.closePreview}
        title={t.closePreview}
        onClick={(e) => {
          e.stopPropagation();
          onClose();
        }}
      >
        <IconX size={20} />
      </button>
      <img
        src={src}
        className="lightbox-img"
        alt={alt}
        style={{
          transform: `translateY(${dragY}px) scale(${1 - progress * 0.1})`,
          transition: dragging ? "none" : "transform 0.25s ease-out",
        }}
        onClick={(e) => e.stopPropagation()}
        onTouchStart={handleTouchStart}
        onTouchMove={handleTouchMove}
        onTouchEnd={handleTouchEnd}
      />
    </div>,
    document.body,
  );
}
