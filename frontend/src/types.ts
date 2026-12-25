export type Role = "manager" | "member";

export interface User {
  id: string;
  username: string;
  email?: string | null;
  email_verified?: boolean;
  role: Role;
  created_at: string;
}

export interface AuthResponse {
  access_token: string;
  token_type: string;
  user: User;
  recovery_code?: string | null;
}

export interface RegisterPendingResponse {
  message: string;
  email: string;
  email_sent: boolean;
}

export interface VerifyEmailResponse {
  message: string;
  role: Role;
  slug?: string | null;
}

export interface EmailActionResponse {
  message: string;
  email_sent?: boolean;
}

/** What the shared chat page may know about an assistant. */
export interface PublicBusiness {
  slug: string;
  name: string;
  bot_name: string;
  accent_color: string;
  welcome_message: string;
  starter_questions: string[];
  allow_signup: boolean;
}

export interface SessionInfo {
  user: User;
  business: PublicBusiness;
}

/** Everything the document manager can customise. */
export interface BusinessSettings {
  name: string;
  // Assistant identity
  bot_name: string;
  accent_color: string;
  welcome_message: string;
  starter_questions: string[];
  // Behaviour
  tone: string;
  language: string;
  instructions: string;
  fallback_message: string;
  top_k: number;
  temperature: number;
  show_sources: boolean;
  // Access
  allow_signup: boolean;
}

export interface Business extends BusinessSettings {
  id: string;
  slug: string;
}

export type Branding = Pick<PublicBusiness, "name" | "bot_name" | "welcome_message" | "starter_questions">;

export interface DocInfo {
  doc_id: string;
  filename: string;
  chunks: number;
  uploaded_at: string;
}

export interface UploadResult {
  ingested: DocInfo[];
  errors: { filename: string; detail: string }[];
}

export interface Source {
  filename: string;
  page: number | null;
  chunk?: number | null;
  snippet: string;
  content?: string | null;
}

export interface ChatMessage {
  role: "user" | "assistant";
  content: string;
  sources?: Source[];
  followups?: string[];
  error?: boolean;
  rating?: "up" | "down";
}

export interface FeedbackItem {
  id: string;
  username: string;
  question: string;
  answer: string;
  rating: "up" | "down" | "unanswered";
  created_at: string;
}

export interface FeedbackSummary {
  total_up: number;
  total_down: number;
  total_unanswered: number;
  items: FeedbackItem[];
}

export interface EvalCase {
  id: string;
  question: string;
  expected_answer: string;
  expected_source: string;
  created_at: string;
}

export interface EvalCaseResult {
  id: string;
  question: string;
  expected_answer: string;
  expected_source: string;
  actual_answer: string;
  retrieved_sources: string[];
  answer_score: number;
  source_hit: boolean | null;
  passed: boolean;
  latency_ms: number;
}

export interface EvalRun {
  total: number;
  passed: number;
  pass_rate: number;
  source_recall: number | null;
  avg_latency_ms: number;
  results: EvalCaseResult[];
}

export interface ConversationSummary {
  id: string;
  title: string;
  created_at: string;
  updated_at: string;
}

export interface Conversation extends ConversationSummary {
  messages: ChatMessage[];
}
