import type {
  AuthResponse,
  Business,
  BusinessSettings,
  ChatMessage,
  Conversation,
  ConversationSummary,
  DocInfo,
  EmailActionResponse,
  EvalCase,
  EvalRun,
  FeedbackSummary,
  PublicBusiness,
  RegisterPendingResponse,
  SessionInfo,
  Source,
  UploadResult,
  User,
  VerifyEmailResponse,
} from "./types";

const BASE = import.meta.env.VITE_API_URL ?? "/api";

// The dashboard and each shared chat page keep their own token, so signing in
// as a chat user never touches the document manager's session.
let tokenKey = "rag_token_manager";
export function setTokenScope(scope: string) {
  tokenKey = `rag_token_${scope}`;
}
export const tokenStore = {
  get: () => localStorage.getItem(tokenKey),
  set: (t: string) => localStorage.setItem(tokenKey, t),
  clear: () => localStorage.removeItem(tokenKey),
};

let onUnauthorized: (() => void) | null = null;
/** The active screen registers a callback so an expired token returns to its sign-in form. */
export function setUnauthorizedHandler(fn: () => void) {
  onUnauthorized = fn;
}

function authHeaders(): Record<string, string> {
  const token = tokenStore.get();
  return token ? { Authorization: `Bearer ${token}` } : {};
}

async function errorMessage(res: Response): Promise<string> {
  try {
    const body = await res.json();
    if (typeof body.detail === "string") return body.detail;
    if (Array.isArray(body.detail)) return body.detail.map((d: { msg: string }) => d.msg.replace(/^Value error, /, "")).join("; ");
  } catch {
    /* fall through */
  }
  return `Request failed (${res.status})`;
}

async function request<T>(path: string, init: RequestInit = {}, anonymous = false): Promise<T> {
  const hadToken = !anonymous && tokenStore.get() !== null;
  const res = await fetch(`${BASE}${path}`, {
    ...init,
    headers: { ...(anonymous ? {} : authHeaders()), ...(init.headers as Record<string, string> | undefined) },
  });
  if (res.status === 401 && hadToken) {
    tokenStore.clear();
    onUnauthorized?.();
  }
  if (!res.ok) throw new Error(await errorMessage(res));
  return res.status === 204 ? (undefined as T) : ((await res.json()) as T);
}

const json = (method: string, body: unknown): RequestInit => ({
  method,
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(body),
});

