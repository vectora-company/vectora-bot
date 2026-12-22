export type JsonValue = null | boolean | number | string | JsonValue[] | {
    [key: string]: JsonValue;
};
interface OpenAiCompatibleCommonSettings {
    api_key?: string;
    headers?: Record<string, string>;
    connect_timeout_ms?: number;
    read_timeout_ms?: number;
    total_timeout_ms?: number;
    retry_connect_attempts?: number;
    max_response_bytes?: number;
    max_event_bytes?: number;
    media_context?: MediaExecutionContext;
}
export type OpenAiCompatibleSettings = OpenAiCompatibleCommonSettings & ({
    profile: "openai";
    /** Defaults to OpenAI's Chat Completions endpoint when omitted. */
    base_url?: string;
    api_key: string;
} | {
    profile: "openrouter";
    /** Defaults to OpenRouter's endpoint when omitted. */
    base_url?: string;
    api_key: string;
    /** Optional OpenRouter attribution metadata. */
    app_url?: string;
    app_title?: string;
} | {
    profile?: never;
    base_url: string;
});
/** Settings for the llama.cpp v1.0.0 `llama-server` HTTP profile. */
export type LlamaServerSettings = OpenAiCompatibleCommonSettings & {
    base_url: string;
    max_media_bytes?: number;
};
/** Settings for the standalone Laya `laya-serve` decision API. */
export interface LayaSettings {
    base_url: string;
    api_key?: string;
    headers?: Record<string, string>;
    connect_timeout_ms?: number;
    read_timeout_ms?: number;
    total_timeout_ms?: number;
    max_response_bytes?: number;
    max_request_bytes?: number;
}
export type SpeechFormat = "wav" | "pcm16" | "pcm_f32";
export interface SpeechRequest {
    model: string;
    input: string;
    voice?: string;
    format?: SpeechFormat;
    instructions?: string;
    speed?: number;
}
export interface NativeSpeechRequest {
    request: SpeechRequest;
    lang?: string;
    seed?: number;
    top_k?: number;
    top_p?: number;
    temperature?: number;
    repeat_penalty?: number;
    n_predict?: number;
}
export interface EphemeralNativeSpeechRequest {
    request: NativeSpeechRequest;
    speaker_ref_b64?: string;
}
export interface SpeechResponse {
    audio: Uint8Array;
    content_type: string;
    format: SpeechFormat;
    sample_rate_hz?: number;
}
export interface SpeechStreamInfo {
    content_type: string;
    format: SpeechFormat;
    sample_rate_hz?: number;
}
export interface RealtimeSessionRequest {
    model: string;
    intent?: "transcription" | "conversation";
    input_sample_rate_hz?: number;
}
export interface RealtimeEvent {
    type: string;
    [key: string]: JsonValue | undefined;
}
export type DecisionQuestionKind = "choice" | "score" | "noul";
export interface DecisionQuestion {
    type: DecisionQuestionKind;
    instructions?: JsonValue;
    criteria?: JsonValue;
}
export interface DecisionRequest {
    /** Optional SystemOne selector; required by adapters that need model discovery. */
    model?: string;
    state: JsonValue;
    questions: Record<string, DecisionQuestion>;
}
/** Ephemeral media is isolated from the serializable decision request. */
export interface EphemeralDecisionRequest {
    request: DecisionRequest;
    files?: string[];
    images?: string[];
}
export interface DecisionResponse {
    answers: Record<string, JsonValue>;
    usage?: {
        input_tokens?: number;
        output_tokens?: number;
    };
}
export interface LlamaServerArchitecture {
    input_modalities?: string[];
    output_modalities?: string[];
    [key: string]: JsonValue | undefined;
}
export interface LlamaServerModel {
    id: string;
    architecture?: LlamaServerArchitecture;
    created?: number;
    owned_by?: string;
    meta?: JsonValue;
    [key: string]: JsonValue | LlamaServerArchitecture | undefined;
}
export interface LlamaServerModelList {
    object?: string;
    data: LlamaServerModel[];
    [key: string]: JsonValue | LlamaServerModel[] | undefined;
}
export interface LlamaServerModelMediaCapabilities {
    provider: string;
    model: string;
    capabilities: {
        vision?: "supported" | "unsupported" | "unknown" | null;
        pdf?: "supported" | "unsupported" | "unknown" | null;
        audio_input?: "supported" | "unsupported" | "unknown" | null;
        video_input?: "supported" | "unsupported" | "unknown" | null;
        tool_result_images?: "supported" | "unsupported" | "unknown" | null;
    };
}
export interface LlamaServerHealth {
    status: string;
}
export interface LayaHealth {
    status: string;
}
export interface NativeChatSettings {
    provider: "anthropic" | "google" | "cohere" | "ollama" | "openai_responses";
    base_url?: string;
    api_key?: string;
    headers?: Record<string, string>;
    connect_timeout_ms?: number;
    read_timeout_ms?: number;
    total_timeout_ms?: number;
    media_context?: MediaExecutionContext;
}
export type FallbackClientSettings = {
    protocol: "open_ai_compatible";
    settings: Omit<OpenAiCompatibleSettings, "media_context">;
} | {
    protocol: "native";
    settings: Omit<NativeChatSettings, "media_context">;
};
export interface FallbackCandidateSettings {
    model_id: string;
    client: FallbackClientSettings;
}
export interface FallbackChatSettings {
    /** Caller-ordered candidates; include only configured and eligible providers. */
    candidates: FallbackCandidateSettings[];
    /** Default media assets for this call; explicit context takes precedence. */
    media_context?: MediaExecutionContext;
}
/** Ephemeral assets keyed by the consumer's opaque asset IDs. */
export interface ProviderMediaLimits {
    provider: string;
    model: string;
    limits: {
        image_bytes?: number;
        audio_bytes?: number;
        video_bytes?: number;
        document_bytes?: number;
        file_bytes?: number;
    };
}
export interface MediaExecutionContext {
    assets: Record<string, Uint8Array>;
    max_media_bytes?: number;
    /** Maximum raw media bytes materialized for one request. */
    max_total_media_bytes?: number;
    /** Maximum number of media assets materialized for one request. */
    max_media_parts?: number;
    provider_limits?: ProviderMediaLimits[];
    gateway_metadata?: LlamaServerModelMediaCapabilities[];
}
export interface PreparedContent {
    parts: JsonValue[];
    decisions: MediaDecision[];
}
export interface ChatRequest {
    contract_version: number;
    model: string;
    messages: JsonValue[];
    options?: JsonValue;
    tools?: ToolDefinition[];
    extensions?: Record<string, JsonValue>;
}
/** Request envelope for transient provider sends; never put in persisted chat history. */
export interface EphemeralChatRequest {
    contract_version: 1;
    request: ChatRequest;
}
export interface ToolDefinition {
    name: string;
    description?: string;
    parameters: JsonValue;
}
export interface ChatEvent {
    contract_version: number;
    type: "text_delta" | "reasoning_delta" | "tool_call_delta" | "model_switched" | "media_routed" | "usage" | "completed";
    [key: string]: JsonValue;
}
export interface MediaDecision {
    message_index: number;
    part_index: number;
    name: string;
    mime_type: string;
    size_bytes: number;
    sha256: string;
    mode: "native" | "image" | "text" | "reference";
    reason: string;
    model: string;
}
export interface MediaRef {
    asset_id: string;
    sha256: string;
    mime_type: string;
    size_bytes: number;
    name: string;
}
export interface ChatCompletion {
    contract_version: number;
    id: string | null;
    selected_model_id?: string;
    content: string;
    reasoning?: string;
    tool_calls: JsonValue[];
    finish_reason: JsonValue;
    usage: JsonValue;
    media_decisions?: MediaDecision[];
}
/** Stable categories supplied by the Rust chat runtime. */
export type ChatErrorCode = "invalid_request" | "contract_version" | "authentication" | "quota" | "rate_limited" | "provider" | "server" | "overloaded" | "capability" | "fallback_exhausted" | "connection" | "timeout" | "response_too_large" | "protocol" | "cancelled";
export declare class EngineChatError extends Error {
    readonly code: ChatErrorCode;
    constructor(code: ChatErrorCode, message: string);
}
export interface TurnAccumulatorSettings {
    turn_id: string;
    max_text_bytes?: number;
    max_tool_calls?: number;
    max_tool_argument_bytes?: number;
}
export type EmbeddingProtocol = "open_ai_compatible" | "open_router" | "cohere" | "voyage" | "ollama";
export type RerankProtocol = "cohere" | "voyage" | "open_router";
export interface ProviderHttpSettings {
    base_url?: string;
    api_key?: string;
    headers?: Record<string, string>;
    connect_timeout_ms?: number;
    read_timeout_ms?: number;
    total_timeout_ms?: number;
    max_response_bytes?: number;
}
export interface EmbeddingSettings {
    protocol: EmbeddingProtocol;
    settings: ProviderHttpSettings;
}
export interface RerankSettings {
    protocol: RerankProtocol;
    settings: ProviderHttpSettings;
}
export type TranscriptionProtocol = "open_ai" | "open_ai_compatible";
export interface TranscriptionSettings {
    protocol: TranscriptionProtocol;
    settings: ProviderHttpSettings;
    media_context?: MediaExecutionContext;
}
export type TranscriptionResponseFormat = "json" | "text" | "srt" | "verbose_json" | "vtt" | "diarized_json";
export type TimestampGranularity = "segment" | "word";
export type TranscriptionChunkingStrategy = {
    type: "auto";
} | {
    type: "server_vad";
    prefix_padding_ms?: number;
    silence_duration_ms?: number;
    threshold?: number;
};
export interface TranscriptionRequest {
    contract_version: number;
    model: string;
    media_ref: MediaRef;
    language?: string;
    prompt?: string;
    temperature?: number;
    response_format?: TranscriptionResponseFormat;
    timestamp_granularities?: TimestampGranularity[];
    chunking_strategy?: TranscriptionChunkingStrategy;
}
export interface TranscriptionSegment {
    start: number;
    end: number;
    text: string;
    id?: number;
    speaker_id?: string;
}
export interface TranscriptionWord {
    start: number;
    end: number;
    word: string;
    speaker_id?: string;
}
export interface TranscriptionResponse {
    contract_version: number;
    response_format: TranscriptionResponseFormat;
    /** Text/SRT/VTT formats preserve the complete provider body here. */
    text: string;
    language?: string;
    duration_seconds?: number;
    segments: TranscriptionSegment[];
    words: TranscriptionWord[];
    usage?: JsonValue;
    [key: string]: unknown;
}
export type ImageGenerationProtocol = "open_ai" | "open_ai_compatible" | "open_router";
export type ImageOutputMode = "return_bytes" | "store_in_media_context";
export interface ImageGenerationSettings {
    protocol: ImageGenerationProtocol;
    settings: ProviderHttpSettings;
    media_context?: MediaExecutionContext;
}
export interface ImageGenerationRequest {
    contract_version?: number;
    model: string;
    prompt: string;
    count?: number;
    size?: string;
    quality?: string;
    output_format?: "png" | "jpeg" | "webp";
    /** Defaults to return_bytes. */
    output_mode?: ImageOutputMode;
    max_image_bytes?: number;
}
export interface GeneratedImage {
    sha256: string;
    mime_type: string;
    size_bytes: number;
    revised_prompt?: string;
    /** Present by default; omitted when stored in the consumer media context. */
    bytes?: Uint8Array;
    media_ref?: MediaRef;
}
export interface ImageGenerationResponse {
    contract_version: number;
    images: GeneratedImage[];
    usage?: JsonValue;
}
export interface EmbeddingRequest {
    contract_version: number;
    model: string;
    input_type: "document" | "query";
    texts: string[];
    dimensions?: number;
}
export interface EmbeddingResponse {
    contract_version: number;
    embeddings: number[][];
    dimensions: number;
    usage?: {
        input_tokens: number;
        cost?: number;
    };
    selected_model_id?: string;
    model_switches: {
        from_model_id: string;
        to_model_id: string;
    }[];
}
/** Runtime-only typed content used with the consumer-owned asset map. */
export interface EphemeralLlamaServerEmbeddingRequest {
    contract_version: number;
    model: string;
    inputs: {
        content: JsonValue[];
    }[];
}
/** Runtime-only Jina rerank request; media bytes resolve from the supplied asset map. */
export interface EphemeralLlamaServerRerankRequest {
    contract_version: number;
    model: string;
    query: JsonValue[];
    documents: {
        content: JsonValue[];
    }[];
    top_n?: number;
}
export interface RerankRequest {
    contract_version: number;
    model: string;
    query: string;
    documents: string[];
    top_n?: number;
    max_tokens_per_doc?: number;
    truncation?: boolean;
}
export interface RerankResponse {
    contract_version: number;
    results: {
        index: number;
        relevance_score: number;
    }[];
    usage?: {
        input_tokens: number;
        cost?: number;
    };
    selected_model_id?: string;
    model_switches: {
        from_model_id: string;
        to_model_id: string;
    }[];
}
export type RunStatus = "planned" | "running" | "waiting_approval" | "waiting_provider" | "tool_running" | "verifying" | "completed" | "degraded" | "failed" | "cancelled" | "recovery_required";
export interface RunIdentity {
    contract_version: number;
    run_id: string;
    idempotency_key: string;
    thread_id: string;
    turn_id: string;
    actor_id?: string | null;
    scope_id?: string | null;
    provider?: string | null;
    model?: string | null;
    capabilities?: string[];
}
export interface CapabilityGrant {
    capability: string;
    scope_id: string;
    policy_digest: string;
    issued_at_ms: number;
    expires_at_ms: number;
}
/** Host-authenticated assertion; local validation does not authenticate issuer. */
export interface HostIdentityContext {
    contract_version: number;
    issuer: string;
    subject: string;
    identity_id: string;
    identity_revision: string;
    identity_digest: string;
    scope_id: string;
    policy_digest: string;
    issued_at_ms: number;
    expires_at_ms: number;
    grants: CapabilityGrant[];
}
export type ConversationTerminalStatus = "completed" | "degraded" | "failed" | "cancelled" | "recovery_required";
export type ConversationEventKind = {
    type: "turn_queued" | "turn_accepted";
    data: {
        turn_id: string;
    };
} | {
    type: "run_started";
    data: {
        run_id: string;
    };
} | {
    type: "step_started";
    data: {
        step_id: string;
        capability: string;
    };
} | {
    type: "progress";
    data: {
        code: string;
    };
} | {
    type: "tool_call_started";
    data: {
        step_id: string;
        tool_call_id: string;
        tool_name: string;
    };
} | {
    type: "tool_call_finished";
    data: {
        step_id: string;
        tool_call_id: string;
        succeeded: boolean;
    };
} | {
    type: "approval_requested";
    data: {
        approval_id: string;
    };
} | {
    type: "approval_resolved";
    data: {
        approval_id: string;
        approved: boolean;
    };
} | {
    type: "message_delta";
    data: {
        text: string;
    };
} | {
    type: "usage_updated";
    data: {
        input_tokens: number;
        output_tokens: number;
        cost_micros?: number | null;
    };
} | {
    type: "terminal";
    data: {
        status: ConversationTerminalStatus;
    };
};
/** Versioned transport-independent conversation event; validation is structural only. */
export interface ConversationEvent {
    contract_version: number;
    event_id: string;
    conversation_id: string;
    turn_id?: string | null;
    run_id?: string | null;
    step_id?: string | null;
    sequence: number;
    timestamp_ms: number;
    source: string;
    kind: ConversationEventKind;
}
export interface RunLifecycle {
    contract_version: number;
    identity: RunIdentity;
    status: RunStatus;
    sequence: number;
}
export interface RunTransition {
    contract_version: number;
    run_id: string;
    sequence: number;
    from: RunStatus;
    to: RunStatus;
}
export type VerificationOutcome = "passed" | "failed" | "infra_error" | "not_run";
export type VerificationStatus = VerificationOutcome;
export type GateVerdict = "passed" | "degraded" | "blocked" | "unverified";
export interface VerificationEvidence {
    evidence_id: string;
    origin: string;
    artifact_ref: string;
    sha256?: string | null;
    redacted: boolean;
    expires_at_unix_ms?: number | null;
}
export interface VerificationCheck {
    check_id: string;
    outcome: VerificationOutcome;
    evidence?: VerificationEvidence[];
}
export interface VerificationReport {
    contract_version: number;
    run_id: string;
    evaluated_at_unix_ms: number;
    checks: VerificationCheck[];
}
export interface EvidenceDispositionPolicy {
    contract_version: number;
    required_checks: string[];
    require_evidence: boolean;
    failed_check: "degraded" | "blocked";
    inconclusive: "degraded" | "blocked" | "unverified";
}
export interface GateEvaluation {
    contract_version: number;
    run_id: string;
    verification_status: VerificationStatus;
    verdict: GateVerdict;
    reason_code: string;
}
export interface DurableRunLifecycleState {
    contract_version: number;
    scope: string;
    ledger_sequence: number;
    lifecycle: RunLifecycle;
    verification?: DurableVerificationRecord;
}
export interface DurableVerificationRecord {
    operation_id: string;
    report: VerificationReport;
    policy: EvidenceDispositionPolicy;
    evaluation: GateEvaluation;
    transition: RunTransition;
}
export interface DurableRunAdmission {
    reservation: RunReservation;
    admission_event: LedgerEvent;
    state: DurableRunLifecycleState;
}
export interface DurableRunTransition {
    state: DurableRunLifecycleState;
    transition?: RunTransition;
}
export interface DurableRunVerification {
    state: DurableRunLifecycleState;
    transition?: RunTransition;
}
export type ToolEffect = "read_only" | "external_effect" | "destructive";
export type ToolIdempotency = "not_guaranteed" | "idempotent" | "requires_key";
export interface ToolContract {
    contract_version: number;
    schema_version: string;
    name: string;
    description?: string;
    input_schema: JsonValue;
    output_schema?: JsonValue;
    required_capability: string;
    timeout_ms: number;
    effect: ToolEffect;
    idempotency: ToolIdempotency;
}
export interface ToolDispatchSettings {
    max_calls_per_turn?: number;
}
export type ToolDecision = {
    decision: "invoke";
    call: JsonValue;
    schema_version: string;
    required_capability: string;
    timeout_ms: number;
    effect: ToolEffect;
    idempotency: ToolIdempotency;
    idempotency_key?: string;
} | {
    decision: "deny";
    call_id: string;
    tool_name: string;
    code: string;
};
export interface ToolDispatch {
    contract_version: number;
    run_id: string;
    turn_id: string;
    execution_mode: "concurrent_read_only" | "sequential";
    decisions: ToolDecision[];
}
export type ApprovalMode = "require_all_effects" | "require_destructive" | "capability_only";
export interface PolicySnapshot {
    contract_version: number;
    run_id: string;
    thread_id: string;
    turn_id: string;
    actor_id?: string | null;
    scope_id?: string | null;
    policy_digest: string;
    revision: string;
    disabled_tools?: string[];
    denied_capabilities?: string[];
    untrusted_content?: boolean;
    approval_mode?: ApprovalMode;
    expires_at_ms?: number | null;
}
export interface ApprovalRequest {
    contract_version: number;
    run_id: string;
    thread_id: string;
    turn_id: string;
    call_id: string;
    tool_name: string;
    scope_id?: string | null;
    policy_digest: string;
    arguments_digest: string;
    binding_digest: string;
}
export interface ApprovalGrant {
    contract_version: number;
    binding_digest: string;
    approved_by: string;
    issued_at_ms: number;
    expires_at_ms: number;
}
export type ToolAuthorizationDecision = {
    decision: "allow";
    call_id: string;
    tool_name: string;
} | {
    decision: "require_approval";
    request: ApprovalRequest;
} | {
    decision: "deny";
    call_id: string;
    tool_name: string;
    code: string;
};
export interface PolicyEvaluation {
    contract_version: number;
    run_id: string;
    turn_id: string;
    status: "ready" | "awaiting_approval";
    decisions: ToolAuthorizationDecision[];
    dispatch?: ToolDispatch;
}
export interface DurableToolPolicyState {
    contract_version: number;
    scope: string;
    ledger_sequence: number;
    snapshot: PolicySnapshot;
    approval_requests: ApprovalRequest[];
    approval_grants: ApprovalGrant[];
}
export interface DurablePolicyEvaluation {
    state: DurableToolPolicyState;
    evaluation: PolicyEvaluation;
}
export interface ModelToolLoopSettings {
    max_model_turns?: number;
    max_tool_calls?: number;
    max_tool_result_bytes?: number;
    max_tool_results_bytes_per_turn?: number;
}
export type ModelToolLoopPhase = "awaiting_model" | "awaiting_tool_results" | "cancelling" | "cancelled" | "recovery_required" | "completed" | "stopped";
export type ToolResultStatus = "succeeded" | "failed" | "denied" | "cancelled" | "timed_out";
export type ToolEffectState = "not_applicable" | "not_applied" | "applied" | "unknown";
export type ToolResultPart = {
    type: "text";
    text: string;
} | {
    type: "image";
    media_ref: MediaRef;
};
export interface ToolResult {
    contract_version: number;
    run_id: string;
    turn_id: string;
    call_id: string;
    tool_name: string;
    status: ToolResultStatus;
    effect_state: ToolEffectState;
    code?: string | null;
    parts: ToolResultPart[];
}
export interface PendingToolResult {
    call_id: string;
    tool_name: string;
    effect: ToolEffect;
    result: ToolResult | null;
}
export interface PendingToolCancellation {
    call_id: string;
    tool_name: string;
}
export interface ModelToolLoopState {
    contract_version: number;
    run_id: string;
    turn_id: string;
    phase: ModelToolLoopPhase;
    cancellation_requested?: boolean;
    settings: Required<ModelToolLoopSettings>;
    model_turns: number;
    tool_calls: number;
    pending_completion: ChatCompletion | null;
    pending_results: PendingToolResult[];
}
export type ModelToolLoopAction = {
    action: "execute_tools";
    assistant_completion: ChatCompletion;
    execution_mode: "concurrent_read_only" | "sequential";
    invocations: ToolDecision[];
    immediate_results: ToolResult[];
} | {
    action: "awaiting_tool_results";
    remaining: number;
} | {
    action: "continue_with_tool_results";
    assistant_completion: ChatCompletion;
    results: ToolResult[];
    next_model_turn: number;
} | {
    action: "complete";
    assistant_completion: ChatCompletion;
    model_turns: number;
    tool_calls: number;
} | {
    action: "stopped";
    reason: "model_turn_limit" | "tool_call_limit";
    model_turns: number;
    tool_calls: number;
} | {
    action: "recovery_required";
    call_id: string;
    tool_name: string;
} | {
    action: "cancel_pending_tools";
    calls: PendingToolCancellation[];
} | {
    action: "cancelled";
    model_turns: number;
    tool_calls: number;
};
export interface ModelToolLoopTransition {
    state: ModelToolLoopState;
    action: ModelToolLoopAction;
}
export interface DurableModelToolLoopState {
    contract_version: number;
    scope: string;
    ledger_sequence: number;
    loop_state: ModelToolLoopState;
    verification?: DurableModelToolLoopVerificationRecord;
}
export interface DurableModelToolLoopVerificationRecord {
    operation_id: string;
    report: VerificationReport;
    policy: EvidenceDispositionPolicy;
    evaluation: GateEvaluation;
}
export interface DurableModelToolLoopTransition {
    state: DurableModelToolLoopState;
    action: ModelToolLoopAction;
}
export interface EmbeddingCandidateSettings {
    model_id: string;
    client: EmbeddingSettings;
}
export interface RerankCandidateSettings {
    model_id: string;
    client: RerankSettings;
}
export interface FallbackEmbeddingSettings {
    candidates: EmbeddingCandidateSettings[];
}
export interface FallbackRerankSettings {
    candidates: RerankCandidateSettings[];
}
export interface StorageSelection {
    contract_version: number;
    sql?: "sqlite" | "postgresql" | null;
    vector?: "lance_db" | "qdrant" | null;
    kv?: "redis" | "nats_jetstream" | null;
    queue?: "redis_streams" | "nats_jetstream" | null;
    pubsub?: "redis" | "nats_core" | null;
    graph?: "falkordb" | null;
}
export interface VectorStoreConfig {
    backend: "lance_db" | "qdrant";
    endpoint: string;
    api_key?: string | null;
}
export interface KvStoreConfig {
    backend: "redis" | "nats_jetstream";
    endpoint: string;
    namespace: string;
}
export interface QueueConfig {
    backend: "redis_streams" | "nats_jetstream";
    endpoint: string;
    namespace: string;
    visibility_timeout_seconds?: number;
    /** Maximum number of messages retained by the queue stream (default 100000). */
    max_messages?: number;
    /** Maximum deliveries before moving a job to the dead-letter stream (default 5). */
    max_attempts?: number;
    /** Idempotency-key retention shared by Redis and NATS (default 120 seconds). */
    deduplication_window_seconds?: number;
}
export interface PubSubConfig {
    backend: "redis" | "nats_core";
    endpoint: string;
    namespace: string;
}
export interface GraphStoreConfig {
    endpoint: string;
    graph_name: string;
    /** Connection establishment and topology probe deadline (default 10 seconds). */
    connect_timeout_ms?: number;
    /** FalkorDB server-side query execution timeout (default 10 seconds). */
    query_timeout_ms?: number;
    /** Client deadline while waiting for a server response (default 30 seconds). */
    response_timeout_ms?: number;
    /** Maximum rows materialized by one query (default 1000). */
    max_rows?: number;
    /** Maximum encoded result bytes per query (default 4 MiB). */
    max_result_bytes?: number;
}
export interface VectorRecord {
    id: number;
    scope: string;
    vector: number[];
    metadata: JsonValue;
}
export interface VectorHit {
    id: number;
    /** Cosine similarity in [-1, 1]; larger scores are closer for every backend. */
    score: number;
    metadata: JsonValue;
}
export type MetadataFilter = {
    op: "eq";
    path: string;
    value: JsonValue;
} | {
    op: "gt" | "gte" | "lt" | "lte";
    path: string;
    value: number;
} | {
    op: "in";
    path: string;
    values: JsonValue[];
} | {
    op: "and" | "or";
    filters: MetadataFilter[];
} | {
    op: "not";
    filter: MetadataFilter;
};
export declare function vectorStoreUpsert(config: VectorStoreConfig, collection: string, record: VectorRecord): Promise<void>;
export declare function vectorStoreSearch(config: VectorStoreConfig, collection: string, scope: string, vector: number[], limit?: number): Promise<VectorHit[]>;
export declare function vectorStoreSearchFiltered(config: VectorStoreConfig, collection: string, scope: string, vector: number[], filter: MetadataFilter | undefined, limit?: number): Promise<VectorHit[]>;
export declare function vectorStoreDelete(config: VectorStoreConfig, collection: string, scope: string, recordId: number): Promise<void>;
export declare function kvStorePut(config: KvStoreConfig, key: string, value: JsonValue, ttlSeconds?: number): Promise<void>;
export declare function kvStoreGet(config: KvStoreConfig, key: string): Promise<JsonValue | null>;
export interface KvEntry {
    value: JsonValue;
    revision: string;
}
export declare function kvStoreGetWithRevision(config: KvStoreConfig, key: string): Promise<KvEntry | null>;
export declare function kvStoreCompareAndSet(config: KvStoreConfig, key: string, revision: string, value: JsonValue, ttlSeconds?: number): Promise<boolean>;
/** Atomically add to a JSON integer, starting at zero for an absent key. */
export declare function kvStoreIncrement(config: KvStoreConfig, key: string, delta: number, ttlSeconds?: number): Promise<number>;
export interface KvChange {
    key: string;
    kind: "put" | "remove";
}
export declare function kvWatchOpen(config: KvStoreConfig, prefix?: string): Promise<string>;
export declare function kvWatchReceive(watchId: string, timeoutMs?: number): Promise<KvChange | null>;
export declare function kvWatchClose(watchId: string): Promise<void>;
/** Remove a key from the selected KV namespace. */
export declare function kvStoreDelete(config: KvStoreConfig, key: string): Promise<void>;
/** List distinct keys matching a literal prefix in ascending byte order. */
export declare function kvStoreListKeys(config: KvStoreConfig, prefix?: string, limit?: number): Promise<string[]>;
export interface QueueDelivery {
    delivery_id: string;
    payload: Uint8Array;
    attempts: number;
}
export interface QueueCursor {
    contract_version: number;
    backend: QueueConfig["backend"];
    namespace: string;
    position: string;
}
export interface QueueReplayRecord {
    cursor: QueueCursor;
    payload: Uint8Array;
}
export interface QueueReplayPage {
    records: QueueReplayRecord[];
    next_cursor: QueueCursor | null;
}
export declare function queueEnqueue(config: QueueConfig, payload: Uint8Array): Promise<string>;
/** Enqueue once per idempotency key within QueueConfig's deduplication window (default 120 seconds). */
export declare function queueEnqueueIdempotent(config: QueueConfig, payload: Uint8Array, idempotencyKey: string): Promise<string>;
/** Read up to 1000 retained jobs after a cursor without changing consumer offsets. */
export declare function queueReplayAfter(config: QueueConfig, cursor?: QueueCursor | null, limit?: number): Promise<QueueReplayPage>;
export declare function queueReceive(config: QueueConfig, consumer: string, group: string, timeoutMs?: number): Promise<QueueDelivery | null>;
export declare function queueReceiveDeadLetter(config: QueueConfig, consumer: string, group: string, timeoutMs?: number): Promise<QueueDelivery | null>;
export declare function queueAck(deliveryId: string): Promise<void>;
/** Reject a delivery and request redelivery after a delay up to the visibility timeout. */
export declare function queueNack(deliveryId: string, delayMs?: number): Promise<void>;
/** Drop a handle without ACK so the provider may redeliver after its visibility timeout. */
export declare function queueRelease(deliveryId: string): void;
export declare function pubsubPublish(config: PubSubConfig, topic: string, payload: Uint8Array): Promise<void>;
export declare function pubsubSubscribe(config: PubSubConfig, topic: string): Promise<string>;
/** Subscribe with NATS-style `*` (one segment) and final `>` (one or more). */
export declare function pubsubSubscribePattern(config: PubSubConfig, pattern: string): Promise<string>;
export declare function pubsubReceive(subscriptionId: string, timeoutMs?: number): Promise<Uint8Array | null>;
export declare function pubsubUnsubscribe(subscriptionId: string): void;
/** Validate selections without opening a connection or claiming availability. */
export declare function validateStorageSelection(selection: StorageSelection): StorageSelection;
export type ScoreDirection = "lower_is_closer" | "higher_is_closer";
export interface BackendCapabilities {
    kind: "sql" | "vector" | "kv" | "queue" | "pubsub" | "graph";
    backend: string;
    implemented: string[];
    not_implemented: string[];
    ttl?: boolean;
    score_direction?: ScoreDirection;
    durable?: boolean;
    notes: string[];
}
export interface StorageCapabilities {
    contract_version: number;
    backends: BackendCapabilities[];
}
/** Describe the adapters behind a selection; no service is contacted. */
export declare function storageCapabilities(selection: StorageSelection): StorageCapabilities;
export type ServicesLibraryKind = "skills" | "mcp" | "memory-buckets";
export interface ServicesCatalogConfig {
    base_url: string;
    token: string;
    account_id: string;
    scope: string;
    directory: string;
}
export type ServicesCatalogOperation = {
    operation: "account" | "organizations" | "installed";
} | {
    operation: "list";
    kind: ServicesLibraryKind;
    query?: string | null;
} | {
    operation: "install";
    kind: ServicesLibraryKind;
    slug: string;
    version: string;
};
/** Access the Services catalog with an explicitly identified account and cache. */
export declare function servicesCatalog(config: ServicesCatalogConfig, operation: ServicesCatalogOperation): Promise<JsonValue>;
/** Execute one portable graph operation or a parameterized FalkorDB Cypher query. */
export declare function graphStoreOperation(config: GraphStoreConfig, operation: Record<string, JsonValue>): Promise<JsonValue>;
export interface LedgerDraft {
    scope: string;
    aggregate: string;
    event_id: string;
    idempotency_key: string;
    event_type: string;
    payload: JsonValue;
    expected_version: number;
}
export interface LedgerEvent extends Omit<LedgerDraft, "expected_version"> {
    sequence: number;
}
export interface RunReservation {
    scope: string;
    thread_id: string;
    turn_id: string;
    run_id: string;
    idempotency_key: string;
    request: JsonValue;
}
export interface LedgerCheckpoint {
    contract_version: number;
    scope: string;
    aggregate: string;
    checkpoint_id: string;
    sequence: number;
    state: JsonValue;
}
export interface CheckpointedLedgerEvent {
    event: LedgerEvent;
    checkpoint: LedgerCheckpoint;
}
export declare function sqliteAdmitRun(path: string, reservation: RunReservation, event: LedgerDraft): Promise<{
    reservation: RunReservation;
    event: LedgerEvent;
}>;
/** Atomically reserve a run and persist its initial planned lifecycle state. */
export declare function sqliteRunAdmit(path: string, scope: string, identity: RunIdentity, request: JsonValue): Promise<DurableRunAdmission>;
/**
 * Mirror a run's durable history into a conversation without duplicates.
 * Returns only the events appended by this call.
 */
