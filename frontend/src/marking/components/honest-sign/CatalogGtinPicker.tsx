import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Notice } from "@marking/components/honest-sign/ui/notice";
import { Button } from "@marking/components/ui/button";
import { catalogKeys } from "@marking/hooks/use-honest-sign-catalog";
import { catalogApiService } from "@marking/lib/honest-sign/catalogApiService";
import { isValidCatalogGtin } from "@marking/lib/honest-sign/catalogForm";
import {
    catalogGtinActorKey,
    catalogGtinRecoveryStorage,
    readCatalogGtinRecovery,
    writeCatalogGtinRecovery,
} from "@marking/lib/honest-sign/catalogGtinRecovery";
import { useAuthStore } from "@marking/src/store/auth";

import type { CatalogGtinReceipt } from "@marking/lib/honest-sign/catalogTypes";

export function CatalogGtinPicker({
    companyId,
    disabled,
    onSelected,
}: {
    companyId: string;
    disabled: boolean;
    onSelected: (gtin: string) => void;
}) {
    const { t } = useTranslation();
    const client = useQueryClient();
    const user = useAuthStore((state) => state.user);
    const actor = catalogGtinActorKey(user);
    const currentScope = useRef({ actor, companyId });
    currentScope.current = { actor, companyId };
    const receiptKey = [...catalogKeys.generatedGtins(companyId), actor];
    const [pending, setPending] = useState(() => ({
        actor,
        companyId,
        ...readCatalogGtinRecovery(
            catalogGtinRecoveryStorage(),
            actor,
            companyId,
        ),
    }));
    useEffect(() => {
        setPending({
            actor,
            companyId,
            ...readCatalogGtinRecovery(
                catalogGtinRecoveryStorage(),
                actor,
                companyId,
            ),
        });
    }, [actor, companyId]);
    const receipt = useQuery<CatalogGtinReceipt | null>({
        queryKey: receiptKey,
        queryFn: () => null,
        enabled: false,
    });
    const settle = (
        result: CatalogGtinReceipt,
        origin = { actor, companyId },
    ) => {
        client.setQueryData(
            [...catalogKeys.generatedGtins(origin.companyId), origin.actor],
            result,
        );
        if (["Accepted", "Rejected"].includes(result.state)) {
            const saved = writeCatalogGtinRecovery(
                catalogGtinRecoveryStorage(),
                origin.actor,
                origin.companyId,
                null,
            );
            if (
                catalogGtinActorKey(useAuthStore.getState().user) ===
                    origin.actor &&
                currentScope.current.actor === origin.actor &&
                currentScope.current.companyId === origin.companyId
            )
                setPending({
                    ...origin,
                    requestId: saved ? null : result.requestId,
                    blocked: !saved,
                });
        }
    };
    const check = useMutation({
        retry: false,
        mutationFn: async () => ({
            result: await catalogApiService.gtinReceipt(
                pending.requestId ?? receipt.data!.requestId,
            ),
            origin: { actor, companyId },
        }),
        onSuccess: ({ result, origin }) => {
            if (result) settle(result, origin);
        },
    });
    const checkReceipt = check.mutate;
    useEffect(() => {
        if (
            pending.actor === actor &&
            pending.companyId === companyId &&
            pending.requestId
        )
            checkReceipt();
    }, [
        pending.actor,
        pending.companyId,
        pending.requestId,
        actor,
        companyId,
        checkReceipt,
    ]);
    const uncertain = Boolean(
        (pending.actor === actor &&
            pending.companyId === companyId &&
            pending.requestId) ||
        (receipt.data && ["Sending", "Unknown"].includes(receipt.data.state)),
    );
    // Only recover receipts for requests started before the generator was removed.
    if (!uncertain && !receipt.data) return null;
    const codes = [...new Set(receipt.data?.codes ?? [])];
    return (
        <div className="space-y-2">
            {uncertain && (
                <Notice>
                    <p>{t("honestSign.catalog.gtinGenerationUnknown")}</p>
                    <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        className="mt-2"
                        disabled={disabled || check.isPending}
                        onClick={() => check.mutate()}
                    >
                        {t("honestSign.catalog.workflow.checkReceipt")}
                    </Button>
                </Notice>
            )}
            {check.error && (
                <Notice variant="error" role="alert">
                    {check.error.message}
                </Notice>
            )}
            {receipt.data?.state === "Rejected" && (
                <Notice variant="error">
                    {t("honestSign.catalog.gtinGenerationRejected")}
                </Notice>
            )}
            {codes.length > 0 && (
                <div
                    className="max-h-40 space-y-1 overflow-y-auto rounded-md border p-2"
                    aria-label={t("honestSign.catalog.generatedGtins")}
                >
                    {codes.map((gtin) => (
                        <div
                            key={gtin}
                            className="flex flex-wrap items-center justify-between gap-2"
                        >
                            <span className="font-mono text-sm">{gtin}</span>
                            <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                disabled={disabled || !isValidCatalogGtin(gtin)}
                                onClick={() => onSelected(gtin)}
                            >
                                {t("honestSign.catalog.useGtin")}
                            </Button>
                        </div>
                    ))}
                </div>
            )}
        </div>
    );
}
