import { Alert, Button, Dialog, DialogContent, LinearProgress } from '@mui/material';
import { useWorkspace } from '../common';
import { api } from '../store';
import { errorMessage, type DeclarationRow } from '../types';
import { SendProjectDraft } from './SendProjectDraft';

export function ProjectSendDialog({ row, onClose }: { row: DeclarationRow; onClose: () => void }) {
  const { firmId } = useWorkspace();
  const { currentData, error, isFetching } = api.useDeclarationQuery(
    { firmId, id: row.id },
    { refetchOnMountOrArgChange: true },
  );
  // Keep the review open when saving a receipt invalidates the grid and the card.
  if (currentData)
    return (
      <SendProjectDraft
        autoOpen
        document={currentData}
        disabled={false}
        onReview={(open) => {
          if (!open) onClose();
        }}
        onLinked={() => {}}
      />
    );
  return (
    <Dialog open onClose={onClose} fullWidth maxWidth="sm">
      <DialogContent>
        {isFetching && <LinearProgress />}
        {error && <Alert severity="error">{errorMessage(error)}</Alert>}
        <Button onClick={onClose}>Закрыть</Button>
      </DialogContent>
    </Dialog>
  );
}