export const api = {
  // Document manager account (Gmail-based signup, verification, and password reset)
  register: (email: string, password: string, business_name: string) =>
    request<RegisterPendingResponse>("/auth/register", json("POST", { email, password, business_name }), true),
  login: (username: string, password: string) =>
    request<AuthResponse>("/auth/login", json("POST", { username, password }), true),
  verifyEmail: (token: string) =>
    request<VerifyEmailResponse>("/auth/verify-email", json("POST", { token }), true),
  resendManagerVerification: (email: string) =>
    request<EmailActionResponse>("/auth/resend-verification", json("POST", { email }), true),
  forgotManagerPassword: (email: string) =>
    request<EmailActionResponse>("/auth/forgot-password", json("POST", { email }), true),
  resetPasswordWithToken: (token: string, new_password: string) =>
    request<EmailActionResponse>("/auth/reset-password", json("POST", { token, new_password }), true),
  me: () => request<User>("/auth/me"),
  deleteBusiness: () => request<void>("/auth/me", { method: "DELETE" }),

  // Assistant settings (manager)
  getBusiness: () => request<Business>("/business"),
  updateBusiness: (data: BusinessSettings) => request<Business>("/business", json("PUT", data)),

  // People who may use the chat (manager)
  listMembers: () => request<User[]>("/members"),
  deleteMember: (id: string) => request<void>(`/members/${id}`, { method: "DELETE" }),

  // Shared chat page
  publicInfo: (slug: string) => request<PublicBusiness>(`/public/${slug}`, {}, true),
  publicLogin: (slug: string, username: string, password: string) =>
    request<AuthResponse>(`/public/${slug}/login`, json("POST", { username, password }), true),
  publicRegister: (slug: string, email: string, password: string) =>
    request<RegisterPendingResponse>(`/public/${slug}/register`, json("POST", { email, password }), true),
  publicResendVerification: (slug: string, email: string) =>
    request<EmailActionResponse>(`/public/${slug}/resend-verification`, json("POST", { email }), true),
  publicForgotPassword: (slug: string, email: string) =>
    request<EmailActionResponse>(`/public/${slug}/forgot-password`, json("POST", { email }), true),
  session: () => request<SessionInfo>("/session"),
  listConversations: () => request<ConversationSummary[]>("/conversations"),
  getConversation: (id: string) => request<Conversation>(`/conversations/${id}`),
  createConversation: (title: string) =>
    request<ConversationSummary>("/conversations", json("POST", { title })),
  renameConversation: (id: string, title: string) =>
    request<ConversationSummary>(`/conversations/${id}`, json("PATCH", { title })),
  deleteConversation: (id: string) =>
    request<void>(`/conversations/${id}`, { method: "DELETE" }),

  // Documents (manager only)
  listDocuments: () => request<DocInfo[]>("/documents"),
  uploadDocuments: (files: File[]) => {
    const form = new FormData();
    files.forEach((f) => form.append("files", f));
    return request<UploadResult>("/documents", { method: "POST", body: form });
  },
  ingestUrl: (url: string) => request<DocInfo>("/documents/url", json("POST", { url })),
  deleteDocument: (docId: string) => request<void>(`/documents/${docId}`, { method: "DELETE" }),

  // Feedback & analytics
  submitFeedback: (payload: {
    conversation_id?: string | null;
    message_index?: number;
    question: string;
    answer: string;
    rating: "up" | "down";
  }) => request<void>("/feedback", json("POST", payload)),
  getFeedback: () => request<FeedbackSummary>("/feedback"),
  deleteFeedback: (id: string) => request<void>(`/feedback/${id}`, { method: "DELETE" }),

  // Evaluation suite (manager)
  listEvals: () => request<EvalCase[]>("/evals"),
  createEval: (question: string, expected_answer: string, expected_source = "") =>
    request<EvalCase>("/evals", json("POST", { question, expected_answer, expected_source })),
  deleteEval: (id: string) => request<void>(`/evals/${id}`, { method: "DELETE" }),
  runEvals: () => request<EvalRun>("/evals/run", { method: "POST" }),

  // Speech-to-text transcription
  transcribeAudio: (audio: Blob, filename = "recording.webm") => {
    const form = new FormData();
    form.append("file", audio, filename);
    return request<{ text: string }>("/transcribe", { method: "POST", body: form });
  },

  // On-demand conversation summary
  summarizeChat: (messages: { role: "user" | "assistant"; content: string }[]) =>
    request<{ summary: string }>("/chat/summarize", json("POST", { messages })),
};

export interface ChatHandlers {
  onStatus?: (message: string) => void;
  onSources: (sources: Source[]) => void;
  onToken: (token: string) => void;
  onFollowups?: (questions: string[]) => void;
  onError: (message: string) => void;
}

type StreamEvent =
  | { type: "status"; message: string }
  | { type: "sources"; sources: Source[] }
  | { type: "token"; content: string }
  | { type: "followups"; questions: string[] }
  | { type: "error"; message: string }
  | { type: "done" };

/** POSTs the question and reads the NDJSON stream line by line. */
export async function streamChat(
  message: string,
  history: ChatMessage[],
  handlers: ChatHandlers,
  signal?: AbortSignal,
  conversationId?: string,
): Promise<void> {
  const init = json("POST", { message, history, conversation_id: conversationId });
  const res = await fetch(`${BASE}/chat`, {
    ...init,
    headers: { ...(init.headers as Record<string, string>), ...authHeaders() },
    signal,
  });
  if (res.status === 401) {
    tokenStore.clear();
    onUnauthorized?.();
  }
  if (!res.ok || !res.body) {
    handlers.onError(await errorMessage(res));
    return;
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";

  const dispatch = (line: string) => {
    if (!line.trim()) return;
    const event = JSON.parse(line) as StreamEvent;
    if (event.type === "status") handlers.onStatus?.(event.message);
    else if (event.type === "sources") handlers.onSources(event.sources);
    else if (event.type === "token") handlers.onToken(event.content);
    else if (event.type === "followups") handlers.onFollowups?.(event.questions);
    else if (event.type === "error") handlers.onError(event.message);
  };

  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split("\n");
    buffer = lines.pop() ?? "";
    lines.forEach(dispatch);
  }
  dispatch(buffer);
}