export declare function sqliteRunSyncConversationEvents(path: string, scope: string, conversationId: string, runId: string, timestampMs: number): Promise<ConversationEvent[]>;
/** Load the latest persisted lifecycle state for a run. */
export declare function sqliteRunLoadLatest(path: string, scope: string, runId: string): Promise<DurableRunLifecycleState | null>;
/** Persist a lifecycle transition with optimistic concurrency. */
export declare function sqliteRunTransition(path: string, scope: string, state: DurableRunLifecycleState, nextStatus: RunStatus, operationId: string): Promise<DurableRunTransition>;
/** Persist report, policy, verdict and the resulting lifecycle transition atomically. */
export declare function sqliteRunVerify(path: string, scope: string, state: DurableRunLifecycleState, report: VerificationReport, policy: EvidenceDispositionPolicy, operationId: string): Promise<DurableRunVerification>;
export declare function sqliteReserveRun(path: string, reservation: RunReservation): Promise<RunReservation>;
export declare function sqliteSaveCheckpoint(path: string, checkpoint: LedgerCheckpoint): Promise<LedgerCheckpoint>;
export declare function sqliteLatestCheckpoint(path: string, scope: string, aggregate: string): Promise<LedgerCheckpoint | null>;
/** The host must authorize the scope and redact payloads before persistence. */
export declare function sqliteLedgerAppend(path: string, event: LedgerDraft): Promise<LedgerEvent>;
/** Atomically append a ledger event and its immutable recovery snapshot. */
export declare function sqliteLedgerAppendCheckpointed(path: string, event: LedgerDraft, checkpointId: string, state: JsonValue): Promise<CheckpointedLedgerEvent>;
/** Persist initial loop state before the first model request. */
export declare function sqliteModelToolLoopStart(path: string, scope: string, runId: string, turnId: string, settings: ModelToolLoopSettings, operationId: string): Promise<DurableModelToolLoopState>;
export declare function sqliteModelToolLoopLoad(path: string, scope: string, runId: string, turnId: string): Promise<DurableModelToolLoopState | null>;
/** Commit pending tool calls before returning an execute_tools action. */
export declare function sqliteModelToolLoopAcceptModelTurn(path: string, scope: string, state: DurableModelToolLoopState, completion: ChatCompletion, dispatch: ToolDispatch, operationId: string): Promise<DurableModelToolLoopTransition>;
/** Commit an adapter result before allowing the host to continue the loop. */
export declare function sqliteModelToolLoopSubmitToolResult(path: string, scope: string, state: DurableModelToolLoopState, result: ToolResult, operationId: string): Promise<DurableModelToolLoopTransition>;
export declare function sqliteModelToolLoopRecover(path: string, scope: string, state: DurableModelToolLoopState, operationId: string): Promise<DurableModelToolLoopTransition>;
/** Persist cancellation before the host interrupts active tool adapters. */
export declare function sqliteModelToolLoopCancel(path: string, scope: string, state: DurableModelToolLoopState, operationId: string): Promise<DurableModelToolLoopTransition>;
export declare function sqliteModelToolLoopReconcileToolResult(path: string, scope: string, state: DurableModelToolLoopState, result: ToolResult, operationId: string): Promise<DurableModelToolLoopTransition>;
/** Evaluate and durably attach gate evidence to a completed model/tool loop. */
export declare function sqliteModelToolLoopVerify(path: string, scope: string, state: DurableModelToolLoopState, report: VerificationReport, policy: EvidenceDispositionPolicy, operationId: string): Promise<DurableModelToolLoopState>;
/** Persist a host-compiled policy snapshot before any tool dispatch. */
export declare function sqliteToolPolicySave(path: string, scope: string, run: RunLifecycle, snapshot: PolicySnapshot, operationId: string, nowMs: number): Promise<DurableToolPolicyState>;
export declare function sqliteToolPolicyLoad(path: string, scope: string, runId: string, turnId: string): Promise<DurableToolPolicyState | null>;
/** Persist approval requests before returning them to the host for authentication. */
export declare function sqliteToolPolicyAuthorize(path: string, scope: string, state: DurableToolPolicyState, run: RunLifecycle, completion: ChatCompletion, contracts: ToolContract[], settings: ToolDispatchSettings, operationId: string, nowMs: number): Promise<DurablePolicyEvaluation>;
/** Store a grant already authenticated by the consuming host. */
export declare function sqliteToolPolicyRecordApproval(path: string, scope: string, state: DurableToolPolicyState, request: ApprovalRequest, grant: ApprovalGrant, operationId: string, nowMs: number): Promise<DurableToolPolicyState>;
export interface DurableLedgerAppend {
    event: LedgerEvent;
    mirror: "synchronized" | "pending" | "conflict";
}
/** SQLite is committed first; PostgreSQL is a retryable projection. */
export declare function resilientLedgerAppend(path: string, event: LedgerDraft, postgresUrl?: string): Promise<DurableLedgerAppend>;
/** Retry a bounded batch of committed local events in their PostgreSQL projection. */
export declare function resilientLedgerFlushOutbox(path: string, limit?: number, postgresUrl?: string): Promise<number>;
/** Exact count of locally committed events not yet projected to PostgreSQL. */
export declare function resilientLedgerPendingCount(path: string): Promise<bigint>;
/** Rebuild and verify PostgreSQL rows from SQLite; pause writers first. */
export declare function resilientLedgerRebuildProjection(path: string, postgresUrl?: string): Promise<{
    projected: number;
    expected: {
        aggregates: number;
        events: number;
        checkpoints: number;
        reservations: number;
        admissions: number;
    };
    observed: {
        aggregates: number;
        events: number;
        checkpoints: number;
        reservations: number;
        admissions: number;
    };
}>;
export declare function sqliteLedgerRead(path: string, scope: string, aggregate: string, after?: number, limit?: number): Promise<LedgerEvent[]>;
export interface LedgerBackupReport {
    schema_version: number;
    events: number;
    bytes: number;
}
/** Snapshot a live ledger while writers keep committing; never overwrites. */
export declare function sqliteLedgerBackupOnline(path: string, destination: string): Promise<LedgerBackupReport>;
/** Copy a ledger the host has quiesced; rejects with a busy error if a writer is active. */
export declare function sqliteLedgerBackupOffline(path: string, destination: string): Promise<LedgerBackupReport>;
/** Check integrity and schema version of a ledger backup file. */
export declare function sqliteLedgerVerifyBackup(path: string): Promise<LedgerBackupReport>;
/**
 * Restore a verified backup. The host must have stopped every writer; with
 * `replace` the previous file is kept as `<destination>.replaced`.
 */
