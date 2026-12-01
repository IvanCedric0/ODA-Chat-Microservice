import  jwt  from "jsonwebtoken";
import { env } from "../config/env.js";
import { timingSafeEqual } from "node:crypto";
import { createRemoteJWKSet, jwtVerify } from "jose";
import type { AuthenticatedUser } from "../../shared/contracts.js";

export interface AuthVerifierConfig {
    nodeEnv: string;
    jwtJwksUrl?: string | undefined;
    jwtIssuer: string;
    jwtAudience: string;
    jwtSecret?: string | undefined;
    jwksCooldownMs?: number | undefined;
}

function buildRemoteJwks(jwksUrl?: string, cooldownDuration = 30_000) {
    return jwksUrl
        ? createRemoteJWKSet(new URL(jwksUrl), {
            cacheMaxAge: 10 * 60_000,
            cooldownDuration,
        })
        : null;
}

let activeConfig: AuthVerifierConfig = {
    nodeEnv: env.nodeEnv,
    jwtJwksUrl: env.jwtJwksUrl,
    jwtIssuer: env.jwtIssuer,
    jwtAudience: env.jwtAudience,
    jwtSecret: env.jwtSecret,
};

let jwks = buildRemoteJwks(activeConfig.jwtJwksUrl, activeConfig.jwksCooldownMs);

export function configureAuthForTesting(overrides?: Partial<AuthVerifierConfig>): void {
    activeConfig = {
        nodeEnv: overrides?.nodeEnv ?? env.nodeEnv,
        jwtJwksUrl: overrides && 'jwtJwksUrl' in overrides ? overrides.jwtJwksUrl : env.jwtJwksUrl,
        jwtIssuer: overrides?.jwtIssuer ?? env.jwtIssuer,
        jwtAudience: overrides?.jwtAudience ?? env.jwtAudience,
        jwtSecret: overrides && 'jwtSecret' in overrides ? overrides.jwtSecret : env.jwtSecret,
        jwksCooldownMs: overrides?.jwksCooldownMs,
    };
    jwks = buildRemoteJwks(activeConfig.jwtJwksUrl, activeConfig.jwksCooldownMs);
}

const DEFAULT_REVOCATION_TTL_MS = 15 * 60_000;
const revokedSessions = new Map<string, number>();
const revokedUsers = new Map<string, number>();

function markRevoked(store: Map<string, number>, id: string, ttlMs = DEFAULT_REVOCATION_TTL_MS): void {
    store.set(id.toLowerCase(), Date.now() + ttlMs);
}

function isRevoked(store: Map<string, number>, id?: string): boolean {
    if (!id) return false;
    const key = id.toLowerCase();
    const expiresAt = store.get(key);
    if (expiresAt === undefined) return false;
    if (Date.now() > expiresAt) {
        store.delete(key);
        return false;
    }
    return true;
}

export const revokeSession = (sessionId: string, ttlMs?: number) => markRevoked(revokedSessions, sessionId, ttlMs);
export const revokeUser = (userId: string, ttlMs?: number) => markRevoked(revokedUsers, userId, ttlMs);
export const clearUserRevocation = (userId: string) => revokedUsers.delete(userId.toLowerCase());
export const clearRevocationsForTesting = () => {
    revokedSessions.clear();
    revokedUsers.clear();
};

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isUuid(value: unknown): value is string {
      return typeof value === 'string' && UUID_REGEX.test(value);
}

async function verifyWithJwks(
    token: string,
    remoteJwks: ReturnType<typeof createRemoteJWKSet>,
    config: AuthVerifierConfig,
) {
    const { payload } = await jwtVerify(token, remoteJwks, {
        issuer: config.jwtIssuer,
        audience: config.jwtAudience,
        algorithms: ['RS256'],
        typ: 'at+jwt',
    });

    return payload;
}

