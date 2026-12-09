import { useState } from 'react';
import {
  Alert,
  Avatar,
  Box,
  Button,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Paper,
  Stack,
  Tab,
  Tabs,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  Typography,
} from '@mui/material';
import { api } from '../store';
import { EmptyState, ErrorState, Loading, useNotify, useWorkspace } from '../common';
import { errorMessage, roleLabels, type TeamUser } from '../types';
import { DesktopSessions } from '../DesktopSessions';
import { TeamEditor } from './TeamEditor';

function memberRole(member: TeamUser) {
  if (member.isProjectAdmin) return 'Администратор проекта';
  return member.role === 'Admin' ? 'Администратор компании' : roleLabels[member.role];
}

export function TeamDirectory({
  removed,
  onTab,
}: {
  removed: boolean;
  onTab: (removed: boolean) => void;
}) {
  const { firmId, firm, user, isAdmin } = useWorkspace();
  const notify = useNotify();
  const current = api.useTeamQuery(firmId, {
    skip: !isAdmin || removed,
    refetchOnMountOrArgChange: true,
  });
  const archive = api.useRemovedTeamQuery(firmId, {
    skip: !isAdmin || !removed,
    refetchOnMountOrArgChange: true,
  });
  const { currentData: members, isFetching, error, refetch } = removed ? archive : current;
  const [editing, setEditing] = useState<TeamUser | null>(null);
  const [pending, setPending] = useState<{ member: TeamUser; restore: boolean } | null>(null);
  const [change, { isLoading: saving, error: failure, reset }] = api.useSetMemberActiveMutation();
  const [revision, setRevision] = useState(0);

  async function apply() {
    if (!pending || saving) return;
    const { member, restore } = pending;
    try {
      await change({ firmId, id: member.id, active: restore }).unwrap();
      setPending(null);
      setRevision((n) => n + 1);
      notify(
        restore
          ? `Доступ восстановлен для ${member.displayName}`
          : `Участник удалён из команды «${firm?.name}»`,
      );
    } catch {
      /* Keep the confirmation open so the administrator sees the error. */
    }
  }

  if (!user || !isAdmin) return null;
  return (
    <>
      <Paper className="table-card">
        <Tabs
          value={removed ? 'removed' : 'active'}
          onChange={(_, tab) => onTab(tab === 'removed')}
          aria-label="Статус участников"
          sx={{ px: 2, borderBottom: '1px solid var(--border)' }}
        >
          <Tab value="active" label="Активные" />
          <Tab value="removed" label="Удалённые" />
        </Tabs>
        {isFetching ? (
          <Loading />
        ) : error ? (
          <Box sx={{ p: 3 }}>
            <ErrorState error={error} retry={refetch} />
          </Box>
        ) : !members?.length ? (
          <EmptyState title={removed ? 'Удалённых участников нет' : 'Участников пока нет'} />
        ) : (
          <TableContainer className="responsive-table team-table">
            <Table aria-label={removed ? 'Удалённые участники' : 'Участники команды'}>
              <TableHead>
                <TableRow>
                  <TableCell>УЧАСТНИК</TableCell>
                  <TableCell>ЛОГИН</TableCell>
                  <TableCell>ЭЛЕКТРОННАЯ ПОЧТА</TableCell>
                  <TableCell>РОЛЬ</TableCell>
                  <TableCell align="right">ДЕЙСТВИЯ</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {members.map((member) => {
                  const allowed = !member.isProjectAdmin || user.isProjectAdmin;
                  return (
                    <TableRow key={member.id}>
                      <TableCell className="responsive-table-title">
                        <div className="document-name">
                          <Avatar
                            sx={{
                              width: 36,
                              height: 36,
                              bgcolor: 'var(--accent-soft)',
                              color: 'var(--accent-text)',
                              fontSize: 14,
                            }}
                          >
                            {member.displayName.slice(0, 1).toUpperCase()}
                          </Avatar>
                          <strong>{member.displayName}</strong>
                        </div>
                      </TableCell>
                      <TableCell data-label="Логин">{member.userName}</TableCell>
                      <TableCell data-label="Электронная почта">{member.email || '—'}</TableCell>
                      <TableCell data-label="Роль">
                        <Chip
                          label={memberRole(member)}
                          size="small"
                          variant="outlined"
                          sx={{ fontSize: 12, borderColor: 'var(--border)' }}
                        />
                      </TableCell>
                      <TableCell align="right" data-label="Действия">
                        <Stack
                          direction="row"
                          flexWrap="wrap"
                          spacing={1}
                          useFlexGap
                          justifyContent="flex-end"
                        >
                          {!allowed && (
                            <Typography variant="caption" color="text.secondary">
                              Только для администратора проекта
                            </Typography>
                          )}
                          {allowed && !removed && (
                            <Button
                              size="small"
                              variant="outlined"
                              aria-label={`Редактировать · ${member.displayName}`}
                              onClick={() => setEditing(member)}
                            >
                              Редактировать
                            </Button>
                          )}
                          {allowed && member.id !== user.id && (
                            <Button
                              size="small"
                              color={removed ? 'primary' : 'error'}
                              aria-label={`${removed ? 'Восстановить' : 'Удалить'} · ${member.displayName}`}
                              onClick={() => {
                                reset();
                                setPending({ member, restore: removed });
                              }}
                            >
                              {removed ? 'Восстановить' : 'Удалить'}
                            </Button>
                          )}
                        </Stack>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </TableContainer>
        )}
      </Paper>
      {editing && <TeamEditor member={editing} close={() => setEditing(null)} />}
      <Dialog
        open={!!pending}
        fullWidth
        maxWidth="xs"
        onClose={() => !saving && setPending(null)}
        aria-describedby="member-change-description"
      >
        <DialogTitle>
          {pending?.restore ? 'Восстановить участника?' : 'Удалить участника?'}
        </DialogTitle>
        {pending && (
          <DialogContent>
            <Stack spacing={2} sx={{ overflowWrap: 'anywhere' }}>
              <Box>
                <Typography fontWeight={650}>
                  {pending.member.displayName} · {pending.member.userName}
                </Typography>
                <Typography variant="body2" color="text.secondary">
                  {firm?.name} · {memberRole(pending.member)}
                </Typography>
              </Box>
              <Typography id="member-change-description">
                {pending.restore
                  ? 'Участник сможет снова войти с прежним логином и получит прежнюю роль.'
                  : 'Все сеансы участника завершатся, вход будет закрыт. Документы и история сохранятся. Вернуть доступ можно на вкладке «Удалённые».'}
              </Typography>
              {pending.member.isProjectAdmin && (
                <Alert severity="warning">
                  {pending.restore
                    ? 'Участник снова сможет управлять всеми компаниями проекта.'
                    : 'Участник потеряет доступ ко всем компаниям проекта.'}
                </Alert>
              )}
              {failure && <Alert severity="error">{errorMessage(failure)}</Alert>}
            </Stack>
          </DialogContent>
        )}
        <DialogActions sx={{ px: 3, pb: 2 }}>
          <Button disabled={saving} onClick={() => setPending(null)}>
            Отмена
          </Button>
          <Button
            variant="contained"
            color={pending?.restore ? 'primary' : 'error'}
            disabled={saving}
            onClick={apply}
          >
            {pending?.restore ? 'Восстановить доступ' : 'Удалить участника'}
          </Button>
        </DialogActions>
      </Dialog>
      {!removed && <DesktopSessions firmId={firmId} key={revision} />}
    </>
  );
}
