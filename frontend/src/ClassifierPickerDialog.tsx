import type { ReactElement, ReactNode } from 'react';
import { useState } from 'react';
import { Dialog, useTheme } from '@mui/material';
import {
  Dialog as MarkingDialog,
  DialogContent as MarkingDialogContent,
  DialogTitle as MarkingDialogTitle,
  useInsideMarkingDialog,
} from '@marking/components/ui/dialog';

export function ClassifierPickerDialog({ title, titleId, onClose, maxWidth, mobile, children }: {
  title: ReactElement;
  titleId: string;
  onClose: () => void;
  maxWidth: 'md' | 'lg';
  mobile: boolean;
  children: ReactNode;
}) {
  const nested = useInsideMarkingDialog();
  const theme = useTheme();
  const [previousFocus] = useState(() => document.activeElement);

  if (nested) return (
    <MarkingDialog open onOpenChange={open => { if (!open) onClose(); }}>
      <MarkingDialogContent
        showCloseButton={false}
        aria-labelledby={titleId}
        aria-describedby={undefined}
        onCloseAutoFocus={event => {
          event.preventDefault();
          if (previousFocus instanceof HTMLElement && previousFocus.isConnected)
            previousFocus.focus({ preventScroll: true });
        }}
        style={{
          display: 'flex',
          flexDirection: 'column',
          gap: 0,
          padding: 0,
          width: mobile ? '100%' : 'calc(100% - 64px)',
          maxWidth: mobile ? 'none' : theme.breakpoints.values[maxWidth],
          height: mobile ? '100dvh' : undefined,
          maxHeight: mobile ? '100dvh' : 'calc(100dvh - 64px)',
          overflow: 'hidden',
          backgroundColor: theme.palette.background.paper,
          color: theme.palette.text.primary,
          borderRadius: mobile ? 0 : theme.shape.borderRadius,
        }}
      >
        <MarkingDialogTitle asChild>{title}</MarkingDialogTitle>
        {children}
      </MarkingDialogContent>
    </MarkingDialog>
  );

  return <Dialog open onClose={onClose} maxWidth={maxWidth} fullWidth fullScreen={mobile} aria-labelledby={titleId}
    sx={mobile ? { '& .MuiDialog-paper.MuiDialog-paper': { m: 0, width: '100%', maxWidth: '100%', height: '100dvh', maxHeight: '100dvh', borderRadius: 0 } } : undefined}>
    {title}
    {children}
  </Dialog>;
}
