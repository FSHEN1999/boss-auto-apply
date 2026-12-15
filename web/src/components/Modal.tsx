import { useEffect, type ReactNode } from "react";
import { X } from "@phosphor-icons/react";

export interface ModalProps {
  open: boolean;
  title: string;
  eyebrow?: string;
  onClose: () => void;
  children: ReactNode;
  wide?: boolean;
  footer?: ReactNode;
}

export function Modal({ open, title, eyebrow, onClose, children, wide, footer }: ModalProps) {
  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = previous;
    };
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="modal-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div className={wide ? "modal modal--wide" : "modal"} role="dialog" aria-modal="true" aria-labelledby="modal-title">
        <div className="modal-head">
          <div>
            {eyebrow ? <p className="eyebrow" style={{ marginBottom: 6 }}>{eyebrow}</p> : null}
            <h2 id="modal-title" className="h2">
              {title}
            </h2>
          </div>
          <button type="button" className="btn btn--icon" onClick={onClose} aria-label="关闭">
            <X size={15} />
          </button>
        </div>
        {children}
        {footer ? <div className="actions actions--end" style={{ marginTop: 20 }}>{footer}</div> : null}
      </div>
    </div>
  );
}
