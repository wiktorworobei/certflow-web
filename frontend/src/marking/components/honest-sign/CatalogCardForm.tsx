import { useMarkingDeclaration } from '@marking/DeclarationContext';
import { captureMarkingScope, assertMarkingScope } from '@marking/lib/workspace-scope';
import { TnVedPicker } from '../../../TnVedPicker';
import { Okpd2Picker } from '../../../Okpd2Picker';
import { declarationTnVedCodes } from '../../../declarationTnVedCodes';
import { zodResolver } from "@hookform/resolvers/zod";
import { Autocomplete, createFilterOptions, TextField } from "@mui/material";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ChevronDown, Loader2, Save } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState, type Ref } from "react";
import { Controller, useForm } from "react-hook-form";
import type { FieldErrors, FieldPath } from "react-hook-form";
import { useTranslation } from "react-i18next";
import { CatalogAttributeGroups } from "@marking/components/honest-sign/CatalogAttributeGroups";
import { CatalogBrandLookup } from "@marking/components/honest-sign/CatalogBrandLookup";
import { CatalogErrorDetails } from "@marking/components/honest-sign/CatalogErrorDetails";
import { CatalogGtinCheck, useCatalogGtinLookup } from "@marking/components/honest-sign/CatalogGtinCheck";
import { CatalogGtinPicker } from "@marking/components/honest-sign/CatalogGtinPicker";
import { CatalogMediaFields } from "@marking/components/honest-sign/CatalogMediaFields";
import {
    CatalogPackagingFields,
    CatalogSetContentsFields,
    CatalogStructureFields,
} from "@marking/components/honest-sign/CatalogStructureFields";
import { FormField } from "@marking/components/honest-sign/ui/form-field";
import { Notice } from "@marking/components/honest-sign/ui/notice";
import { Button } from "@marking/components/ui/button";
import {
    Collapsible,
    CollapsibleContent,
    CollapsibleTrigger,
} from "@marking/components/ui/collapsible";
import { Input } from "@marking/components/ui/input";
import { Skeleton } from "@marking/components/ui/skeleton";
import {
    useCatalogAttributes,
    useCatalogCategories,
    useCatalogSubmissionHistorySession,
    catalogKeys,
} from "@marking/hooks/use-honest-sign-catalog";
import { catalogApiService } from "@marking/lib/honest-sign/catalogApiService";
import {
    buildCatalogCardRequest,
    catalogGtinError,
    generateSandboxCatalogGtin,
    catalogLayerCompletion,
    createCatalogFormSchema,
    emptyCatalogForm,
    isValidCatalogTnved,
    isCatalogFeedProcessing,
    catalogFormFromCard,
    catalogEditorValues,
    catalogSetDefaults,
    catalogFailureRecoveryNotice,
    isCatalogGtinPreflightConflict,
    hasCatalogFormChanges,
    catalogAttributeKey,
    catalogOkpd2FromDeclaration,
    isCatalogOkpd2Attribute,
    type CatalogFormValues,
} from "@marking/lib/honest-sign/catalogForm";
import {
    getHttpErrorCode,
    getHttpErrorStatus,
} from "@marking/lib/honest-sign/httpClient";

import type {
    CatalogCardRequest,
    CatalogCategory,
    CatalogSubmission,
    CatalogProductGroup,
    CatalogFeedStatus,
    CatalogAttribute,
    CatalogEditorState,
} from "@marking/lib/honest-sign/catalogTypes";

const emptyCatalogModel: CatalogAttribute[] = [];
const creationSteps = ["basics", "details", "submission"] as const;
const stepFields = [
    ["productGroupCode", "gtinMode", "composition", "tnved", "categoryId", "gtin", "name", "brand"],
    ["unit", "baseLevel", "baseMultiplier", "identifiers", "setGtins", "attributes"],
] satisfies FieldPath<CatalogFormValues>[][];
type ClassificationOption = { id: string; label: string };
const filterClassification = createFilterOptions<ClassificationOption>({
    stringify: ({ id, label }) => `${label} ${id}`,
    trim: true,
});

function CatalogClassificationSelect({
    id, value, options, placeholder, disabled, error, description, inputRef, onChange, onBlur,
}: {
    id: string;
    value: string;
    options: ClassificationOption[];
    placeholder: string;
    disabled: boolean;
    error: boolean;
    description?: string;
    inputRef: Ref<HTMLInputElement>;
    onChange: (value: string) => void;
    onBlur: () => void;
}) {
    const { t } = useTranslation();
    return (
        <Autocomplete
            id={id}
            size="small"
            fullWidth
            disablePortal
            openOnFocus
            autoHighlight
            options={options}
            value={options.find((option) => option.id === value) ?? null}
            disabled={disabled}
            getOptionKey={(option) => option.id}
            getOptionLabel={(option) => option.label}
            isOptionEqualToValue={(option, selected) => option.id === selected.id}
            filterOptions={filterClassification}
            noOptionsText={t("honestSign.catalog.noClassificationMatches")}
            openText={t("common.open")}
            closeText={t("common.close")}
            clearText={t("common.clear")}
            onChange={(_, option) => onChange(option?.id ?? "")}
            renderInput={(params) => (
                <TextField
                    {...params}
                    placeholder={placeholder}
                    error={error}
                    inputRef={inputRef}
                    onBlur={onBlur}
                    inputProps={{
                        ...params.inputProps,
                        "aria-describedby": description,
                    }}
                />
            )}
        />
    );
}

