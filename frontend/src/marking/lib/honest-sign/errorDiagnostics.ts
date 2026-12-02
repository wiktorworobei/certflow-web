const contentTypes = [
    "application/json",
    "application/problem+json",
    "text/html",
    "text/plain",
    "other",
    "missing",
] as const;
const bodyFormats = [
    "empty",
    "json",
    "html",
    "text",
    "invalid_json",
    "not_inspected",
] as const;
const extractionStatuses = ["message", "code_only", "none"] as const;
const discardReasons = [
    "body_limit",
    "json_depth",
    "invalid_json",
    "unrecognized_shape",
    "safety_filter",
    "parser_budget",
    "regex_timeout",
] as const;
const providers = ["national-catalog", "markirovka", "suz"] as const;
const descriptionSources = ["upstream", "documentation", "generic"] as const;

export type HonestSignResponseDiagnostics = {
    contentType: (typeof contentTypes)[number];
    bodyFormat: (typeof bodyFormats)[number];
    bodyLengthChars: number;
    extractionStatus: (typeof extractionStatuses)[number];
    discardReason: (typeof discardReasons)[number] | null;
};
export type HonestSignErrorDiagnostics = {
    correlationId?: string;
    code?: string;
    provider?: (typeof providers)[number];
    operation?: string;
    upstreamStatus?: number;
    upstreamErrorCode?: string;
    upstreamErrorMessage?: string;
    providerStatus?: string;
    providerStatusId?: number;
    errors?: HonestSignDiagnosticError[];
    responseDiagnostics?: HonestSignResponseDiagnostics;
};

type HonestSignDiagnosticError = {
    code?: string;
    message?: string;
    statusMessage?: string;
    parameter?: string;
    gtin?: string;
    attributeId?: number;
    attributeName?: string;
    entryId?: number;
    goodId?: number;
    source?: string;
    reason?: "DuplicateGtin";
    descriptionSource?: (typeof descriptionSources)[number];
};

function record(value: unknown): Record<string, unknown> | undefined {
    return value !== null && typeof value === "object" && !Array.isArray(value)
        ? (value as Record<string, unknown>)
        : undefined;
}
function member<const T extends readonly string[]>(
    value: unknown,
    allowed: T,
): T[number] | undefined {
    return typeof value === "string" && allowed.includes(value)
        ? value
        : undefined;
}
function token(value: unknown, pattern: RegExp): string | undefined {
    return typeof value === "string" && pattern.test(value) ? value : undefined;
}

function numericId(value: unknown, minimum = 0): number | undefined {
    return typeof value === "number" &&
        Number.isSafeInteger(value) &&
        value >= minimum
        ? value
        : undefined;
}

/** Render a bounded message from the application's public error contract. */
export function readPublicErrorText(
    value: unknown,
    limit = 500,
): string | undefined {
    if (typeof value !== "string" || value.length > 10_000) return undefined;
    const text = value
        .replace(/\r\n?/g, "\n")
        .replace(/(?!\n)[\p{Cc}\p{Cf}]/gu, " ")
        .trim();
    return text ? text.slice(0, limit) : undefined;
}

function readDiagnosticErrors(value: unknown, providerDetail = false) {
    if (!Array.isArray(value)) return [];
    return value.slice(0, 100).flatMap((entry) => {
        const error = record(entry);
        if (!error) return [];
        const descriptionSource = providerDetail
            ? "upstream"
            : member(error.descriptionSource, descriptionSources);
        const parsed = {
            code: token(error.code, /^[A-Za-z0-9_.:-]{1,128}$/),
            parameter: token(error.parameter, /^[A-Za-z0-9_.$:[\]-]{1,128}$/),
            message: descriptionSource
                ? readPublicErrorText(error.message)
                : undefined,
            statusMessage:
                descriptionSource === "upstream"
                    ? readPublicErrorText(error.statusMessage)
                    : undefined,
            gtin: token(error.gtin, /^(?:[0-9]{8}|[0-9]{12,14})$/),
            attributeId: numericId(error.attributeId, 1),
            attributeName:
                descriptionSource === "upstream"
                    ? readPublicErrorText(error.attributeName)
                    : undefined,
            entryId: numericId(error.entryId),
            goodId: numericId(error.goodId, 1),
            source: token(error.source, /^[A-Za-z0-9_.$:[\]-]{1,128}$/),
            reason:
                descriptionSource === "upstream" &&
                error.reason === "DuplicateGtin"
                    ? "DuplicateGtin"
                    : undefined,
        };
        const fields = Object.entries(parsed).filter(
            ([, field]) => field !== undefined,
        );
        return fields.length
            ? [
                  {
                      ...Object.fromEntries(fields),
                      ...(descriptionSource ? { descriptionSource } : {}),
                  } as HonestSignDiagnosticError,
              ]
            : [];
    });
}

