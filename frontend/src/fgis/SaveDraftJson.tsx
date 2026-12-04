import { FileDownloadOutlined } from '@mui/icons-material';
import { Button, Tooltip } from '@mui/material';
import { useNotify, useWorkspace } from '../common';
import type { SaveDeclaration } from '../types';
import { projectDraftBody } from './projectDraft';
import type { Values } from './registryData';

type Props = {
  getSource: () => SaveDeclaration;
  reference?: string;
  values?: Values;
  disabled?: boolean;
};

export function SaveDraftJson({ getSource, reference, values, disabled }: Props) {
  const { canEdit } = useWorkspace();
  const notify = useNotify();
  if (!canEdit) return null;

  function save() {
    try {
      const json = JSON.stringify(projectDraftBody(getSource(), values), null, 2);
      const link = document.createElement('a');
      link.download = reference ? `${reference}-fgis-draft.json` : 'fgis-draft.json';
      link.href = URL.createObjectURL(new Blob([json], { type: 'application/json;charset=utf-8' }));
      try {
        link.click();
      } finally {
        window.setTimeout(() => URL.revokeObjectURL(link.href), 5000);
      }
    } catch {
      notify('Не удалось сохранить JSON черновика ФГИС.', 'error');
    }
  }

  return (
    <Tooltip title="Скачать поля черновика ФГИС без отправки. Пустые поля можно заполнить позже.">
      <span>
        <Button
          type="button"
          variant="outlined"
          startIcon={<FileDownloadOutlined />}
          disabled={disabled}
          onClick={save}
        >
          Сохранить JSON
        </Button>
      </span>
    </Tooltip>
  );
}
