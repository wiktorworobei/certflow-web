import { expect, test } from "./test-compat";
import {
    catalogFeedMessageLines,
    catalogFeedMessageSuggestsLookup,
} from "../src/marking/lib/honest-sign/catalogFeedMessages";
import type { CatalogFeedMessage } from "../src/marking/lib/honest-sign/catalogTypes";

const translate = (key: string) => key;

function providerMessage(message: string, code: string | null = null): CatalogFeedMessage {
    return { message, code, gtin: "05011846021161", attributeId: null };
}

test("known National Catalog errors get readable reasons without using generic codes alone", () => {
    const gs1 = providerMessage(
        "Ошибка валидации GTIN. Validation error: [gtin => У компании нет активных GCP/GLN]",
        "100500",
    );
    const okpd2 = providerMessage(
        "Не заполнено значение обязательного параметра Код ОКПД2 для кода товара [скрыто].",
        "81",
    );
    const moderation = providerMessage(
        "Карточка товара [скрыто] с данными атрибутами находится на модерации и недоступна для редактирования. Воспользуйтесь методом feed-product для её поиска.",
        "157",
    );

    expect(catalogFeedMessageLines(gs1, translate)).toEqual(["honestSign.catalog.feedMessageText.missingGs1"]);
    expect(catalogFeedMessageLines(okpd2, translate)).toEqual(["honestSign.catalog.feedMessageText.missingOkpd2"]);
    expect(catalogFeedMessageLines(moderation, translate)).toEqual(["honestSign.catalog.feedMessageText.cardUnderModeration"]);
    expect(catalogFeedMessageLines(providerMessage("Не указана страна производства.", "81"), translate))
        .toEqual(["Не указана страна производства."]);
    expect(catalogFeedMessageSuggestsLookup(gs1)).toBe(false);
    expect(catalogFeedMessageSuggestsLookup(okpd2)).toBe(false);
    expect(catalogFeedMessageSuggestsLookup(moderation)).toBe(true);
});

test("unknown messages preserve substantive details and strip lookup commands and redaction markers", () => {
    const statement = providerMessage(
        "Карточка [скрыто] заблокирована. Воспользуйтесь методом feed-product для её поиска. Свяжитесь с владельцем карточки.",
    );
    expect(catalogFeedMessageLines(statement, translate))
        .toEqual(["Карточка заблокирована. Свяжитесь с владельцем карточки."]);
    expect(catalogFeedMessageSuggestsLookup(statement)).toBe(true);

    const statusWithHint = {
        ...providerMessage("Card cannot be updated."),
        statusMessage: "Check catalog permissions. Use the feed-product method to find the card.",
    };
    expect(catalogFeedMessageLines(statusWithHint, translate))
        .toEqual(["Card cannot be updated.", "Check catalog permissions."]);
    expect(catalogFeedMessageSuggestsLookup(statusWithHint)).toBe(true);
    expect(catalogFeedMessageLines(
        providerMessage("The card could not be verified because the feed-product request failed."),
        () => "card lookup",
    )).toEqual(["The card could not be verified because the card lookup request failed."]);
});