export declare function sqliteLedgerRestore(backup: string, destination: string, replace?: boolean): Promise<LedgerBackupReport>;
export type SkillPackage = {
    contract_version: number;
    name: string;
    version: string;
    kind: "skill" | "recipe";
    instructions: string;
    dependencies: Record<string, string>;
    integrity: string;
};
/** Convert a SKILL.md document into a validated Engine package. */
export declare function importSkillMarkdown(document: string, kind?: "skill" | "recipe"): SkillPackage;
export type ImportedOAuthToken = {
    access_token: string;
    refresh_token: string | null;
    expires_at_ms: number | null;
    refresh_pending?: boolean;
};
/** Convert one authenticated account's legacy OAuth variables without persisting them. */
export declare function importVectoraOAuthVariables(tokenVariable: string, variables: Record<string, string>): ImportedOAuthToken | null;
/** Validate installed skill dependencies and return dependency order. */
export declare function validateInstalledSkills(candidates: Record<string, [string, Record<string, string>]>): string[];
/** Version of the experimental run lifecycle contract. */
export declare const runContractVersion: () => number;
/** Version of verification result and gate decision contracts. */
export declare const evidenceGateContractVersion: () => number;
/** Evaluate consumer-provided required checks and redacted evidence. */
export declare function evaluateVerification(report: VerificationReport, policy: EvidenceDispositionPolicy): GateEvaluation;
/** Create a validated planned run snapshot; durability is caller-owned. */
export declare function createRun(identity: RunIdentity): RunLifecycle;
export declare function hostIdentityContractVersion(): number;
export declare function validateHostIdentityContext(context: HostIdentityContext, nowMs?: number): HostIdentityContext;
export declare function conversationEventContractVersion(): number;
/** Validate a conversation event through the canonical Rust contract. */
export declare function validateConversationEvent(event: ConversationEvent): ConversationEvent;
/** A conversation event before the store assigns its sequence. */
export type ConversationEventDraft = Omit<ConversationEvent, "sequence">;
/** Position after which the next history page starts. */
export interface ConversationCursor {
    contract_version: number;
    scope: string;
    conversation_id: string;
    after_sequence: number;
}
/** Inclusive range of sequences that are not stored; never treat as delivered. */
export interface ConversationGap {
    from_sequence: number;
    to_sequence: number;
}
export interface ConversationHistoryPage {
    events: ConversationEvent[];
    /** Missing sequences found while reading; always empty unless `tolerant`. */
    gaps: ConversationGap[];
    /** Cursor for the following page; equals the request cursor when empty. */
    next_cursor: ConversationCursor;
    /** Highest sequence stored for the conversation when the page was read. */
    latest_sequence: number;
}
export declare function conversationStoreContractVersion(): number;
/**
 * Append a conversation event. The store assigns the sequence; retrying a
 * draft with the same `event_id` and content returns the stored event.
 */
