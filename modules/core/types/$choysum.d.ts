// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

/**
 * Token pair.
 */
interface TokenPair {
  accessToken: string;
  refreshToken: string;
  expiresAt: number;
  refreshExpiresAt: number;
}

/**
 * Token metadata.
 *
 * Follows JWT conventions and extends them with custom fields.
 */
interface TokenMetadata {
  language?: string; // Language preference, mapped to ctx.lang by default.
  timezone?: string; // Timezone preference, mapped to ctx.tz by default.

  // Active company IANA timezone, mapped to ctx.companyTz (business day authority).
  companyTimezone?: string;

  // Authorization scope used to derive identity.allowedCompanyIds.
  allowedCompanyIds?: string[];

  // Active operating company, mapped to ctx.activeCompanyId by default.
  activeCompanyId?: string;

  // Company set for the current read boundary, mapped to ctx.enabledCompanyIds.
  enabledCompanyIds?: string[];

  // Hint that frontend user/profile data may need a refresh.
  userVersion?: number;

  // Hint that the frontend PermissionState cache is stale.
  permStateVersion?: number;

  // Login session bound to this token pair. Refresh copies the id; AccessTokenId stays the login JTI.
  sessionId?: string;
}

interface TokenIdentity {
  userId: string;

  /**
   * Token ID.
   */
  tokenId: string;

  /**
   * Metadata associated with the token.
   */
  metadata?: TokenMetadata;
}

/**
 * JS Context (Spec) — see docs/js_context_definition.md
 */
type JsBusinessContext = Readonly<{
  lang?: string;
  /** Display timezone (user → empty browser baggage → company → UTC). */
  tz?: string;
  /** Active company IANA timezone; business-day authority only. */
  companyTz?: string;
  /** Client baggage timezone (`ctx.tz`); unset when baggage omitted/invalid. */
  clientTz?: string;
  activeCompanyId?: string;
  enabledCompanyIds?: string[];
  [key: string]: unknown;
}>;

type JsIdentitySnapshot = Readonly<{
  userId?: string;
  tokenId?: string;
  roles?: Array<{ id: string; displayName: string }>;
  allowedCompanyIds?: string[];
}>;

type JsRequestMeta = Readonly<{
  requestId?: string;
  traceId?: string;
  spanId?: string;
  kind?: 'grpc' | 'grpc-web' | 'http' | 'local' | 'background';
  depth?: number;
  /** Normalized client IP observed for this request, without a port. */
  clientIp?: string;
}>;

type JsCtx = Readonly<{
  ctx?: JsBusinessContext;
  identity?: JsIdentitySnapshot;
  req?: JsRequestMeta;
}>;

/**
 * TokenPayload interface.
 * Describes the payload structure stored in JWT tokens.
 */
interface TokenPayload {
  // Standard JWT claims.
  iss?: string; // Issuer.
  sub?: string; // Subject, usually the user ID.
  aud?: string | string[]; // Audience.
  exp?: number; // Expiration time as a Unix timestamp.
  nbf?: number; // Not-before time.
  iat?: number; // Issued-at time.
  jti?: string; // JWT ID
  meta?: Record<string, unknown>; // Custom metadata fields.
}

// Request context injected at runtime and hard-cut to JsCtx.
type ChoysumRequestContext = JsCtx;

