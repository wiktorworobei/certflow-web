import { Box, IconButton, Stack, Typography } from '@mui/material';
import { CloseRounded } from '@mui/icons-material';

export function DeclarationProductCode({ kind, code, name, unknown = false, onRemove }: {
  kind: 'ТН ВЭД' | 'ОКПД2';
  code: string;
  name?: string;
  unknown?: boolean;
  onRemove?: () => void;
}) {
  return (
    <Stack direction="row" spacing={1} alignItems="flex-start" sx={{ minWidth: 0 }}>
      <Box sx={{
        display: 'inline-flex', alignItems: 'center', minHeight: 26, minWidth: 0, maxWidth: '100%',
        flexShrink: 0, borderRadius: 4, pl: 1, pr: onRemove ? 0 : 1,
        border: '1px solid', color: unknown ? 'error.main' : 'primary.main', bgcolor: 'action.hover',
      }}>
        <Typography variant="caption" fontWeight={600} sx={{ fontVariantNumeric: 'tabular-nums', overflowWrap: 'anywhere' }}>{code}</Typography>
        {onRemove && (
          <IconButton type="button" size="small" color="inherit" aria-label={`Убрать код ${kind} ${code}`} onClick={onRemove}>
            <CloseRounded sx={{ fontSize: 15 }}/>
          </IconButton>
        )}
      </Box>
      {!unknown && name && (
        <Typography variant="caption" color="text.secondary" title={name} sx={{
          pt: .25, overflowWrap: 'anywhere', display: '-webkit-box', WebkitLineClamp: 2,
          WebkitBoxOrient: 'vertical', overflow: 'hidden',
        }}>{name}</Typography>
      )}
    </Stack>
  );
}