export declare function sqliteConversationAppendEvent(path: string, scope: string, draft: ConversationEventDraft): Promise<ConversationEvent>;
/** Read one page of conversation history after an optional cursor. */
export declare function sqliteConversationHistory(path: string, scope: string, conversationId: string, options?: {
    cursor?: ConversationCursor;
    limit?: number;
    /** Report missing sequences in `gaps` instead of failing. */
    tolerant?: boolean;
}): Promise<ConversationHistoryPage>;
/** Cursor that resumes right after a stored `event_id` (reconnection dedup). */
export declare function sqliteConversationCursorAfterEvent(path: string, scope: string, conversationId: string, eventId: string): Promise<ConversationCursor>;
/** Apply a deterministic lifecycle transition to the supplied snapshot. */
export declare function transitionRun(lifecycle: RunLifecycle, nextStatus: RunStatus): RunLifecycle;
export declare const toolContractVersion: () => number;
export declare const toolDispatchContractVersion: () => number;
export declare const toolPolicyContractVersion: () => number;
/** Validate a model turn and prepare default-deny tool decisions in Rust. */
export declare function prepareToolDispatch(lifecycle: RunLifecycle, completion: ChatCompletion, contracts: ToolContract[], settings?: ToolDispatchSettings): ToolDispatch;
/** Enforce a run-bound policy before adapters can execute model tool calls. */
export declare function authorizeToolDispatch(lifecycle: RunLifecycle, completion: ChatCompletion, contracts: ToolContract[], snapshot: PolicySnapshot, grants?: ApprovalGrant[], nowMs?: number, settings?: ToolDispatchSettings): PolicyEvaluation;
/** Enforce explicit host grants and run/policy binding before tool dispatch. */
export declare function authorizeToolDispatchWithIdentity(lifecycle: RunLifecycle, completion: ChatCompletion, contracts: ToolContract[], snapshot: PolicySnapshot, identity: HostIdentityContext, approvals?: ApprovalGrant[], nowMs?: number, settings?: ToolDispatchSettings): PolicyEvaluation;
/** Build provider-visible tool schemas from the validated Rust contracts. */
export declare function toolChatDefinitions(contracts: ToolContract[]): ToolDefinition[];
/** Validate a tool result against its declared output schema before persistence or model exposure. */
export declare function validateToolResultOutput(contract: ToolContract, result: ToolResult): void;
export declare const modelToolLoopContractVersion: () => number;
export declare const toolResultContractVersion: () => number;
/** Convert a typed tool result to the canonical chat message through Rust. */
export declare function toolResultToChatMessage(result: ToolResult): JsonValue;
export declare function startModelToolLoop(runId: string, turnId: string, settings?: ModelToolLoopSettings): ModelToolLoopState;
export declare function acceptModelTurn(state: ModelToolLoopState, completion: ChatCompletion, dispatch: ToolDispatch): ModelToolLoopTransition;
export declare function submitToolResult(state: ModelToolLoopState, result: ToolResult): ModelToolLoopTransition;
/** Require host reconciliation for pending calls after restart; never replays tools. */
export declare function recoverModelToolLoop(state: ModelToolLoopState): ModelToolLoopTransition;
/** Request cancellation; adapters listed by the action should be interrupted by the host. */
export declare function cancelModelToolLoop(state: ModelToolLoopState): ModelToolLoopTransition;
/** Record a host-confirmed outcome for one interrupted invocation. */
export declare function reconcileToolResult(state: ModelToolLoopState, result: ToolResult): ModelToolLoopTransition;
export declare const embeddingContractVersion: () => number;
export declare const rerankContractVersion: () => number;
/**
 * Read the Rust runtime contract versions exposed by this native binding.
 * Hosts use this snapshot to gate capabilities without guessing compatibility.
 */