export function parseHonestSignResponseDiagnostics(
    value: unknown,
): HonestSignResponseDiagnostics | undefined {
    const input = record(value);
    if (!input) return undefined;
    const contentType = member(input.contentType, contentTypes);
    const bodyFormat = member(input.bodyFormat, bodyFormats);
    const extractionStatus = member(input.extractionStatus, extractionStatuses);
    const discardReason =
        input.discardReason === null
            ? null
            : member(input.discardReason, discardReasons);
    const bodyLengthChars = input.bodyLengthChars;
    if (
        !contentType ||
        !bodyFormat ||
        !extractionStatus ||
        discardReason === undefined ||
        typeof bodyLengthChars !== "number" ||
        !Number.isInteger(bodyLengthChars) ||
        bodyLengthChars < 0 ||
        bodyLengthChars > 10_485_760
    )
        return undefined;
    return {
        contentType,
        bodyFormat,
        bodyLengthChars,
        extractionStatus,
        discardReason,
    };
}

/** Read only the public diagnostic contract, never a provider response body. */
export function parseHonestSignErrorDiagnostics(
    value: unknown,
): HonestSignErrorDiagnostics {
    const input = record(value);
    if (!input) return {};
    const details = { ...input, ...record(input.details) };
    const result: HonestSignErrorDiagnostics = {};
    const correlationId = token(
        input.correlationId,
        /^[A-Za-z0-9_.:-]{1,128}$/,
    );
    const code = token(input.code, /^[A-Za-z0-9_.:-]{1,128}$/);
    const provider = member(details.provider, providers);
    const operation = token(details.operation, /^[A-Za-z0-9_./:-]{1,128}$/);
    const upstreamStatus =
        details.upstreamHttpStatus ??
        details.upstreamStatus ??
        details.upstreamStatusCode;
    const upstreamErrorCode = token(
        details.upstreamErrorCode,
        /^[A-Za-z0-9_.:-]{1,128}$/,
    );
    const upstreamErrorMessage = readPublicErrorText(
        details.upstreamErrorMessage,
    );
    const responseDiagnostics = parseHonestSignResponseDiagnostics(
        details.responseDiagnostics,
    );
    if (correlationId) result.correlationId = correlationId;
    if (code) result.code = code;
    if (provider) result.provider = provider;
    if (operation) result.operation = operation;
    if (
        typeof upstreamStatus === "number" &&
        Number.isInteger(upstreamStatus) &&
        upstreamStatus >= 100 &&
        upstreamStatus <= 599
    )
        result.upstreamStatus = upstreamStatus;
    if (upstreamErrorCode) result.upstreamErrorCode = upstreamErrorCode;
    if (upstreamErrorMessage)
        result.upstreamErrorMessage = upstreamErrorMessage;
    const providerStatus = readPublicErrorText(details.providerStatus, 128);
    const providerStatusId = numericId(details.providerStatusId);
    if (providerStatus) result.providerStatus = providerStatus;
    if (providerStatusId !== undefined)
        result.providerStatusId = providerStatusId;
    if (responseDiagnostics) result.responseDiagnostics = responseDiagnostics;
    const providerErrors = readDiagnosticErrors(details.providerErrors, true);
    const structuredErrors = providerErrors.length
        ? providerErrors
        : readDiagnosticErrors(details.errors);
    if (structuredErrors.length) {
        result.errors = structuredErrors;
    } else if (typeof input.status === "number") {
        // ASP.NET validation problems contain only public field errors in this object.
        const errors: NonNullable<HonestSignErrorDiagnostics["errors"]> = [];
        for (const [field, values] of Object.entries(
            record(details.errors) ?? {},
        ).slice(0, 10)) {
            const parameter = token(field, /^[A-Za-z0-9_.$:[\]-]{1,128}$/);
            if (!parameter || !Array.isArray(values)) continue;
            for (const value of values.slice(0, 10 - errors.length)) {
                const message = readPublicErrorText(value);
                if (message)
                    errors.push({
                        parameter,
                        message,
                        descriptionSource: "generic",
                    });
            }
            if (errors.length === 10) break;
        }
        if (errors.length) result.errors = errors;
    }
    return result;
}

export function getHttpErrorDiagnostics(
    error: unknown,
): HonestSignErrorDiagnostics {
    const input = record(error);
    return parseHonestSignErrorDiagnostics(input?.diagnostics ?? input);
}
