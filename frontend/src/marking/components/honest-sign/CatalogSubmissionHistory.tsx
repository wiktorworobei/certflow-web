import { RefreshCw } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { CatalogErrorDetails } from "@marking/components/honest-sign/CatalogErrorDetails";
import { CatalogFeedCardLookup } from "@marking/components/honest-sign/CatalogFeedCardLookup";
import { CatalogFeedMessages } from "@marking/components/honest-sign/CatalogFeedProcessing";
import { Notice } from "@marking/components/honest-sign/ui/notice";
import { Select } from "@marking/components/honest-sign/ui/select";
import {
    AlertDialog,
    AlertDialogCancel,
    AlertDialogContent,
    AlertDialogDescription,
    AlertDialogFooter,
    AlertDialogHeader,
    AlertDialogTitle,
} from "@marking/components/ui/alert-dialog";
import { Badge } from "@marking/components/ui/badge";
import { Button } from "@marking/components/ui/button";
import { Skeleton } from "@marking/components/ui/skeleton";
import {
    Table,
    TableBody,
    TableCell,
    TableHead,
    TableHeader,
    TableRow,
} from "@marking/components/ui/table";
import { useCatalogSubmissionHistoryAction, useCatalogSubmissions } from "@marking/hooks/use-honest-sign-catalog";