export interface EngineContractSnapshot {
    contract_version: 2;
    chat: number;
    embeddings: number;
    reranking: number;
    runs: number;
    verification: number;
    tools: number;
    tool_dispatch: number;
    tool_policy: number;
    model_tool_loop: number;
    tool_result: number;
}
export declare function engineContractSnapshot(): EngineContractSnapshot;
export declare function embed(settings: EmbeddingSettings, request: EmbeddingRequest): Promise<EmbeddingResponse>;
export declare function fallbackEmbed(settings: FallbackEmbeddingSettings, request: EmbeddingRequest): Promise<EmbeddingResponse>;
export declare function rerank(settings: RerankSettings, request: RerankRequest): Promise<RerankResponse>;
export declare function fallbackRerank(settings: FallbackRerankSettings, request: RerankRequest): Promise<RerankResponse>;
/** Version of the shared Rust batch transcription contract. */
export declare const transcriptionContractVersion: () => number;
export declare const imageGenerationContractVersion: () => number;
/** Generate images; transient bytes are returned by default. */
export declare function generateImage(settings: ImageGenerationSettings, request: ImageGenerationRequest, mediaContext?: MediaExecutionContext): Promise<ImageGenerationResponse>;
/** Transcribe a temporary asset using the consumer-owned asset map. */
export declare function transcribeEphemeral(settings: TranscriptionSettings, request: TranscriptionRequest, mediaContext?: MediaExecutionContext): Promise<TranscriptionResponse>;
/** Version of the canonical Rust chat contract. */
export declare const chatContractVersion: () => number;
/** Prepare content manually with the same Rust resolver used by chat clients. */
export declare function prepareChatContent(provider: string, model: string, parts: JsonValue[], context: MediaExecutionContext): Promise<PreparedContent>;
/** Assemble a complete provider event sequence using the canonical Rust core. */
export declare function assembleTurn(settings: TurnAccumulatorSettings, events: ChatEvent[]): ChatCompletion;
/** Complete a request using a native provider protocol via the Rust core. */
export declare function nativeChatComplete(settings: NativeChatSettings, request: ChatRequest, mediaContext?: MediaExecutionContext): Promise<ChatCompletion>;
export declare function nativeChatCompleteEphemeral(settings: NativeChatSettings, request: EphemeralChatRequest, mediaContext?: MediaExecutionContext): Promise<ChatCompletion>;
/** Complete with an explicit ordered fallback list implemented by Rust. */
export declare function fallbackChatComplete(settings: FallbackChatSettings, request: ChatRequest, mediaContext?: MediaExecutionContext): Promise<ChatCompletion>;
export declare function fallbackChatCompleteEphemeral(settings: FallbackChatSettings, request: EphemeralChatRequest, mediaContext?: MediaExecutionContext): Promise<ChatCompletion>;
/** Execute one chat completion in the canonical Rust implementation. */
export declare function chatComplete(settings: OpenAiCompatibleSettings, request: ChatRequest, mediaContext?: MediaExecutionContext): Promise<ChatCompletion>;
export declare function chatCompleteEphemeral(settings: OpenAiCompatibleSettings, request: EphemeralChatRequest, mediaContext?: MediaExecutionContext): Promise<ChatCompletion>;
/** Probe the llama-server `/health` endpoint using the canonical Rust profile. */
export declare function llamaServerHealth(settings: LlamaServerSettings): Promise<LlamaServerHealth>;
/** Create text embeddings through llama-server `/v1/embeddings`. */
export declare function llamaServerEmbed(settings: LlamaServerSettings, request: EmbeddingRequest): Promise<EmbeddingResponse>;
/** Create transient multimodal embeddings from consumer-owned media assets. */
export declare function llamaServerEmbedEphemeral(settings: LlamaServerSettings, request: EphemeralLlamaServerEmbeddingRequest, mediaContext: MediaExecutionContext): Promise<EmbeddingResponse>;
/** Rerank transient text and image assets with llama-server's Jina endpoint. */
export declare function llamaServerRerankEphemeral(settings: LlamaServerSettings, request: EphemeralLlamaServerRerankRequest, mediaContext: MediaExecutionContext): Promise<RerankResponse>;
/** Read model metadata from `/v1/models`; returned modalities are raw server metadata. */
export declare function llamaServerModels(settings: LlamaServerSettings): Promise<LlamaServerModelList>;
/** Convert `/v1/models` metadata into the resolver's model-specific layer. */
export declare function llamaServerModelMediaCapabilities(model: LlamaServerModel): LlamaServerModelMediaCapabilities;
/** Answer typed questions through llama-server's non-streaming `/v1/systemone`. */
export declare function llamaServerDecide(settings: LlamaServerSettings, request: DecisionRequest): Promise<DecisionResponse>;
/** Probe the standalone Laya `/health` endpoint. */
export declare function layaHealth(settings: LayaSettings): Promise<LayaHealth>;
export type DecisionPurpose = "tool_risk" | "task_routing" | "subagent_routing" | "goal_progress" | "context_retention" | "evidence_support" | "retry_disposition";
export type DecisionMode = "shadow" | "advisory" | "enforced";
export interface DecisionRule {
    provider: string;
    model?: string | null;
    mode: DecisionMode;
    min_confidence: number;
    timeout_ms: number;
    allow_remote?: boolean;
    on_failure: "abstain" | "require_human";
}
export interface DecisionConfig {
    providers: Record<string, {
        remote?: boolean;
        client: {
            protocol: "laya" | "llama_server";
            settings: LayaSettings | LlamaServerSettings;
        };
    }>;
    rules: Partial<Record<DecisionPurpose, DecisionRule>>;
}
export type DecisionValue = {
    kind: "choice";
    choice: string;
    confidence: number;
    probabilities: Record<string, number>;
} | {
    kind: "score";
    score: number;
    confidence: number;
    probabilities: number[];
} | {
    kind: "noul";
    probability: number;
};
export interface DecisionEvaluation {
    audit: {
        purpose: DecisionPurpose;
        provider: string | null;
        model: string | null;
        mode: DecisionMode | null;
        status: string;
        confidence: number | null;
        elapsed_ms: number;
        require_human: boolean;
    };
    answers: Record<string, DecisionValue> | null;
    observed_answers: Record<string, DecisionValue> | null;
}
export declare function decisionEvaluate(config: DecisionConfig, purpose: DecisionPurpose, request: DecisionRequest): Promise<DecisionEvaluation>;
/** Send a typed decision to Laya's native, text-only `/v1/systemone` API. */
export declare function layaDecide(settings: LayaSettings, request: DecisionRequest): Promise<DecisionResponse>;
/** Send a decision request with transient media assets. */
export declare function llamaServerDecideEphemeral(settings: LlamaServerSettings, request: EphemeralDecisionRequest, mediaContext?: MediaExecutionContext): Promise<DecisionResponse>;
/** Buffered synthesis through llama-server v1.0.0 `/v1/audio/speech`. */
export declare function llamaServerSynthesize(settings: LlamaServerSettings, request: SpeechRequest): Promise<SpeechResponse>;
/** Buffered synthesis through the llama.cpp-specific `/tts` controls. */
export declare function llamaServerSynthesizeNative(settings: LlamaServerSettings, request: NativeSpeechRequest): Promise<SpeechResponse>;
/** Native `/tts` with transient speaker-reference audio. */
export declare function llamaServerSynthesizeNativeEphemeral(settings: LlamaServerSettings, request: EphemeralNativeSpeechRequest): Promise<SpeechResponse>;
/** Stream OpenAI-compatible TTS as bounded binary chunks. */
export declare function llamaServerSynthesizeStream(settings: LlamaServerSettings, request: SpeechRequest): Promise<LlamaServerSpeechStream>;
/** Stream native `/tts` output without buffering the complete audio. */
export declare function llamaServerSynthesizeNativeStream(settings: LlamaServerSettings, request: NativeSpeechRequest): Promise<LlamaServerSpeechStream>;
/** Native `/tts` stream with request-only speaker-reference audio. */
export declare function llamaServerSynthesizeNativeStreamEphemeral(settings: LlamaServerSettings, request: EphemeralNativeSpeechRequest): Promise<LlamaServerSpeechStream>;
export declare class LlamaServerSpeechStream implements AsyncIterable<Uint8Array> {
    private readonly id;
    readonly info: SpeechStreamInfo;
    constructor(id: string, info: SpeechStreamInfo);
    private finished;
    nextChunk(): Promise<Uint8Array | undefined>;
    cancel(): Promise<void>;
    close(): Promise<void>;
    [Symbol.asyncIterator](): AsyncGenerator<Uint8Array>;
}
/** Opens a live PCM16 session for ASR or realtime conversation. */
export declare function llamaServerRealtimeStart(settings: LlamaServerSettings, request: RealtimeSessionRequest): Promise<LlamaServerRealtimeSession>;
export declare class LlamaServerRealtimeSession {
    private readonly id;
    constructor(id: string);
    sendAudio(pcm16Mono: Uint8Array): Promise<void>;
    commitAudio(final?: boolean): Promise<void>;
    sendEvent(event: RealtimeEvent): Promise<void>;
    receive(): Promise<RealtimeEvent | undefined>;
    events(): AsyncGenerator<RealtimeEvent>;
    close(): Promise<void>;
}
/** Complete through llama-server, sharing media handling with the Rust core. */
export declare function llamaServerChatComplete(settings: LlamaServerSettings, request: ChatRequest, mediaContext?: MediaExecutionContext): Promise<ChatCompletion>;
export declare function llamaServerChatCompleteEphemeral(settings: LlamaServerSettings, request: EphemeralChatRequest, mediaContext?: MediaExecutionContext): Promise<ChatCompletion>;
/**
 * Pull a backpressured stream from Rust. Returning early or aborting iteration
 * cancels the native task and drops its HTTP response body.
 */