export function CatalogCardForm({
    companyId,
    productGroups = [],
    onSubmitted,
    initialCard,
    submissionId,
    readOnly = false,
    externalGoodId = 0,
    retryRejected = false,
    canResubmitForModeration = false,
    onDirtyChange,
    onBusyChange,
    onStage,
    resumeEditorState,
}: {
    companyId: string;
    categories?: CatalogCategory[];
    productGroups?: CatalogProductGroup[];
    onSubmitted: (submission: CatalogSubmission) => void;
    readOnly?: boolean;
    initialCard?: CatalogCardRequest;
    submissionId?: string;
    externalGoodId?: number;
    retryRejected?: boolean;
    canResubmitForModeration?: boolean;
    onDirtyChange?: (dirty: boolean) => void;
    onBusyChange?: (busy: boolean) => void;
    onStage?: (request: CatalogCardRequest) => void;
    resumeEditorState?: CatalogEditorState | null;
}) {
    const { t } = useTranslation();
    const declaration = useMarkingDeclaration();
    const declarationCodes = declarationTnVedCodes(declaration?.product.tnVed);
    const singleDeclarationCode = declarationCodes.length === 1 ? declarationCodes[0] : '';
    const idPrefix = submissionId ? `catalog-edit-${submissionId}` : "catalog";
    const [initialValues] = useState<CatalogFormValues>(() =>
        resumeEditorState
            ? catalogSetDefaults({ ...emptyCatalogForm, ...resumeEditorState.values, sendToModeration: false })
            : initialCard
              ? catalogFormFromCard(initialCard)
              : { ...emptyCatalogForm, name: declaration?.product.name ?? "", gtin: declaration?.product.gtin ?? "", tnved: singleDeclarationCode },
    );
    const [lookupTnved, setLookupTnved] = useState(() =>
        initialCard || resumeEditorState ? initialValues.tnved.trim() : "",
    );
    const [recoveryNotice, setRecoveryNotice] = useState("");
    const [submissionError, setSubmissionError] = useState<Error | null>(null);
    const [checkingReceipt, setCheckingReceipt] = useState(false);
    const [mediaOpened, setMediaOpened] = useState(() =>
        resumeEditorState?.step === 2 && Boolean(initialValues.photoUrl || initialValues.images.length),
    );
    const [gtinVisited, setGtinVisited] = useState(false);
    const [testGtin, setTestGtin] = useState(
        initialCard?.sandboxTestGtin ? initialCard.gtin.padStart(14, "0") : "",
    );
    const session = useCatalogSubmissionHistorySession(companyId, !readOnly);
    const [savedStep, setSavedStep] = useState<number>(resumeEditorState?.step ?? 0);
    const [step, setStep] = useState(savedStep);
    const wizard = !readOnly && (!submissionId || Boolean(resumeEditorState));
    const finalStep = !wizard || step === creationSteps.length - 1;
    const client = useQueryClient();
    const savedId = useRef(submissionId);
    const savedReceipt = useRef<CatalogSubmission | null>(null);
    const sendIntent = useRef(false);
    const validateModeration = useRef(false);
    const [sentRequest, setSentRequest] = useState<CatalogCardRequest | null>(
        null,
    );
    const inFlight = useRef(false);
    const [initialRequestId] = useState(() => crypto.randomUUID());
    const requestId = useRef(initialRequestId);
    const mutation = useMutation({
        retry: false,
        mutationFn: async ({
            request,
            send,
        }: {
            request: CatalogCardRequest;
            send: boolean;
        }) => {
            const scope = captureMarkingScope();
            const saved = await catalogApiService.saveDraft(
                { ...request, sendToModeration: false },
                savedId.current,
            );
            assertMarkingScope(scope);
            savedId.current = saved.id;
            savedReceipt.current = saved;
            return send
                ? catalogApiService.sendDraft(saved.id, saved.draftVersion, request.sendToModeration)
                : saved;
        },
        onSuccess: (receipt) => {
            if (submissionId || receipt.state !== "Accepted" || !receipt.feedId) return;
            const key = catalogKeys.status(companyId, receipt.id);
            client.setQueryData<CatalogFeedStatus>(key, (previous) =>
                previous?.feedId === receipt.feedId ? previous : {
                    submissionId: receipt.id,
                    submissionState: receipt.state,
                    feedId: receipt.feedId,
                    status: null,
                    receivedAtUtc: null,
                    updatedAtUtc: null,
                    errors: [],
                },
            );
        },
        onSettled: () => {
            const id = savedId.current;
            const prefix = catalogKeys.all(companyId);
            void client.invalidateQueries({
                queryKey: prefix,
                predicate: (query) =>
                    ["products", "submissions", "workflow-action", "generated-gtins"].includes(
                        String(query.queryKey[prefix.length]),
                    ),
            });
            if (id) {
                void client.invalidateQueries({
                    queryKey: catalogKeys.attempts(companyId, id),
                });
                void client.invalidateQueries({
                    queryKey: catalogKeys.status(companyId, id),
                }).then(() => client.invalidateQueries({
                    queryKey: catalogKeys.card(companyId, id),
                    refetchType: isCatalogFeedProcessing(
                        client.getQueryData<CatalogFeedStatus>(
                            catalogKeys.status(companyId, id),
                        ),
                    )
                        ? "none"
                        : "active",
                }));
            }
        },
    });
    const form = useForm<CatalogFormValues>({
        shouldUnregister: false,
        shouldFocusError: false,
        defaultValues: initialValues,
        resolver: (input, context, options) =>
            zodResolver(
                createCatalogFormSchema(model, (key) =>
                    t(`honestSign.catalog.${key}`),
                ),
            )({ ...catalogSetDefaults(input), sendToModeration: validateModeration.current }, context, options),
    });
    const values = form.watch();
    const gtin = values.gtin.trim();
    const existingGtin = values.gtinMode === "existing";
    const gtinError = existingGtin || gtin ? catalogGtinError(gtin) : null;
    const showGtinError = gtinError && (gtinVisited || values.gtin || form.formState.errors.gtin);
    const isSet = values.composition === "set";
    const categoryId = isSet ? 0 : Number(values.categoryId);
    const productGroupCode = values.productGroupCode
        ? Number(values.productGroupCode)
        : undefined;
    const tnved = values.tnved.trim();
    const printedCircuit = !isSet && productGroupCode === 28 && categoryId === 31182 &&
        ["8534001100", "8534001900", "8534009000"].includes(tnved);
    const attributes = useCatalogAttributes(
        companyId,
        categoryId,
        productGroupCode,
        isSet,
    );
    const model: CatalogAttribute[] = useMemo(() => {
        const fields = attributes.data ?? emptyCatalogModel;
        if (printedCircuit) return fields.map((field) => {
            if (!field.optionsFromClassifier || !isCatalogOkpd2Attribute(field)) return field;
            const options = field.options.filter(({ value, label }) =>
                [value, label].some((text) => /^26\.12\.10(?:\.000)?(?:\s|$)/u.test(text)));
            return options.length ? { ...field, options } : field;
        });
        if (!isSet || productGroupCode !== 28) return fields;
        // Set contents are represented by 16271 and set_gtins, not the board's product attributes.
        const setFields = fields.filter(({ id }) => [2478, 2504, 3959, 13933, 23768, 16271].includes(id));
        if (!setFields.some(({ id }) => id === 16271)) setFields.push({
            id: 16271, name: t("honestSign.catalog.setContents"), groupName: "",
            fieldType: "text", requirement: "o", isMultiple: false, multiplicityType: null,
            presetOnly: false, options: [], valueTypes: [], dependencies: [],
            isFirstLayer: false, isSecondLayer: true, hasUnsupportedDictionary: false,
        });
        return setFields;
    }, [attributes.data, isSet, printedCircuit, productGroupCode, t]);
    const baseline = useMemo(
        () => initialCard ? catalogFormFromCard(initialCard) : emptyCatalogForm,
        [initialCard],
    );
    const dirty =
        (wizard
            ? form.formState.isDirty || step !== savedStep
            : hasCatalogFormChanges(values, baseline, model)) ||
        mutation.isPending ||
        checkingReceipt ||
        form.formState.isSubmitting;
    const busy =
        mutation.isPending || checkingReceipt || form.formState.isSubmitting;
    useEffect(() => {
        onDirtyChange?.(dirty);
    }, [dirty, onDirtyChange]);
    useEffect(() => {
        onBusyChange?.(busy);
        return () => onBusyChange?.(false);
    }, [busy, onBusyChange]);
    const validTnved = isValidCatalogTnved(tnved);
    const lookupConfirmed = Boolean(
        productGroupCode && validTnved && lookupTnved === tnved,
    );
    const matchingCategories = useCatalogCategories(
        companyId,
        isSet ? "" : lookupTnved,
        productGroupCode,
    );
    const availableCategories = lookupConfirmed
        ? (matchingCategories.data ?? [])
        : [];
    const groupOptions = useMemo(() => productGroups.map(({ code, name }) => ({
        id: String(code), label: name,
    })), [productGroups]);
    const categoryOptions = useMemo(() => {
        const options = (lookupConfirmed ? matchingCategories.data ?? [] : []).map(({ id, name, isActive }) => ({
            id: String(id),
            label: `${name} · ${id}${isActive ? "" : ` · ${t("honestSign.catalog.categoryInactive")}`}`,
        }));
        const selected = String(categoryId);
        if (categoryId > 0 && !options.some((option) => option.id === selected)) {
            options.unshift({ id: selected, label: t("honestSign.catalog.currentCategory", { id: categoryId }) });
        }
        return options;
    }, [categoryId, lookupConfirmed, matchingCategories.data, t]);
    const completion = catalogLayerCompletion(model, values);
    const locked = readOnly || sentRequest !== null;
    const identityLocked = externalGoodId > 0;
    const isNewCard = !retryRejected && !identityLocked;
    const gtinLookup = useCatalogGtinLookup({
        companyId,
        gtin,
        submissionId: savedId.current,
        enabled: existingGtin && !locked && !gtinError,
        automatic: isNewCard,
    });
    const duplicateGtin = isNewCard && gtinLookup.result?.state === "Found";
    const declarationOkpd2 = initialCard ? "" : declaration?.product.okpd2?.trim();
    const matchesDeclarationCode = !declarationCodes.length || declarationCodes.includes(tnved);
    const importedOkpd2 = useRef(false);
    const { getValues, setValue } = form;
    const importDeclarationOkpd2 = useCallback(() => {
        if (locked || importedOkpd2.current || !declarationOkpd2 || !matchesDeclarationCode) return;
        const candidates = model.filter(isCatalogOkpd2Attribute)
            .sort((a, b) => Number(a.id === 13936) - Number(b.id === 13936));
        if (candidates.some(({ id }) => getValues(`attributes.${catalogAttributeKey(id)}`)
            ?.some((entry) => entry.value?.trim()))) {
            importedOkpd2.current = true;
            return;
        }
        for (const attribute of candidates) {
            if (printedCircuit && attribute.optionsFromClassifier &&
                !attribute.options.some(({ value }) => value === declarationOkpd2)) continue;
            const value = catalogOkpd2FromDeclaration(attribute, declarationOkpd2);
            if (!value) continue;
            importedOkpd2.current = true;
            setValue(`attributes.${catalogAttributeKey(attribute.id)}`, [{ value, valueType: "" }], { shouldDirty: true });
            break;
        }
    }, [declarationOkpd2, getValues, locked, matchesDeclarationCode, model, printedCircuit, setValue]);
    useEffect(importDeclarationOkpd2, [importDeclarationOkpd2]);
    const resetAttributes = () => {
        importedOkpd2.current = false;
        setValue("attributes", {}, { shouldDirty: true });
    };
    const resetCategory = () => {
        setValue("categoryId", "", { shouldDirty: true });
        resetAttributes();
        setLookupTnved("");
    };
    const selectTnved = (code: string) => {
        if (code === getValues("tnved").trim()) return;
        resetCategory();
        setValue("tnved", code, { shouldDirty: true, shouldValidate: true });
    };
    const lookupCategories = () => {
        if (
            isSet ||
            !productGroupCode ||
            !validTnved ||
            locked ||
            matchingCategories.isFetching
        )
            return;
        if (lookupTnved === tnved) void matchingCategories.refetch();
        else setLookupTnved(tnved);
    };
    const modelReady = Boolean(productGroupCode && (isSet || categoryId)) &&
        (isSet || (!matchingCategories.isFetching && !matchingCategories.isError)) &&
        attributes.isSuccess && !attributes.isFetching;
    const submit = async (request: CatalogCardRequest, send = false) => {
        const scope = captureMarkingScope();
        if (inFlight.current || readOnly) return;
        if (testGtin && request.gtin === testGtin) request = { ...request, sandboxTestGtin: true };
        if (onStage && !request.editorState) {
            if (duplicateGtin || gtinLookup.isWaiting) return;
            onStage(request);
            onDirtyChange?.(false);
            return;
        }
        inFlight.current = true;
        const wasNew = !savedId.current;
        sendIntent.current = send;
        setSentRequest(request);
        savedReceipt.current = null;
        setRecoveryNotice("");
        setSubmissionError(null);
        try {
            const receipt = await mutation.mutateAsync({ request, send });
            if (send || request.editorState) {
                form.reset(form.getValues());
                setSavedStep(step);
            }
            onSubmitted(receipt);
            requestId.current = crypto.randomUUID();
            setSentRequest(submissionId ? null : request);
        } catch (error) {
            assertMarkingScope(scope);
            const status = getHttpErrorStatus(error);
            const code = getHttpErrorCode(error);
            if (code === "error.honest_sign_catalog_request_payload_conflict") {
                // This key belongs to another payload. Keep it locked until the user
                // inspects that request; generating a key here could duplicate it.
                setRecoveryNotice(
                    catalogFailureRecoveryNotice(status, code, undefined),
                );
                setSubmissionError(
                    error instanceof Error
                        ? error
                        : new Error(t("honestSign.catalog.requestFailed")),
                );
                return;
            }
            setCheckingReceipt(true);
            let receiptState: string | null | undefined;
            let recovered: CatalogSubmission | null = null;
            try {
                const receipt = savedId.current
                    ? await catalogApiService.status(savedId.current)
                    : await catalogApiService.findSubmission(request.requestId);
                receiptState = receipt
                    ? "submissionState" in receipt
                        ? receipt.submissionState
                        : receipt.state
                    : null;
                const saved = savedReceipt.current as CatalogSubmission | null;
                if (receipt && "submissionState" in receipt)
                    client.setQueryData(
                        catalogKeys.status(companyId, receipt.submissionId),
                        receipt,
                    );
                recovered = receipt
                    ? "submissionState" in receipt
                        ? saved && {
                              ...saved,
                              state: receipt.submissionState,
                              feedId: receipt.feedId,
                              sendToModeration: send && request.sendToModeration,
                          }
                        : receipt
                    : null;
            } catch {
                // A concurrent call may already own this UUID. Failed reads cannot
                // authorize another payload, including preflight GTIN conflicts.
            }
            const recoveredNewDraft = Boolean(request.editorState && wasNew && recovered?.state === "Draft");
            if (recovered && (recoveredNewDraft ||
                ["Accepted", "Sending", "Unknown"].includes(recovered.state) ||
                (send && recovered.state === "Rejected"))) {
                // A new draft can be recovered by its creation request ID. A PUT needs its own replay.
                savedId.current = recovered.id;
                if (send || recoveredNewDraft) {
                    form.reset(form.getValues());
                    setSavedStep(step);
                }
                onSubmitted(recovered);
                requestId.current = crypto.randomUUID();
                setSentRequest(submissionId ? null : request);
                return;
            }
            const outcome = catalogFailureRecoveryNotice(
                status,
                code,
                receiptState,
            );
            const uncertainDraftUpdate = request.editorState && !wasNew &&
                receiptState === "Draft" && (status === null || status === 408 || status >= 500);
            const notice = uncertainDraftUpdate ? "unknownAfterError" : outcome;
            setSubmissionError(
                error instanceof Error
                    ? error
                    : new Error(t("honestSign.catalog.requestFailed")),
            );
            if (notice === "editableAfterError") {
                requestId.current = crypto.randomUUID();
                setSentRequest(null);
            }
            setRecoveryNotice(notice);
        } finally {
            setCheckingReceipt(false);
            inFlight.current = false;
        }
    };
    const sendCurrent = async (sendToModeration = canResubmitForModeration) => {
        if (!modelReady || gtinError || duplicateGtin || gtinLookup.isWaiting || inFlight.current) return;
        validateModeration.current = sendToModeration;
        try {
            await form.handleSubmit(
                (v) => submit(buildCatalogCardRequest(v, model, requestId.current), true),
                focusInvalid,
            )();
        } finally {
            validateModeration.current = false;
        }
    };
    function focusError() {
        // Wait for optional groups with validation errors to open before moving focus.
        requestAnimationFrame(() => {
            const root = document.getElementById(`${idPrefix}-form`);
            const invalid = Array.from(root?.querySelectorAll<HTMLElement>(
                '[aria-invalid="true"]:not(:disabled)',
            ) ?? []).find(
                (element) => element.getClientRects().length > 0,
            );
            invalid?.focus();
            invalid?.scrollIntoView({ block: "nearest" });
        });
    }
    function focusInvalid(errors: FieldErrors<CatalogFormValues>) {
        if (wizard) {
            const target = stepFields.findIndex((fields) => fields.some((field) => errors[field]));
            setStep(target < 0 ? creationSteps.length - 1 : target);
        }
        focusError();
    }
    const moveStep = (next: number) => {
        setStep(next);
        requestAnimationFrame(() => document.getElementById(`${idPrefix}-step-${next}`)?.focus());
    };
    const nextStep = async () => {
        if (finalStep || busy || locked || (step === 1 && !modelReady)) return;
        // The set has no media step. Validate all registered rows so nested GTIN errors stay on their inputs.
        const valid = isSet && step === 1 ? await form.trigger() : await form.trigger(stepFields[step]);
        if (step === 0 && !productGroupCode) {
            form.setError("productGroupCode", { message: t("honestSign.catalog.required") });
            focusError();
        } else if (!valid) {
            focusError();
        } else {
            moveStep(step + 1);
        }
    };
    const saveDraft = form.handleSubmit(
        (v) => (modelReady || sentRequest) && submit(
            sentRequest ?? buildCatalogCardRequest(v, model, requestId.current),
        ),
        focusInvalid,
    );
    const saveWizardProgress = () => {
        const values = catalogSetDefaults(structuredClone(form.getValues()));
        const productGroupCode = Number(values.productGroupCode);
        const categoryId = Number(values.categoryId);
        const gtin = values.gtin.trim();
        void submit({
            requestId: requestId.current,
            categoryId: Number.isSafeInteger(categoryId) && categoryId > 0 ? categoryId : 0,
            productGroupCode: Number.isSafeInteger(productGroupCode) && productGroupCode > 0 ? productGroupCode : null,
            gtin: gtin && !catalogGtinError(gtin) ? gtin.padStart(14, "0") : "",
            name: values.name.trim().slice(0, 1000),
            brand: values.brand.trim().slice(0, 255),
            tnved: values.tnved.trim().slice(0, 10),
            attributes: [],
            photoUrl: null,
            sendToModeration: false,
            editorState: { version: 1, step: step as CatalogEditorState["step"], values: catalogEditorValues(values) },
        });
    };
    const mediaOpen =
        mediaOpened ||
        Boolean(form.formState.errors.photoUrl || form.formState.errors.images);
    const coreFields = ["tnved", "gtin", "name", "brand"] as const;
    const coreFieldErrors = {
        tnved: form.formState.errors.tnved?.message,
        gtin: showGtinError
            ? t(`honestSign.catalog.${gtinError}`)
            : duplicateGtin ? t("honestSign.catalog.gtinCheck.alreadyRegistered") : undefined,
        name: form.formState.errors.name?.message,
        brand: form.formState.errors.brand?.message,
    };
    const gtinPreflightConflict = isCatalogGtinPreflightConflict(
        getHttpErrorStatus(submissionError),
        getHttpErrorCode(submissionError),
    );
    const sendDisabled = !modelReady || Boolean(gtinError) || duplicateGtin || gtinLookup.isWaiting ||
        form.formState.isSubmitting || mutation.isPending;
    const basics = (
        <div hidden={wizard && step !== 0} className="space-y-6">
            {declaration && !initialCard && <Notice>
                <p>Декларация {declaration.reference}: {declaration.registrationNumber || 'регистрационный номер не указан'}.</p>
                <Button type="button" variant="outline" disabled={locked} onClick={() => {
                    form.setValue('name', declaration.product.name, { shouldDirty: true });
                    const changedTnved = singleDeclarationCode && singleDeclarationCode !== tnved;
                    if (changedTnved) selectTnved(singleDeclarationCode);
                    else {
                        importedOkpd2.current = false;
                        importDeclarationOkpd2();
                    }
                    if (declaration.product.gtin) form.setValue('gtin', declaration.product.gtin, { shouldDirty: true });
                    const permit = model.find(attribute => attribute.id === 23557);
                    if (!changedTnved && permit && declaration.registrationNumber && declaration.adoptedAt) form.setValue(`attributes.attr_${permit.id}`, [{ value: `${declaration.registrationNumber}:::${declaration.adoptedAt}`, valueType: '' }], { shouldDirty: true });
                }}>Подставить данные декларации</Button>
                {declarationCodes.length > 1 && <p className="break-words">Коды ТН ВЭД в декларации — {declarationCodes.join(', ')}. Укажите один код для этой карточки.</p>}
            </Notice>}
            {!initialCard && (
                <>
                    <Notice>{t("honestSign.catalog.scopeNotice")}</Notice>
                    {!isSet && <p className="text-sm text-muted-foreground">
                        {t("honestSign.catalog.modelHint")}
                    </p>}
                </>
            )}
            <FormField
                label={`${t("honestSign.catalog.productGroup")} *`}
                htmlFor={`${idPrefix}-productGroup`}
            >
                <Controller
                    control={form.control}
                    name="productGroupCode"
                    render={({ field, fieldState }) => (
                        <CatalogClassificationSelect
                            id={`${idPrefix}-productGroup`}
                            value={field.value}
                            options={groupOptions}
                            placeholder={t("honestSign.catalog.searchProductGroup")}
                            disabled={locked}
                            error={Boolean(fieldState.error)}
                            inputRef={field.ref}
                            onBlur={field.onBlur}
                            onChange={(value) => {
                                if (value === field.value) return;
                                field.onChange(value);
                                resetCategory();
                            }}
                        />
                    )}
                />
                {form.formState.errors.productGroupCode?.message && (
                    <p role="alert" className="text-xs text-destructive">
                        {form.formState.errors.productGroupCode.message}
                    </p>
                )}
            </FormField>
            <CatalogStructureFields
                form={form}
                values={values}
                disabled={locked}
                identityLocked={identityLocked}
                idPrefix={idPrefix}
            />
            <fieldset
                className="grid min-w-0 gap-4 md:grid-cols-2"
                disabled={locked}
            >
                <legend className={wizard ? "sr-only" : "mb-3 text-sm font-semibold"}>
                    {t("honestSign.catalog.createStage")}
                </legend>
                {coreFields.map((field) => (
                    <FormField
                        key={field}
                        label={`${t(`honestSign.catalog.${field}`)}${field === "gtin" && values.gtinMode !== "existing" ? "" : " *"}`}
                        htmlFor={`${idPrefix}-${field}`}
                    >
                        <Input
                            id={`${idPrefix}-${field}`}
                            {...form.register(
                                field,
                                field === "tnved"
                                    ? { onChange: resetCategory }
                                    : undefined,
                            )}
                            autoComplete="off"
                            inputMode={
                                field === "gtin" || field === "tnved"
                                    ? "numeric"
                                    : undefined
                            }
                            maxLength={
                                field === "gtin"
                                    ? undefined
                                    : field === "tnved"
                                      ? 10
                                      : field === "name"
                                        ? 1000
                                        : field === "brand"
                                          ? 255
                                          : 2048
                            }
                            type="text"
                            readOnly={identityLocked && field === "gtin"}
                            onFocus={field === "gtin" ? () => setGtinVisited(true) : undefined}
                            disabled={
                                field === "gtin" &&
                                values.gtinMode !== "existing" &&
                                !values.gtin
                            }
                            placeholder={
                                field === "gtin" &&
                                values.gtinMode !== "existing"
                                    ? t("honestSign.catalog.pendingGtin")
                                    : undefined
                            }
                            onKeyDown={(event) => {
                                if (
                                    field === "tnved" &&
                                    event.key === "Enter"
                                ) {
                                    event.preventDefault();
                                    lookupCategories();
                                }
                            }}
                            aria-required={field === "gtin" ? existingGtin : undefined}
                            aria-invalid={Boolean(coreFieldErrors[field])}
                            aria-describedby={`${idPrefix}-${field}-help`}
                        />
                        <div
                            id={`${idPrefix}-${field}-help`}
                            className="text-xs"
                        >
                            {coreFieldErrors[field] ? (
                                <p role="alert" className="text-destructive">
                                    {coreFieldErrors[field]}
                                </p>
                            ) : field === "gtin" && existingGtin && gtin ? (
                                <p role="status" className="text-muted-foreground">
                                    {t("honestSign.catalog.gtinValid")}
                                </p>
                            ) : (
                                ["gtin", "tnved", "brand"].includes(field) && (
                                    <p className="text-muted-foreground">
                                        {t(isSet && field === "tnved"
                                            ? "honestSign.catalog.setTnvedHelp"
                                            : `honestSign.catalog.${field}Help`)}
                                    </p>
                                )
                            )}
                        </div>
                        {field === "gtin" && values.gtinMode === "existing" && (
                            <CatalogGtinCheck
                                lookup={gtinLookup}
                                confirmedDuplicate={duplicateGtin}
                            />
                        )}
                        {field === "gtin" &&
                            values.gtinMode === "existing" &&
                            !identityLocked && (
                                <CatalogGtinPicker
                                    companyId={companyId}
                                    disabled={locked}
                                    onSelected={(gtin) =>
                                        form.setValue("gtin", gtin, {
                                            shouldDirty: true,
                                            shouldValidate: true,
                                        })
                                    }
                                />
                            )}
                        {field === "gtin" && existingGtin && !identityLocked &&
                            session.data?.isNationalCatalogSandbox && productGroupCode &&
                            ![3, 12, 16].includes(productGroupCode) && (
                                <div className="flex flex-wrap gap-2">
                                    {(["046", "066"] as const).map((prefix) => (
                                        <Button key={prefix} type="button" variant="outline" size="sm" disabled={locked}
                                            onClick={() => {
                                                const generated = generateSandboxCatalogGtin(prefix);
                                                setTestGtin(generated.padStart(14, "0"));
                                                form.setValue("gtin", generated, { shouldDirty: true, shouldValidate: true });
                                            }}>
                                            {t("honestSign.catalog.testGtin", { prefix })}
                                        </Button>
                                    ))}
                                </div>
                            )}
                        {field === "gtin" && testGtin && gtin.padStart(14, "0") === testGtin && (
                            <p className="text-xs text-muted-foreground">{t("honestSign.catalog.testGtinHelp")}</p>
                        )}
                        {field === "brand" && (
                            <CatalogBrandLookup
                                companyId={companyId}
                                idPrefix={idPrefix}
                                value={values.brand}
                                disabled={locked}
                                onSelected={(brand) =>
                                    form.setValue("brand", brand, {
                                        shouldDirty: true,
                                        shouldValidate: true,
                                    })
                                }
                            />
                        )}
                        {field === "tnved" && (
                            <TnVedPicker
                                firmId={companyId}
                                value={values.tnved}
                                productName={values.name}
                                disabled={locked}
                                onSelect={(node) => {
                                    if (node.code) selectTnved(node.code);
                                }}
                            />
                        )}
                        {field === "tnved" && !isSet && (
                            <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                disabled={
                                    locked ||
                                    !productGroupCode ||
                                    !validTnved ||
                                    matchingCategories.isFetching
                                }
                                onClick={lookupCategories}
                            >
                                {t("honestSign.catalog.findCategories")}
                            </Button>
                        )}
                    </FormField>
                ))}
                {!isSet && <FormField
                    label={`${t("honestSign.catalog.category")} *`}
                    htmlFor={`${idPrefix}-category`}
                    className="md:col-span-2"
                >
                    <Controller
                        control={form.control}
                        name="categoryId"
                        render={({ field, fieldState }) => (
                            <CatalogClassificationSelect
                                key={`${productGroupCode}:${lookupTnved}`}
                                id={`${idPrefix}-category`}
                                value={field.value}
                                options={categoryOptions}
                                placeholder={t("honestSign.catalog.searchCategory")}
                                description={`${idPrefix}-category-help ${idPrefix}-category-error`}
                                disabled={
                                    locked ||
                                    !lookupConfirmed ||
                                    !availableCategories.length ||
                                    matchingCategories.isFetching ||
                                    matchingCategories.isError
                                }
                                error={Boolean(fieldState.error)}
                                inputRef={field.ref}
                                onBlur={field.onBlur}
                                onChange={(value) => {
                                    if (value === field.value) return;
                                    field.onChange(value);
                                    resetAttributes();
                                }}
                            />
                        )}
                    />
                    <div
                        id={`${idPrefix}-category-help`}
                        className="text-xs text-muted-foreground"
                        aria-live="polite"
                    >
                        {!validTnved ? (
                            t("honestSign.catalog.enterTnvedFirst")
                        ) : !lookupConfirmed ? (
                            t("honestSign.catalog.confirmTnved")
                        ) : matchingCategories.isFetching ? (
                            t("honestSign.catalog.loadingCategories")
                        ) : matchingCategories.isError ? (
                            <>
                                <p role="alert" className="text-destructive">
                                    {matchingCategories.error.message}
                                </p>
                                <Button
                                    type="button"
                                    variant="outline"
                                    size="sm"
                                    disabled={locked}
                                    onClick={() =>
                                        void matchingCategories.refetch()
                                    }
                                >
                                    {t("honestSign.catalog.retry")}
                                </Button>
                            </>
                        ) : !availableCategories.length ? (
                            t("honestSign.catalog.noMatchingCategories")
                        ) : (
                            t("honestSign.catalog.categoriesMatchTnved")
                        )}
                    </div>
                    <p
                        id={`${idPrefix}-category-error`}
                        className="text-xs text-destructive"
                        role="alert"
                    >
                        {form.formState.errors.categoryId?.message}
                    </p>
                </FormField>}
            </fieldset>
        </div>
    );
    const details = (
        <div hidden={wizard && step !== 1} className="space-y-6">
            {!isSet && (!wizard || step === 1) && <CatalogPackagingFields
                form={form}
                values={values}
                disabled={locked}
                idPrefix={idPrefix}
            />}
            {(isSet || categoryId > 0) && (
                <section
                    className={wizard ? "space-y-4" : "space-y-4 border-t pt-4"}
                    aria-label={t("honestSign.catalog.characteristics")}
                >
                    {!isSet && <div>
                        <h3 className={wizard ? "sr-only" : "font-semibold"}>
                            {t("honestSign.catalog.detailsStage")}
                        </h3>
                        {!canResubmitForModeration && (
                            <p className="text-sm text-muted-foreground">
                                {t(wizard
                                    ? "honestSign.catalog.wizard.detailsHelp"
                                    : "honestSign.catalog.draftDetailsHelp")}
                            </p>
                        )}
                    </div>}
                    {attributes.isError && (
                        <Notice variant="error" role="alert">
                            <p>{isSet && getHttpErrorCode(attributes.error) === "error.honest_sign_catalog_card_invalid"
                                ? t("honestSign.catalog.setModelUnavailable")
                                : attributes.error.message}</p>
                            <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                className="mt-2"
                                onClick={() => void attributes.refetch()}
                            >
                                {t("honestSign.catalog.retry")}
                            </Button>
                        </Notice>
                    )}
                    {attributes.isPending && <Skeleton className="h-32 w-full" />}
                    {(attributes.data || (isSet && productGroupCode === 28 && attributes.isError)) && (
                        <>
                            {!isSet && <div
                                className="flex flex-wrap gap-x-6 gap-y-2 text-sm text-muted-foreground"
                                aria-live="polite"
                            >
                                <p>
                                    {t(
                                        "honestSign.catalog.firstLayerCompletion",
                                        completion.first,
                                    )}
                                </p>
                                <p>
                                    {t(
                                        "honestSign.catalog.secondLayerCompletion",
                                        completion.second,
                                    )}
                                </p>
                            </div>}
                            {printedCircuit && <Notice>
                                {t("honestSign.catalog.printedCircuitOkpd2", { tnved })}
                            </Notice>}
                            {!isSet && !model.some(isCatalogOkpd2Attribute) && !locked && (
                                <Notice>
                                    <p>{t("honestSign.catalog.okpd2ReferenceOnly")}</p>
                                    <Okpd2Picker
                                        localCatalog
                                        firmId={companyId}
                                        value={declarationOkpd2 ?? ""}
                                        productName={values.name}
                                    />
                                </Notice>
                            )}
                            <CatalogAttributeGroups
                                key={categoryId}
                                companyId={companyId}
                                model={model}
                                values={values}
                                form={form}
                                disabled={locked}
                                idPrefix={idPrefix}
                            />
                            {isSet && <CatalogSetContentsFields
                                form={form}
                                values={values}
                                disabled={locked}
                                idPrefix={idPrefix}
                            />}
                        </>
                    )}
                </section>
            )}
        </div>
    );
    const media = (
        <div hidden={!finalStep}>
            <Collapsible
                open={mediaOpen}
                onOpenChange={setMediaOpened}
                className="border-y"
            >
                <CollapsibleTrigger className="flex w-full items-center justify-between gap-3 rounded-sm py-4 text-left text-sm font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring">
                    <span>
                        {t("honestSign.catalog.mediaGroup")}
                        {values.photoUrl.trim() || values.images.length
                            ? ` · ${t("honestSign.catalog.mediaAdded")}`
                            : ""}
                    </span>
                    <ChevronDown
                        aria-hidden="true"
                        className={`size-4 shrink-0 transition-transform motion-reduce:transition-none ${mediaOpen ? "rotate-180" : ""}`}
                    />
                </CollapsibleTrigger>
                <CollapsibleContent
                    forceMount
                    hidden={!mediaOpen}
                    className="pb-4"
                >
                    <FormField
                        label={t("honestSign.catalog.photoUrl")}
                        htmlFor={`${idPrefix}-photoUrl`}
                    >
                        <Input
                            id={`${idPrefix}-photoUrl`}
                            {...form.register("photoUrl")}
                            type="url"
                            maxLength={2048}
                            autoComplete="off"
                            disabled={locked || !values.gtin}
                            aria-invalid={Boolean(
                                form.formState.errors.photoUrl,
                            )}
                            aria-describedby={`${idPrefix}-photoUrl-help`}
                        />
                        <p
                            id={`${idPrefix}-photoUrl-help`}
                            className={`text-xs ${form.formState.errors.photoUrl ? "text-destructive" : "text-muted-foreground"}`}
                            role={
                                form.formState.errors.photoUrl
                                    ? "alert"
                                    : undefined
                            }
                        >
                            {form.formState.errors.photoUrl?.message ||
                                t("honestSign.catalog.photoUrlHelp")}
                        </p>
                    </FormField>
                    <CatalogMediaFields
                        form={form}
                        values={values}
                        disabled={locked}
                        idPrefix={idPrefix}
                    />
                </CollapsibleContent>
            </Collapsible>
        </div>
    );
    return (
        <form
            id={`${idPrefix}-form`}
            className="space-y-6"
            aria-busy={busy}
            noValidate
            onSubmit={(event) => {
                if (!wizard) {
                    void saveDraft(event);
                    return;
                }
                event.preventDefault();
                if (!finalStep) void nextStep();
            }}
        >
            {wizard && (
                <nav aria-label={t("honestSign.catalog.wizard.label")}>
                    <ol className="grid grid-cols-3 gap-2">
                        {creationSteps.map((key, index) => (
                            <li key={key}>
                                <span
                                    id={`${idPrefix}-step-${index}`}
                                    tabIndex={index === step ? -1 : undefined}
                                    aria-current={index === step ? "step" : undefined}
                                    className={`flex h-full items-center gap-2 rounded-lg border px-2 py-2 text-xs sm:px-3 sm:text-sm ${index === step ? "border-primary bg-primary/10 font-semibold text-foreground" : "text-muted-foreground"}`}
                                >
                                    <span aria-hidden="true" className="font-semibold">{index + 1}</span>
                                    {t(isSet && index === 1 ? "honestSign.catalog.setContents"
                                        : isSet && index === 2 ? "honestSign.catalog.setReview"
                                        : `honestSign.catalog.wizard.${key}`)}
                                </span>
                            </li>
                        ))}
                    </ol>
                </nav>
            )}
            {basics}
            {details}
            {!isSet && media}
            {isSet && wizard && finalStep && (
                <section className="space-y-2 rounded-md border p-4 text-sm">
                    <h3 className="break-words font-semibold">{values.name}</h3>
                    <p>{values.brand} · {values.tnved}{gtin && ` · GTIN ${gtin}`}</p>
                    <p className="break-words">{values.attributes.attr_16271?.[0]?.value}</p>
                    {values.setGtins.map((item, index) => (
                        <p key={index} className="font-mono">{item.gtin} × {item.quantity}</p>
                    ))}
                </section>
            )}
            <div className="space-y-3 border-t pt-4">
                {finalStep && (
                    <p className="text-sm text-muted-foreground">
                        {t(canResubmitForModeration
                            ? "honestSign.catalog.workflow.correctionSubmissionNotice"
                            : "honestSign.catalog.publicationNotice")}
                    </p>
                )}
                {submissionError && (
                    <Notice
                        variant={gtinPreflightConflict ? "warning" : "error"}
                        role={gtinPreflightConflict ? "status" : "alert"}
                    >
                        <p>{submissionError.message}</p>
                        <CatalogErrorDetails error={submissionError} />
                    </Notice>
                )}
                {recoveryNotice && (
                    <Notice>
                        {t(`honestSign.catalog.workflow.${recoveryNotice}`)}
                    </Notice>
                )}
                {busy && (
                    <p
                        className="flex items-center gap-2 text-sm"
                        role="status"
                    >
                        <Loader2
                            className="size-4 animate-spin motion-reduce:animate-none"
                            aria-hidden="true"
                        />
                        {t(
                            checkingReceipt
                                ? "honestSign.catalog.workflow.checkingSubmission"
                                : sendIntent.current
                                  ? "honestSign.catalog.sendingDraft"
                                  : "honestSign.catalog.savingDraft",
                        )}
                    </p>
                )}
                <div className="flex flex-wrap gap-3">
                    {wizard && step > 0 && (
                        <Button type="button" variant="outline" disabled={busy} onClick={() => moveStep(step - 1)}>
                            {t("common.back")}
                        </Button>
                    )}
                    {!finalStep && !locked && (
                        <Button type="button" disabled={busy || (step === 1 && !modelReady)} onClick={() => void nextStep()}>
                            {t("common.next")}
                        </Button>
                    )}
                    {wizard && !locked && (
                        <Button type="button" variant="outline" disabled={busy} onClick={saveWizardProgress}>
                            <Save className="size-4" aria-hidden="true" />
                            {t("honestSign.catalog.createDraft")}
                        </Button>
                    )}
                    {!locked && (!wizard || (onStage && finalStep)) && (
                        <Button
                            type="button"
                            variant="outline"
                            onClick={() => void saveDraft()}
                            disabled={
                                !modelReady ||
                                Boolean(gtinError) ||
                                Boolean(onStage && (duplicateGtin || gtinLookup.isWaiting)) ||
                                form.formState.isSubmitting
                            }
                        >
                            {form.formState.isSubmitting ? (
                                <Loader2
                                    className="size-4 animate-spin motion-reduce:animate-none"
                                    aria-hidden="true"
                                />
                            ) : (
                                <Save className="size-4" aria-hidden="true" />
                            )}
                            {onStage ? 'Добавить в пакет' : t("honestSign.catalog.createDraft")}
                        </Button>
                    )}
                    {finalStep && !locked && !onStage && (
                        <Button
                            type="button"
                            onClick={() => void sendCurrent()}
                            disabled={sendDisabled}
                        >
                            {t(
                                canResubmitForModeration
                                    ? "honestSign.catalog.workflow.sendCorrectionToModeration"
                                    : retryRejected
                                      ? "honestSign.catalog.attempts.resend"
                                      : externalGoodId > 0
                                        ? "honestSign.catalog.updateExternalDraft"
                                        : "honestSign.catalog.sendSavedDraft",
                            )}
                        </Button>
                    )}
                    {finalStep && !locked && !onStage && !identityLocked && (
                        <Button
                            type="button"
                            variant="outline"
                            disabled={sendDisabled}
                            onClick={() => void sendCurrent(true)}
                        >
                            {t("honestSign.catalog.products.moderate")}
                        </Button>
                    )}
                    {sentRequest && mutation.isError && !readOnly && (
                        <Button
                            type="button"
                            disabled={busy}
                            onClick={() => void submit(sentRequest, sendIntent.current)}
                        >
                            {t("honestSign.catalog.retrySameRequest")}
                        </Button>
                    )}
                    {locked && !readOnly && !submissionId && (
                        <Button
                            type="button"
                            variant="outline"
                            disabled={busy}
                            onClick={() => {
                                form.reset(emptyCatalogForm);
                                importedOkpd2.current = false;
                                setLookupTnved("");
                                setStep(0);
                                setSavedStep(0);
                                setSentRequest(null);
                                requestId.current = crypto.randomUUID();
                                mutation.reset();
                                savedId.current = undefined;
                                setRecoveryNotice("");
                                setSubmissionError(null);
                                savedReceipt.current = null;
                            }}
                        >
                            {t("honestSign.catalog.newCard")}
                        </Button>
                    )}
                </div>
            </div>
        </form>
    );
}