function extractIdentityUser(payload: Record<string, unknown>): AuthenticatedUser {
    if (payload.token_use !== 'access') {
        throw new Error('UNAUTHORIZED_INVALID_TOKEN_USE');
    }

    if (typeof payload.sub === 'string' && payload.sub === payload.client_id) {
        throw new Error('UNAUTHORIZED_CLIENT_TOKEN_NOT_ALLOWED');
    }

    if (payload.membership === 'VISITOR' && payload.pfa !== true) {
        throw new Error('FORBIDDEN_VISITOR');
    }

    if (!isUuid(payload.sub) || !isUuid(payload.tid)) {
        throw new Error('UNAUTHORIZED_INVALID_CLAIMS');
    }

    const userId = payload.sub.toLowerCase();
    const sessionId = isUuid(payload.sid) ? payload.sid.toLowerCase() : undefined;

    if (isRevoked(revokedSessions, sessionId) || isRevoked(revokedUsers, userId)) {
        throw new Error('UNAUTHORIZED_REVOKED');
    }

    return {
        userId,
        tenantId: payload.tid.toLowerCase(),
        ...(typeof payload.tenant === 'string' ? { tenantSlug: payload.tenant } : {}),
        ...(sessionId ? { sessionId } : {}),
        roles: Array.isArray(payload.roles) ? payload.roles.map(String) : [],
        perms: Array.isArray(payload.perms) ? payload.perms.map(String) : [],
        ...(typeof payload.membership === 'string' ? { membership: payload.membership } : {}),
        isPlatformAdmin: payload.pfa === true,
    };
}
                                                          

export function createJwtVerifier(config: AuthVerifierConfig) {
    const remoteJwks = buildRemoteJwks(config.jwtJwksUrl, config.jwksCooldownMs);

    return async function verify(token: string): Promise<AuthenticatedUser | null> {
        try {
            if (remoteJwks) {
                const payload = await verifyWithJwks(token, remoteJwks, config);
                return extractIdentityUser(payload);
            }

            if (config.nodeEnv === 'production' || !config.jwtSecret) {
                return null;
            }

            const payload = jwt.verify(token, config.jwtSecret);
            if (typeof payload === 'object' && payload !== null) {
                return extractIdentityUser(payload);
            }
            return null;
        } catch (err: unknown) {
            if (err instanceof Error && err.message === 'FORBIDDEN_VISITOR') {
                throw err;
            }
            return null;
        }
    };
}

export async function verifyJwtToken(token: string): Promise<AuthenticatedUser | null> {
    try {
        if (jwks) {
            const payload = await verifyWithJwks(token, jwks, activeConfig)
            return extractIdentityUser(payload)
        }

        if (activeConfig.nodeEnv === 'production' || !activeConfig.jwtSecret) {
            return null
        }

        const payload = jwt.verify(token, activeConfig.jwtSecret)
        if (typeof payload === 'object' && payload !== null){
            return extractIdentityUser(payload)
        }
        return null
    } catch (err: unknown)  {
        if (err instanceof Error && err.message === 'FORBIDDEN_VISITOR') {
            throw err
        }
        return null
    }
}

export async function verifyUserToken(authHeader?: string): Promise<AuthenticatedUser>{
    
    if(!authHeader || !authHeader.startsWith('Bearer ')) {
        throw new Error('UNAUTHORIZED_MISSING_TOKEN');
    }
    
    const token = authHeader.slice(7);

    const user = await verifyJwtToken(token) 
    
    if (user === null) {throw new Error('UNAUTHORIZED_MISSING_TOKEN');}
    
    return user
} 

export function verifyServiceKey(apiKeyHeader?: string | string[]): void {
    if (typeof apiKeyHeader !== 'string' ){
        throw new Error('UNAUTHORIZED_INVALID_SERVICE_KEY')
    }
    
    const received = Buffer.from(apiKeyHeader)
    const expected = Buffer.from(env.serviceKey)

    if (received.length !== expected.length || !timingSafeEqual(received, expected)){
        throw new Error('UNAUTHORIZED_INVALID_SERVICE_KEY')
    }
}