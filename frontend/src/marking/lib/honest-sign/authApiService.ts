import { cryptoProSignatureService, normalizeCmsSignature } from "@marking/lib/honest-sign/cryptoProSignatureService";
import { apiClient, toHttpError } from "@marking/lib/honest-sign/httpClient";
import i18n from "@marking/src/i18n";
import { captureMarkingScope, assertMarkingScope } from '../workspace-scope';

export type AppSessionResponse = {
    isAuthenticated: true;
    hasHonestSignSession: boolean;
    isNationalCatalogSandbox?: boolean;
    certificateThumbprint: string | null;
    honestSignSessionExpiresAtUtc: string | null;
};

export type PersonalSetup = { connectionId: string; omsId?: string; participantInn?: string; useDefault?: boolean };
export type CompleteHonestSignPayload = {
    uuid: string;
    data: string;
    bearerUuid: string;
    bearerData: string;
    certificateThumbprint: string;
};

type HonestSignChallengeResponse = {
    uuid: string;
    data: string;
};

const SESSION_URL = "/api/honest-sign/session";
const CHALLENGE_URL = "/api/honest-sign/auth/challenge";
const SIGN_IN_URL = "/api/honest-sign/auth/sign-in";

export const authApiService = {
    async getCurrentSession(signal?: AbortSignal): Promise<AppSessionResponse> {
        try {
            const response =
                await apiClient.get<AppSessionResponse>(SESSION_URL, { signal });
            return response.data;
        } catch (error) {
            throw toHttpError(
                i18n.t("honestSign.messages.sessionRequestFailed"),
                error,
            );
        }
    },

    async logout(): Promise<void> {
        try {
            await apiClient.delete(SESSION_URL);
        } catch (error) {
            throw toHttpError(
                i18n.t("honestSign.messages.sessionCloseFailed"),
                error,
            );
        }
    },

    async getHonestSignChallenge(personal = false): Promise<HonestSignChallengeResponse> {
        try {
            const response =
                await apiClient.get<HonestSignChallengeResponse>(
                    personal ? "/api/honest-sign/personal/challenge" : CHALLENGE_URL,
                    { timeout: 310_000 },
                );
            return response.data;
        } catch (error) {
            const failure = toHttpError(i18n.t("honestSign.messages.challengeFailed"), error);
            failure.message = failure.status === 429
                ? "Слишком много попыток входа. Подождите минуту и попробуйте снова."
                : ["Не удалось получить данные для подписи от ЧЗ.", failure.message,
                   failure.correlationId && "Код запроса " + failure.correlationId].filter(Boolean).join(" ");
            throw failure;
        }
    },

    async completeHonestSign(
        payload: CompleteHonestSignPayload, settings?: PersonalSetup,
    ): Promise<AppSessionResponse> {
        try {
            const response = await apiClient.post<AppSessionResponse>(
                settings ? "/api/honest-sign/personal/connect" : SIGN_IN_URL,
                settings ? {
                    settings: { connectionId: settings.connectionId, omsId: settings.omsId, participantInn: settings.participantInn },
                    auth: payload, forCertificate: true, useDefault: !!settings.useDefault,
                } : payload,
                { timeout: 610_000 },
            );
            return response.data;
        } catch (error) {
            const failure = toHttpError(i18n.t("honestSign.messages.signInFailed"), error);
            const stage = failure.diagnostics?.operation;
            const reason = stage === "auth.sign-in.client"
                ? "Не удалось получить токен СУЗ. Проверьте устройство (Connection ID) и доступ по выбранной УКЭП."
                : stage === "auth.sign-in.bearer"
                  ? "Не удалось получить токен ГИС МТ. Проверьте права владельца УКЭП в Честном знаке."
                  : "Вход в Честный знак не выполнен.";
            failure.message = [reason, failure.message, failure.correlationId && "Код запроса " + failure.correlationId].filter(Boolean).join(" ");
            throw failure;
        }
    },

    async signAndSendAuthKey(thumbprint: string, settings?: PersonalSetup): Promise<AppSessionResponse> {
        const scope = captureMarkingScope();
        const sign = async (target: string) => {
            const challenge = await this.getHonestSignChallenge(!!settings);
            assertMarkingScope(scope);
            try {
                const signature = await cryptoProSignatureService.signAttached({ thumbprint, message: challenge.data });
                return { uuid: challenge.uuid, data: normalizeCmsSignature(signature) };
            } catch (error) {
                assertMarkingScope(scope);
                const detail = error instanceof Error ? error.message : "Проверьте доступ к закрытому ключу.";
                throw new Error(`КриптоПро не создал подпись для ${target} на этом компьютере. ${detail}`);
            }
        };
        const client = await sign("СУЗ");
        assertMarkingScope(scope);
        const bearer = await sign("ГИС МТ");

        assertMarkingScope(scope);
        return this.completeHonestSign({
            uuid: client.uuid,
            data: client.data,
            bearerUuid: bearer.uuid,
            bearerData: bearer.data,
            certificateThumbprint: thumbprint,
        },settings);
    },
};
