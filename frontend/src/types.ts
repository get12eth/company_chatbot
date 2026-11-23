export type Role = "manager" | "member";

export interface User {
  id: string;
  username: string;
  role: Role;
  created_at: string;
}

export interface AuthResponse {
  access_token: string;
  token_type: string;
  user: User;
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
  snippet: string;
}

export interface ChatMessage {
  role: "user" | "assistant";
  content: string;
  sources?: Source[];
  error?: boolean;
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