export declare function chatStream(settings: OpenAiCompatibleSettings, request: ChatRequest, mediaContext?: MediaExecutionContext): AsyncGenerator<ChatEvent>;
export declare function chatStreamEphemeral(settings: OpenAiCompatibleSettings, request: EphemeralChatRequest, mediaContext?: MediaExecutionContext): AsyncGenerator<ChatEvent>;
/** Stream llama-server events; returning early cancels the underlying HTTP request. */
export declare function llamaServerChatStream(settings: LlamaServerSettings, request: ChatRequest, mediaContext?: MediaExecutionContext): AsyncGenerator<ChatEvent>;
export declare function llamaServerChatStreamEphemeral(settings: LlamaServerSettings, request: EphemeralChatRequest, mediaContext?: MediaExecutionContext): AsyncGenerator<ChatEvent>;
/** Stream a native provider; stopping iteration cancels the Rust HTTP request. */
export declare function nativeChatStream(settings: NativeChatSettings, request: ChatRequest, mediaContext?: MediaExecutionContext): AsyncGenerator<ChatEvent>;
export declare function nativeChatStreamEphemeral(settings: NativeChatSettings, request: EphemeralChatRequest, mediaContext?: MediaExecutionContext): AsyncGenerator<ChatEvent>;
/** Stream from an explicit fallback list; partial provider output is not replayed. */
export declare function fallbackChatStream(settings: FallbackChatSettings, request: ChatRequest, mediaContext?: MediaExecutionContext): AsyncGenerator<ChatEvent>;
export declare function fallbackChatStreamEphemeral(settings: FallbackChatSettings, request: EphemeralChatRequest, mediaContext?: MediaExecutionContext): AsyncGenerator<ChatEvent>;
export {};