declare var $choysum: {
  db: {
    dialectName: 'postgres' | 'mysql' | 'sqlite' | 'mssql';
    query: (sql: string, parameters: string) => Promise<string>;
    execute: (sql: string, parameters: string) => Promise<string>;
    savepoint: (name: string) => Promise<string>;
    rollbackToSavepoint: (name: string) => Promise<void>;
    releaseSavepoint: (name: string) => Promise<void>;
  };
  crypto: {
    hashPassword: (password: string) => string;
    verifyPassword: (password: string, hashedPassword: string) => boolean;
    generateToken: () => string;
    /** Lowercase hex SHA-256 of the UTF-8 input (used by auth $CH$ transport prehash). */
    sha256Hex: (input: string) => string;
  };
  html: {
    sanitize: (dirty: string) => string;
  };
  xid: {
    New: () => string;
  };
  request: {
    id: string;
    service: string;
    args: unknown[];
    context: ChoysumRequestContext;
  };
  moduleManagement: {
    plan(params: {
      moduleName?: string;
      action: 'install' | 'upgrade' | 'uninstall' | 'sync' | 'load-demo' | string;
      origin?: 'local' | 'registry';
      operatorUserId?: string;
    }): Promise<
      | {
          id: string;
          action: string;
          moduleName?: string;
          moduleOrder?: Array<{
            moduleName: string;
            reason?: string;
            currentVersion?: string;
            targetVersion?: string;
            origin?: string;
          }>;
          affectedApps?: string[];
          risks?: Array<{ code: string; level: string; message?: string }>;
          blockers?: Array<{ code: string; level: string; message?: string }>;
          baseRevision: string;
        }
      | {
          ok: false;
          errorDomain?: string;
          errorCode?: string;
          errorMessage?: string;
        }
    >;
    apply(params: { id: string }): Promise<{
      ok: boolean;
      errorDomain?: string;
      errorCode?: string;
      errorMessage?: string;
    }>;
    run(params: { id: string; withDemo?: boolean }): Promise<{
      ok: boolean;
      errorDomain?: string;
      errorCode?: string;
      errorMessage?: string;
    }>;
    reload(params: { id: string }): Promise<{ triggered: boolean; failed: boolean; error?: string }>;
    syncCatalog(params: { originType?: 'local' | 'registry' | 'all'; force?: boolean }): Promise<{
      ok: boolean;
      originType?: string;
      total?: number;
      success?: number;
      failed?: number;
      durationMs?: number;
      error?: string;
    }>;
    loadDemo(params?: { operatorUserId?: string }): Promise<{
      ok: boolean;
      id?: string;
      errorDomain?: string;
      errorCode?: string;
      errorMessage?: string;
    }>;
  };
  /**
   * Authentication service capabilities.
   */
  auth: {
    /**
     * Whether the authentication service is enabled.
     */
    enabled: boolean;

    /**
     * Creates a pair of access and refresh tokens.
     * @param userId User ID.
     * @param metadata Optional metadata to associate with the token pair.
     * @returns Token pair containing the access and refresh tokens.
     * @throws When the authentication service is disabled or token creation fails.
     */
    createTokens(userId: string, metadata?: TokenMetadata | Record<string, unknown>): TokenPair;

    /**
     * Creates a new token pair from a refresh token.
     * @param refreshToken Refresh token.
     * @returns The newly issued token pair.
     * @throws When the authentication service is disabled or refresh fails.
     */
    refreshTokens(refreshToken: string, metadata?: TokenMetadata | Record<string, unknown>): TokenPair;

    /**
     * Revokes a specific token.
     * @param token Token to revoke.
     * @param reason Optional revoke reason that will be recorded in the database.
     * @returns Whether the revoke operation succeeded.
     * @throws When the authentication service is disabled or revoke fails.
     */
    revokeToken(token: string, reason?: string): boolean;

    /**
     * Revokes all tokens for a user.
     * @param userId User ID.
     * @param exceptTokenId Optional token ID to keep active.
     * @param reason Optional revoke reason that will be recorded in the database.
     * @returns The number of revoked tokens.
     * @throws When the authentication service is disabled or revoke fails.
     */
    revokeAllUserTokens(userId: string, exceptTokenId?: string, reason?: string): number;

    /**
     * Validates token validity.
     * @param token Token to validate.
     * @param tokenType Token type, either 'access' or 'refresh'.
     * @param checkRevoked Optional flag to check revoke state in the database and avoid duplicate checks.
     * @returns Identity information associated with the token.
     * @throws When the authentication service is disabled or the token is invalid.
     */
    validateToken(token: string, tokenType: string, checkRevoked?: boolean): TokenIdentity;
  };
  utils?: {
    isDecimal: (v: unknown) => boolean;
    isDecimalLike: (v: unknown) => boolean;
    isDecimalLeak: (v: unknown) => boolean;
    serialize: <T = unknown>(v: T) => T;
    deserialize: <T = unknown>(v: T) => T;
    decimalEqual: (a: unknown, b: unknown) => boolean;

    // NEW
    asBigdecimal: <T = unknown>(v: T) => T | { $bigdecimal: string };
    isBigdecimalEnvelope: (v: unknown) => boolean;
    toDecimalString: (v: unknown) => string | undefined;
  };

  /**
   * gRPC Bridge (Go Runtime Injected)
   */
  grpc: {
    unary: <TResponse = unknown, TRequest = unknown>(service: string, method: string, data: TRequest) => Promise<TResponse>;
    stream: <TResponse = unknown, TRequest = unknown>(service: string, method: string, data: TRequest) => TResponse;
    registerProto: (path: string, content: string) => void;
  };

  /**
   * Terminology bridge (Go TermStore Lookup + packaged write helper).
   */
  i18n: {
    t: (module: string, lang: string, scope: string, src: string, kind?: string) => string;
    /** Present when the engine was installed with a terminology Registry. */
    invalidateModule?: (application: string, module: string) => boolean;
    /** Present when the engine was installed with Registry + ScopeProvider. */
    upsertPackagedTerms?: (
      application: string,
      module: string,
      lang: string,
      poText: string | Uint8Array
    ) => Promise<{
      upserted: number;
      skippedOverride: number;
      rejectedNoCtxt: number;
      skippedObsolete: number;
      purgedRetired: number;
      lang: string;
    }>;
    /** Re-import i18n/<lang>.po for every installed module that has that file. */
    reloadTerminologyForLang?: (lang: string) => Promise<{
      code: string;
      modulesScanned: number;
      modulesWithPo: number;
      upserted: number;
      skippedOverride: number;
      rejectedNoCtxt: number;
      skippedObsolete: number;
      purgedRetired: number;
    }>;
  };

  /**
   * Unified import bridge (Go import.Run).
   */
  import?: {
    run: (spec: Record<string, unknown> | string) => Promise<{
      profile?: string;
      policy?: string;
      dry_run?: boolean;
      stats?: { total?: number; ok?: number; error?: number; skip?: number; warning?: number };
      messages?: Array<{ type?: string; row?: number; field?: string; code?: string; text?: string; record_ref?: string }>;
    }>;
  };

  /**
   * Tip / event bus (Go bus.Publish). Optional in unit harnesses.
   */
  bus?: {
    publish: (event: {
      topic: string;
      source: string;
      at?: number;
      payload?: Record<string, string>;
    }) => void | Promise<void>;
  };

  /**
   * Document storage bridge (Go document driver). Optional until document module loads.
   */
  document?: {
    deleteStoredContent?: (payload: { storedContentId?: string }) => void | Promise<void>;
    [key: string]: unknown;
  };

  /**
   * Unified export bridge (Go export.Run). Optional until export is wired.
   */
  export?: {
    run: (spec: Record<string, unknown> | string) => Promise<Record<string, unknown>>;
  };
};

/** Optional runtime carrier when `$choysum` is not yet injected (unit harnesses). */
interface GlobalThis {
  $choysum?: typeof $choysum;
}
