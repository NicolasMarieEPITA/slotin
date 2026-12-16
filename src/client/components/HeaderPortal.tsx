import { useEffect, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

interface HeaderPortalProps {
  slotId: 'header-left-slot' | 'header-center-slot' | 'header-actions-slot';
  children: ReactNode;
}

export function HeaderPortal({ slotId, children }: HeaderPortalProps) {
  const [target, setTarget] = useState<HTMLElement | null>(null);

  useEffect(() => {
    setTarget(document.getElementById(slotId));
  }, [slotId]);

  if (!target) return null;
  return createPortal(children, target);
}
