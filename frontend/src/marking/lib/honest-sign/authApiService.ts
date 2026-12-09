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

export type PersonalSetup = { omsId:string; participantInn:string; connectionId:string };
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
            throw toHttpError(
                i18n.t("honestSign.messages.challengeFailed"),
                error,
            );
        }
    },

    async completeHonestSign(
        payload: CompleteHonestSignPayload, settings?: PersonalSetup,
    ): Promise<AppSessionResponse> {
        try {
            const response = await apiClient.post<AppSessionResponse>(
                settings ? "/api/honest-sign/personal/connect" : SIGN_IN_URL,
                settings ? {settings,auth:payload} : payload,
                { timeout: 610_000 },
            );
            return response.data;
        } catch (error) {
            throw toHttpError(
                i18n.t("honestSign.messages.signInFailed"),
                error,
            );
        }
    },

    async signAndSendAuthKey(thumbprint: string, settings?: PersonalSetup): Promise<AppSessionResponse> {
        const scope = captureMarkingScope();
        const clientChallenge = await this.getHonestSignChallenge(!!settings);
        assertMarkingScope(scope);
        const clientSignature = await cryptoProSignatureService.signAttached({
            thumbprint,
            message: clientChallenge.data,
        });
        assertMarkingScope(scope);
        const bearerChallenge = await this.getHonestSignChallenge(!!settings);
        assertMarkingScope(scope);
        const bearerSignature = await cryptoProSignatureService.signAttached({
            thumbprint,
            message: bearerChallenge.data,
        });

        assertMarkingScope(scope);
        return this.completeHonestSign({
            uuid: clientChallenge.uuid,
            data: normalizeCmsSignature(clientSignature),
            bearerUuid: bearerChallenge.uuid,
            bearerData: normalizeCmsSignature(bearerSignature),
            certificateThumbprint: thumbprint,
        },settings);
    },
};
