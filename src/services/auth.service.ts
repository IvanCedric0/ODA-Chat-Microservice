import  jwt  from "jsonwebtoken";
import { env } from "../config/env.js";
import { prisma } from "../config/prisma.js";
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

export type RevocationKind = 'session' | 'disabled_user' | 'membership';

export interface RevocationRecord {
    kind: RevocationKind;
    targetId: string;
    expiresAt: Date;
}

export interface RevocationStore {
    upsert: (kind: RevocationKind, targetId: string, expiresAt: Date) => Promise<void>;
    remove: (kind: RevocationKind, targetId: string) => Promise<void>;
    loadActive: (now: Date) => Promise<RevocationRecord[]>;
    pruneExpired?: (now: Date) => Promise<void>;
    clearAll: () => Promise<void>;
}

const DEFAULT_REVOCATION_TTL_MS = 15 * 60_000;
const REVOCATION_PRUNE_INTERVAL_MS = 60_000;
const revokedSessions = new Map<string, number>();
const disabledUsers = new Map<string, number>();
const revokedMemberships = new Map<string, number>();

const REVOCATION_CACHES: Record<RevocationKind, Map<string, number>> = {
    session: revokedSessions,
    disabled_user: disabledUsers,
    membership: revokedMemberships,
};

let lastCachePruneAt = Date.now();
let lastDbPruneAt = Date.now();

export function pruneExpiredRevocationCache(now = Date.now()): void {
    for (const cache of Object.values(REVOCATION_CACHES)) {
        for (const [key, expiresAt] of cache.entries()) {
            if (now >= expiresAt) {
                cache.delete(key);
            }
        }
    }
    lastCachePruneAt = now;
}

const cachePruneTimer = setInterval(() => {
    pruneExpiredRevocationCache();
}, REVOCATION_PRUNE_INTERVAL_MS);
cachePruneTimer.unref?.();

const prismaRevocationStore: RevocationStore = {
    async upsert(kind, targetId, expiresAt) {
        await prisma.authRevocation.upsert({
            where: { kind_targetId: { kind, targetId } },
            create: { kind, targetId, expiresAt },
            update: { expiresAt },
        });
    },
    async remove(kind, targetId) {
        await prisma.authRevocation.deleteMany({
            where: { kind, targetId },
        });
    },
    async loadActive(now) {
        await prisma.authRevocation.deleteMany({
            where: { expiresAt: { lte: now } },
        });
        const rows = await prisma.authRevocation.findMany({
            where: { expiresAt: { gt: now } },
        });
        return rows.filter(
            (row): row is RevocationRecord =>
                row.kind === 'session' || row.kind === 'disabled_user' || row.kind === 'membership',
        );
    },
    async pruneExpired(now) {
        await prisma.authRevocation.deleteMany({
            where: { expiresAt: { lte: now } },
        });
    },
    async clearAll() {
        await prisma.authRevocation.deleteMany();
    },
};

let revocationStore: RevocationStore = prismaRevocationStore;

export function configureRevocationStoreForTesting(store?: RevocationStore): void {
    revocationStore = store ?? prismaRevocationStore;
}

export function getRevocationCacheStatsForTesting(): Record<RevocationKind, number> {
    return {
        session: revokedSessions.size,
        disabled_user: disabledUsers.size,
        membership: revokedMemberships.size,
    };
}

function isRevoked(store: Map<string, number>, id?: string): boolean {
    if (!id) return false;
    const key = id.toLowerCase();
    const expiresAt = store.get(key);
    if (expiresAt === undefined) return false;
    if (Date.now() >= expiresAt) {
        store.delete(key);
        return false;
    }
    return true;
}

async function persistRevocation(
    kind: RevocationKind,
    id: string,
    ttlMs = DEFAULT_REVOCATION_TTL_MS,
): Promise<void> {
    const now = Date.now();
    if (now - lastCachePruneAt >= REVOCATION_PRUNE_INTERVAL_MS) {
        pruneExpiredRevocationCache(now);
    }

    const targetId = id.toLowerCase();
    const expiresAt = new Date(now + ttlMs);
    // Applique le blocage local immédiatement avant la persistance asynchrone (fail-closed)
    REVOCATION_CACHES[kind].set(targetId, expiresAt.getTime());

    await revocationStore.upsert(kind, targetId, expiresAt);
    if (now - lastDbPruneAt >= REVOCATION_PRUNE_INTERVAL_MS && revocationStore.pruneExpired) {
        await revocationStore.pruneExpired(new Date(now));
        lastDbPruneAt = now;
    }
}

export const revokeSession = (sessionId: string, ttlMs?: number) =>
    persistRevocation('session', sessionId, ttlMs);
export const revokeUser = (userId: string, ttlMs?: number) =>
    persistRevocation('disabled_user', userId, ttlMs);
export const revokeUserMembership = (userId: string, ttlMs?: number) =>
    persistRevocation('membership', userId, ttlMs);

export async function clearUserMembershipRevocation(userId: string): Promise<void> {
    const targetId = userId.toLowerCase();
    await revocationStore.remove('membership', targetId);
    revokedMemberships.delete(targetId);
}

export function clearRevocationCacheForTesting(): void {
    for (const cache of Object.values(REVOCATION_CACHES)) {
        cache.clear();
    }
}

export async function loadRevocations(): Promise<void> {
    const active = await revocationStore.loadActive(new Date());
    clearRevocationCacheForTesting();
    for (const row of active) {
        REVOCATION_CACHES[row.kind].set(row.targetId.toLowerCase(), row.expiresAt.getTime());
    }
}

export async function clearRevocationsForTesting(): Promise<void> {
    clearRevocationCacheForTesting();
    await revocationStore.clearAll();
}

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
    let displayName: string | undefined
    
    if(typeof payload.name === 'string' && payload.name.trim().length > 0) {
        displayName = payload.name.trim()
    } else if(typeof payload.email === 'string' && payload.email.trim().length > 0) {
        displayName = payload.email.trim()
    }

    if (
        isRevoked(revokedSessions, sessionId) ||
        isRevoked(disabledUsers, userId) ||
        isRevoked(revokedMemberships, userId)
    ) {
        throw new Error('UNAUTHORIZED_REVOKED');
    }

    return {
        userId,
        tenantId: payload.tid.toLowerCase(),
        ...(typeof payload.tenant === 'string' ? { tenantSlug: payload.tenant } : {}),
        ...(sessionId ? { sessionId } : {}),
        ...(displayName ? {displayName} : {}),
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