export function CatalogSubmissionHistory({
    companyId,
    initialDraftOnly = false,
    onOpen,
    onOpenAttempts,
}: {
    companyId: string;
    initialDraftOnly?: boolean;
    onOpen: (id: string, retry?: boolean) => void;
    onOpenAttempts?: (id: string) => void;
}) {
    const { t, i18n } = useTranslation();
    const [page, setPage] = useState(1);
    const [filter, setFilter] = useState(initialDraftOnly ? "draft" : "all");
    const [removeId, setRemoveId] = useState<string | null>(null);
    const archived = filter === "archive";
    const draftOnly = filter === "draft";
    const submissions = useCatalogSubmissions(companyId, page, archived);
    const historyAction = useCatalogSubmissionHistoryAction(companyId);
    const items = submissions.data?.items.filter((row) => !draftOnly || row.state === "Draft");
    const changeHistory = async (id: string, action: "archive" | "restore" | "remove") => {
        try {
            await historyAction.mutateAsync({ id, action });
            if (action === "remove") setRemoveId(null);
            if (items?.length === 1) setPage((current) => Math.max(1, current - 1));
        } catch {
            // The mutation error stays visible next to the relevant controls.
        }
    };
    return (
        <section
            className="space-y-3 border-t pt-5"
            aria-label={t("honestSign.catalog.history")}
        >
            <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="font-semibold">
                    {t("honestSign.catalog.history")}
                </h3>
                <div className="flex flex-wrap items-center gap-2">
                    <Select
                        className="w-auto"
                        aria-label={t("honestSign.catalog.historyFilter")}
                        value={filter}
                        disabled={historyAction.isPending}
                        onChange={(event) => {
                            setFilter(event.target.value);
                            historyAction.reset();
                            setPage(1);
                        }}
                    >
                        <option value="all">{t("honestSign.catalog.historyFilterAll")}</option>
                        <option value="draft">{t("honestSign.catalog.historyFilterDrafts")}</option>
                        <option value="archive">{t("honestSign.catalog.historyArchive")}</option>
                    </Select>
                    <Button
                        size="sm"
                        variant="outline"
                        disabled={submissions.isFetching}
                        onClick={() => void submissions.refetch()}
                    >
                        <RefreshCw className="size-4" aria-hidden="true" />
                        {t("honestSign.catalog.refresh")}
                    </Button>
                </div>
            </div>
            {historyAction.isError && !removeId && (
                <Notice variant="error" role="alert">{historyAction.error.message}</Notice>
            )}
            {submissions.isError && (
                <Notice variant={submissions.data ? "warning" : "error"} role="alert">
                    {submissions.data && <p>{t("honestSign.catalog.historyRefreshFailed")}</p>}
                    <p>{submissions.error.message}</p>
                    <CatalogErrorDetails error={submissions.error} />
                </Notice>
            )}
            {submissions.isPending ? (
                <Skeleton className="h-20 w-full" />
            ) : !submissions.data ? null : !items?.length ? (
                <p className="text-sm text-muted-foreground">
                    {t(archived ? "honestSign.catalog.emptyHistoryArchive" :
                        draftOnly ? "honestSign.catalog.emptyDraftPage" : "honestSign.catalog.emptyHistory")}
                </p>
            ) : (
                <div className="overflow-x-auto">
                    <Table>
                        <TableHeader>
                            <TableRow>
                                <TableHead>GTIN</TableHead>
                                <TableHead>
                                    {t("honestSign.catalog.created")}
                                </TableHead>
                                <TableHead>
                                    {t("honestSign.catalog.delivery")}
                                </TableHead>
                                <TableHead>
                                    {t("honestSign.catalog.feedId")}
                                </TableHead>
                                <TableHead>
                                    {t("honestSign.catalog.actions")}
                                </TableHead>
                            </TableRow>
                        </TableHeader>
                        <TableBody>
                            {items.map((row) => {
                                const feed = row.latestFeedStatus;
                                const previousFeed = row.state === "Draft" || Boolean(row.feedId && feed && feed.feedId !== row.feedId);
                                const currentFeed = row.state === "Accepted" && row.feedId && !previousFeed ? feed : null;
                                const feedState = currentFeed?.submissionState === "Rejected" ? "Rejected" : currentFeed?.status;
                                const rejected = row.state === "Rejected" || feedState === "Rejected";
                                const status = row.state === "Draft"
                                    ? t("honestSign.catalog.workflow.cardStates.local_draft")
                                    : feedState
                                      ? t(`honestSign.catalog.feedStates.${feedState}`)
                                      : t(`honestSign.catalog.deliveryStates.${row.state}`);
                                return (
                                    <TableRow key={row.id}>
                                        <TableCell className="font-mono">
                                            {row.gtin || t("honestSign.catalog.pendingGtin")}
                                        </TableCell>
                                        <TableCell>
                                            {new Date(row.createdAtUtc).toLocaleString(i18n.language)}
                                        </TableCell>
                                        <TableCell className="min-w-52 max-w-md align-top whitespace-normal">
                                            <Badge variant={rejected ? "destructive" : "outline"}>{status}</Badge>
                                            {feed && (
                                                <div className="mt-2 space-y-2">
                                                    {previousFeed && (
                                                        <p className="text-sm text-muted-foreground">
                                                            {t("honestSign.catalog.workflow.previousFeedProcessing")}
                                                        </p>
                                                    )}
                                                    <CatalogFeedMessages data={feed} compact />
                                                    {!archived && <CatalogFeedCardLookup companyId={companyId} submissionId={row.id} gtin={row.gtin} data={feed} />}
                                                </div>
                                            )}
                                            {rejected && !feed?.errors.length && (
                                                <p className="mt-2 text-sm text-muted-foreground">
                                                    {t("honestSign.catalog.noRejectionReason")}
                                                </p>
                                            )}
                                        </TableCell>
                                        <TableCell className="font-mono">
                                            {row.feedId ?? "—"}
                                        </TableCell>
                                        <TableCell>
                                            <div className="flex flex-wrap gap-2">
                                                {rejected && !archived && (
                                                    <Button size="sm" onClick={() => onOpen(row.id, true)}>
                                                        {t("honestSign.catalog.attempts.openRetry")}
                                                    </Button>
                                                )}
                                                {!archived && (
                                                    <Button variant="outline" size="sm" onClick={() => onOpen(row.id)}>
                                                        {t("honestSign.catalog.openCard")}
                                                    </Button>
                                                )}
                                                {onOpenAttempts && (
                                                    <Button variant="outline" size="sm" onClick={() => onOpenAttempts(row.id)}>
                                                        {t("honestSign.catalog.attempts.open")}
                                                    </Button>
                                                )}
                                                {!archived && row.state === "Rejected" && (
                                                    <Button variant="outline" size="sm" disabled={historyAction.isPending}
                                                        onClick={() => void changeHistory(row.id, "archive")}>
                                                        {t("honestSign.catalog.archiveHistoryCard")}
                                                    </Button>
                                                )}
                                                {archived && (
                                                    <>
                                                        <Button variant="outline" size="sm" disabled={historyAction.isPending}
                                                            onClick={() => void changeHistory(row.id, "restore")}>
                                                            {t("honestSign.catalog.restoreHistoryCard")}
                                                        </Button>
                                                        <Button variant="destructive" size="sm" disabled={historyAction.isPending}
                                                            onClick={() => {
                                                                historyAction.reset();
                                                                setRemoveId(row.id);
                                                            }}>
                                                            {t("honestSign.catalog.removeHistoryCard")}
                                                        </Button>
                                                    </>
                                                )}
                                            </div>
                                        </TableCell>
                                    </TableRow>
                                );
                            })}
                        </TableBody>
                    </Table>
                </div>
            )}
            <div className="flex items-center justify-end gap-3">
                <Button
                    variant="outline"
                    size="sm"
                    disabled={page === 1 || submissions.isFetching || historyAction.isPending}
                    onClick={() => setPage(page - 1)}
                >
                    {t("honestSign.catalog.previous")}
                </Button>
                <span className="text-sm text-muted-foreground">
                    {t("honestSign.catalog.page", { page })}
                </span>
                <Button
                    variant="outline"
                    size="sm"
                    disabled={
                        !submissions.data?.hasNextPage || submissions.isFetching || historyAction.isPending
                    }
                    onClick={() => setPage(page + 1)}
                >
                    {t("honestSign.catalog.next")}
                </Button>
            </div>
            <AlertDialog open={removeId !== null} onOpenChange={(open) => {
                if (!open && !historyAction.isPending) {
                    setRemoveId(null);
                    historyAction.reset();
                }
            }}>
                <AlertDialogContent>
                    <AlertDialogHeader>
                        <AlertDialogTitle>{t("honestSign.catalog.removeHistoryCardTitle")}</AlertDialogTitle>
                        <AlertDialogDescription>{t("honestSign.catalog.removeHistoryCardDescription")}</AlertDialogDescription>
                    </AlertDialogHeader>
                    {historyAction.isError && (
                        <Notice variant="error" role="alert">{historyAction.error.message}</Notice>
                    )}
                    <AlertDialogFooter>
                        <AlertDialogCancel disabled={historyAction.isPending}>{t("honestSign.catalog.cancelHistoryRemoval")}</AlertDialogCancel>
                        <Button variant="destructive" disabled={historyAction.isPending || !removeId}
                            onClick={() => removeId && void changeHistory(removeId, "remove")}>
                            {t("honestSign.catalog.removeHistoryCard")}
                        </Button>
                    </AlertDialogFooter>
                </AlertDialogContent>
            </AlertDialog>
        </section>
    );
}
