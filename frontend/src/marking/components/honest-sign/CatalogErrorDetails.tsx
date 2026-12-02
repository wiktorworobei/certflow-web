import { Check, ChevronDown, Copy } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@marking/components/ui/button";
import {
    Collapsible,
    CollapsibleContent,
    CollapsibleTrigger,
} from "@marking/components/ui/collapsible";
import {
    getHttpErrorDiagnostics,
    parseHonestSignErrorDiagnostics,
} from "@marking/lib/honest-sign/errorDiagnostics";

export function CatalogErrorDetails({
    error,
    diagnostics,
    defaultOpen = false,
}: {
    error?: unknown;
    diagnostics?: unknown;
    defaultOpen?: boolean;
}) {
    const { t, i18n } = useTranslation();
    const [open, setOpen] = useState(defaultOpen);
    const [copyResult, setCopyResult] = useState<{
        id: string;
        state: "copied" | "failed";
    } | null>(null);
    const data = error
        ? getHttpErrorDiagnostics(error)
        : parseHonestSignErrorDiagnostics(diagnostics);
    if (!Object.keys(data).length) return null;
    const messages = error ? (data.errors ?? []) : [];
    const showProviderStatus = Boolean(
        error && (data.providerStatus || data.providerStatusId !== undefined),
    );
    const upstreamMessage = error ? data.upstreamErrorMessage : undefined;
    const showUpstreamMessage =
        upstreamMessage &&
        !(error instanceof Error && error.message === upstreamMessage) &&
        !messages.some(
            (item) =>
                item.message === upstreamMessage ||
                item.statusMessage === upstreamMessage,
        );
    const response = data.responseDiagnostics;
    const rows = [
        ["code", data.code],
        [
            "provider",
            data.provider
                ? t(`honestSign.catalog.diagnostics.providers.${data.provider}`)
                : undefined,
        ],
        ["operation", data.operation],
        [
            "upstreamStatus",
            !showProviderStatus && data.upstreamStatus
                ? `HTTP ${data.upstreamStatus}`
                : undefined,
        ],
        ["upstreamErrorCode", data.upstreamErrorCode],
        [
            "contentType",
            response
                ? ["missing", "other"].includes(response.contentType)
                    ? t(
                          `honestSign.catalog.diagnostics.contentTypes.${response.contentType}`,
                      )
                    : response.contentType
                : undefined,
        ],
        [
            "bodyFormat",
            response
                ? t(
                      `honestSign.catalog.diagnostics.bodyFormats.${response.bodyFormat}`,
                  )
                : undefined,
        ],
        [
            "bodyLengthChars",
            response?.bodyLengthChars.toLocaleString(i18n.language),
        ],
        [
            "extractionStatus",
            response
                ? t(
                      `honestSign.catalog.diagnostics.extractionStatuses.${response.extractionStatus}`,
                  )
                : undefined,
        ],
        [
            "discardReason",
            response?.discardReason
                ? t(
                      `honestSign.catalog.diagnostics.discardReasons.${response.discardReason}`,
                  )
                : undefined,
        ],
    ].filter(([, value]) => value !== undefined);
    const copyId = async () => {
        const id = data.correlationId;
        if (!id) return;
        try {
            await navigator.clipboard.writeText(id);
            setCopyResult({ id, state: "copied" });
        } catch {
            setCopyResult({ id, state: "failed" });
        }
    };
    return (
        <>
            {showProviderStatus && (
                <dl className="mt-2 grid min-w-0 grid-cols-[auto_minmax(0,1fr)] gap-x-2 text-xs">
                    {data.providerStatus && (
                        <>
                            <dt>
                                {t(
                                    "honestSign.catalog.feedDetails.providerStatus",
                                )}
                            </dt>
                            <dd>
                                <code translate="no">
                                    {data.providerStatus}
                                </code>
                            </dd>
                        </>
                    )}
                    {data.providerStatusId !== undefined && (
                        <>
                            <dt>
                                {t("honestSign.catalog.feedDetails.statusId")}
                            </dt>
                            <dd>
                                <code>{data.providerStatusId}</code>
                            </dd>
                        </>
                    )}
                    {data.upstreamStatus && (
                        <>
                            <dt>
                                {t("honestSign.catalog.feedDetails.httpStatus")}
                            </dt>
                            <dd>
                                <code>HTTP {data.upstreamStatus}</code>
                            </dd>
                        </>
                    )}
                </dl>
            )}
            {(showUpstreamMessage || messages.length > 0) && (
                <div className="mt-2 min-w-0 space-y-1 text-sm">
                    <p className="font-medium">
                        {t("honestSign.catalog.diagnostics.messages")}
                    </p>
                    {showUpstreamMessage && (
                        <p
                            className="break-words whitespace-pre-wrap"
                            translate="no"
                        >
                            {upstreamMessage}
                        </p>
                    )}
                    {messages.length > 0 && (
                        <ul className="list-disc space-y-2 pl-4">
                            {messages.map((item, index) => {
                                const facts = [
                                    item.gtin && `GTIN ${item.gtin}`,
                                    item.attributeName,
                                    item.attributeId !== undefined &&
                                        t("honestSign.catalog.attributeId", {
                                            id: item.attributeId,
                                        }),
                                    item.entryId !== undefined &&
                                        `entry ${item.entryId}`,
                                    item.goodId !== undefined &&
                                        `good_id ${item.goodId}`,
                                    item.source &&
                                        t(
                                            "honestSign.catalog.feedDetails.source",
                                            { source: item.source },
                                        ),
                                ].filter(Boolean);
                                return (
                                    <li
                                        key={index}
                                        className="min-w-0 break-words"
                                    >
                                        {item.reason === "DuplicateGtin" && (
                                            <p className="font-semibold">
                                                {t(
                                                    "honestSign.catalog.feedDetails.duplicateGtin",
                                                )}
                                            </p>
                                        )}
                                        {item.message && (
                                            <p
                                                className="whitespace-pre-wrap"
                                                translate="no"
                                            >
                                                {item.message}
                                            </p>
                                        )}
                                        {item.statusMessage &&
                                            item.statusMessage !==
                                                item.message && (
                                                <p className="whitespace-pre-wrap">
                                                    {t(
                                                        "honestSign.catalog.feedDetails.itemStatus",
                                                    )}{" "}
                                                    ·{" "}
                                                    <span translate="no">
                                                        {item.statusMessage}
                                                    </span>
                                                </p>
                                            )}
                                        {(item.code ||
                                            item.parameter ||
                                            item.descriptionSource) && (
                                            <p className="flex flex-wrap gap-x-3 text-xs">
                                                {item.code && (
                                                    <code translate="no">
                                                        {item.code}
                                                    </code>
                                                )}
                                                {item.parameter && (
                                                    <span>
                                                        {t(
                                                            "honestSign.catalog.diagnostics.parameter",
                                                        )}{" "}
                                                        <code translate="no">
                                                            {item.parameter}
                                                        </code>
                                                    </span>
                                                )}
                                                {item.descriptionSource && (
                                                    <span>
                                                        {t(
                                                            `honestSign.catalog.diagnostics.descriptionSources.${item.descriptionSource}`,
                                                        )}
                                                    </span>
                                                )}
                                            </p>
                                        )}
                                        {facts.length > 0 && (
                                            <p
                                                className="text-xs"
                                                translate="no"
                                            >
                                                {facts.join(" · ")}
                                            </p>
                                        )}
                                    </li>
                                );
                            })}
                        </ul>
                    )}
                </div>
            )}
            {(rows.length > 0 || data.correlationId) && (
                <Collapsible
                    open={open}
                    onOpenChange={setOpen}
                    className="mt-3 min-w-0"
                >
                    <CollapsibleTrigger className="flex items-center gap-2 rounded-sm text-left text-xs font-medium underline-offset-4 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring">
                        <ChevronDown
                            aria-hidden="true"
                            className={`size-3.5 shrink-0 transition-transform motion-reduce:transition-none ${open ? "rotate-180" : ""}`}
                        />
                        {t("honestSign.catalog.diagnostics.title")}
                    </CollapsibleTrigger>
                    <CollapsibleContent className="space-y-3 pt-3 text-xs">
                        {data.correlationId && (
                            <div className="space-y-1">
                                <p className="font-medium">
                                    {t(
                                        "honestSign.catalog.diagnostics.correlationId",
                                    )}
                                </p>
                                <div className="flex min-w-0 flex-wrap items-center gap-2">
                                    <code
                                        className="break-all select-all"
                                        translate="no"
                                    >
                                        {data.correlationId}
                                    </code>
                                    <Button
                                        type="button"
                                        size="sm"
                                        variant="outline"
                                        onClick={() => void copyId()}
                                    >
                                        {copyResult?.id ===
                                            data.correlationId &&
                                        copyResult.state === "copied" ? (
                                            <Check
                                                className="size-3.5"
                                                aria-hidden="true"
                                            />
                                        ) : (
                                            <Copy
                                                className="size-3.5"
                                                aria-hidden="true"
                                            />
                                        )}
                                        {t(
                                            "honestSign.catalog.diagnostics.copyId",
                                        )}
                                    </Button>
                                </div>
                                {copyResult?.id === data.correlationId && (
                                    <p role="status">
                                        {t(
                                            `honestSign.catalog.diagnostics.${copyResult.state}`,
                                        )}
                                    </p>
                                )}
                            </div>
                        )}
                        {rows.length > 0 && (
                            <dl className="grid min-w-0 gap-x-4 gap-y-1 sm:grid-cols-[auto_1fr]">
                                {rows.map(([key, value]) => (
                                    <div key={key} className="contents">
                                        <dt className="font-medium">
                                            {t(
                                                `honestSign.catalog.diagnostics.${key}`,
                                            )}
                                        </dt>
                                        <dd className="min-w-0 break-words">
                                            {value}
                                        </dd>
                                    </div>
                                ))}
                            </dl>
                        )}
                    </CollapsibleContent>
                </Collapsible>
            )}
        </>
    );
}
