import { expect, test } from "./test-compat";
import {
    getHttpErrorDiagnostics,
    parseHonestSignErrorDiagnostics,
} from "../src/marking/lib/honest-sign/errorDiagnostics";

test("rich provider errors preserve exact response details instead of copying the legacy summary", () => {
    const rich = {
        code: "180500",
        message: "Карточка уже зарегистрирована.\r\nПроверьте код товара.",
        statusMessage: "Товар отклонён",
        parameter: "gtin",
        gtin: "05011846021161",
        attributeId: 23768,
        attributeName: "Код товара",
        entryId: 0,
        goodId: 42,
        source: "item.status_message",
        reason: "DuplicateGtin",
    };
    const diagnostics = parseHonestSignErrorDiagnostics({
        status: 400,
        upstreamHttpStatus: 200,
        providerStatus: "Rejected",
        providerStatusId: 0,
        providerErrors: Array.from({ length: 101 }, (_, entryId) => ({ ...rich, entryId })),
        details: { errors: [{ message: "Старая сводка", descriptionSource: "generic" }] },
    });
    expect(diagnostics).toMatchObject({ upstreamStatus: 200, providerStatus: "Rejected", providerStatusId: 0 });
    expect(diagnostics.errors).toHaveLength(100);
    expect(diagnostics.errors?.[0]).toEqual({
        ...rich, message: "Карточка уже зарегистрирована.\nПроверьте код товара.",
        descriptionSource: "upstream",
    });
    expect(getHttpErrorDiagnostics({ diagnostics })).toEqual(diagnostics);
});

test("legacy safe diagnostic lines remain visible when no rich provider errors are returned", () => {
    const legacy = { code: "6010", message: "Укажите параметр.", parameter: "gtin", descriptionSource: "documentation" };
    const diagnostics = parseHonestSignErrorDiagnostics({ providerErrors: [], details: { errors: [legacy] } });
    expect(diagnostics.errors).toEqual([legacy]);
});
