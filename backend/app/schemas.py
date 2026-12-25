import re
from datetime import datetime
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, StringConstraints, field_validator

USERNAME_RE = re.compile(r"^[a-z0-9][a-z0-9._-]{2,31}$")
HEX_COLOR = r"^#[0-9a-fA-F]{6}$"


class LoginRequest(BaseModel):
    username: str = Field(min_length=1, max_length=64)
    password: str = Field(min_length=1, max_length=128)

    @field_validator("username")
    @classmethod
    def _lower(cls, v: str) -> str:
        return v.strip().lower()


class NewAccount(BaseModel):
    username: str
    password: str = Field(min_length=8, max_length=128)

    @field_validator("username")
    @classmethod
    def _valid_username(cls, v: str) -> str:
        v = v.strip().lower()
        if not USERNAME_RE.match(v):
            raise ValueError(
                "Username must be 3 to 32 characters: letters, numbers, dots, dashes or underscores."
            )
        return v


class RegisterManager(NewAccount):
    business_name: str = Field(min_length=1, max_length=120)


class PasswordReset(BaseModel):
    password: str = Field(min_length=8, max_length=128)


class ForgotPasswordReset(BaseModel):
    username: str = Field(min_length=1, max_length=64)
    recovery_code: str = Field(min_length=8, max_length=64)
    new_password: str = Field(min_length=8, max_length=128)

    @field_validator("username")
    @classmethod
    def _lower(cls, v: str) -> str:
        return v.strip().lower()


class ResetPasswordResponse(BaseModel):
    recovery_code: str


class UserOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: str
    username: str
    role: Literal["manager", "member"]
    created_at: datetime


class AuthResponse(BaseModel):
    access_token: str
    token_type: str = "bearer"
    user: UserOut
    recovery_code: str | None = None


class BusinessSettings(BaseModel):
    """Everything the document manager can customise."""

    name: str = Field(min_length=1, max_length=120)

    # Assistant identity
    bot_name: str = Field(default="Assistant", min_length=1, max_length=40)
    accent_color: str = Field(default="#1f7a63", pattern=HEX_COLOR)
    welcome_message: str = Field(default="", max_length=500)
    starter_questions: list[Annotated[str, StringConstraints(strip_whitespace=True, max_length=200)]] = Field(
        default_factory=list, max_length=4
    )

    # Behaviour
    tone: str = Field(default="Professional", max_length=40)
    language: str = Field(default="", max_length=40)  # empty = reply in the question's language
    instructions: str = Field(default="", max_length=2000)
    fallback_message: str = Field(default="", max_length=500)
    top_k: int = Field(default=4, ge=1, le=10)
    temperature: float = Field(default=0.0, ge=0.0, le=1.0)
    show_sources: bool = True

    # Access
    allow_signup: bool = True

    @field_validator("starter_questions")
    @classmethod
    def _drop_blank(cls, v: list[str]) -> list[str]:
        return [q for q in v if q]


class BusinessOut(BusinessSettings):
    model_config = ConfigDict(from_attributes=True)
    id: str
    slug: str


class PublicBusiness(BaseModel):
    """What the chat page may see. Never includes instructions or retrieval settings."""

    model_config = ConfigDict(from_attributes=True)
    slug: str
    name: str
    bot_name: str
    accent_color: str
    welcome_message: str
    starter_questions: list[str]
    allow_signup: bool


class SessionOut(BaseModel):
    user: UserOut
    business: PublicBusiness


class DocumentInfo(BaseModel):
    doc_id: str
    filename: str
    chunks: int
    uploaded_at: str


class UploadError(BaseModel):
    filename: str
    detail: str


class UploadResult(BaseModel):
    ingested: list[DocumentInfo]
    errors: list[UploadError]


class UrlIngestRequest(BaseModel):
    url: str = Field(min_length=8, max_length=2048)


class SourceInfo(BaseModel):
    filename: str
    page: int | None = None
    chunk: int | None = None
    snippet: str
    content: str | None = None


class HistoryMessage(BaseModel):
    role: Literal["user", "assistant"]
    content: str
    sources: list[SourceInfo] | None = None
    followups: list[str] | None = None
    error: bool = False
    rating: Literal["up", "down"] | None = None


class ConversationCreate(BaseModel):
    title: str = Field(min_length=1, max_length=160)


class ConversationSummary(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: str
    title: str
    created_at: datetime
    updated_at: datetime


class ConversationOut(ConversationSummary):
    messages: list[HistoryMessage]


class ChatRequest(BaseModel):
    message: str = Field(min_length=1, max_length=4000)
    history: list[HistoryMessage] = []
    conversation_id: str | None = None


class SummarizeRequest(BaseModel):
    messages: list[HistoryMessage] = Field(min_length=1, max_length=60)


class SummarizeOut(BaseModel):
    summary: str


class FeedbackSubmit(BaseModel):
    conversation_id: str | None = None
    message_index: int | None = Field(default=None, ge=0)
    question: str = Field(min_length=1, max_length=4000)
    answer: str = Field(min_length=1, max_length=20000)
    rating: Literal["up", "down"]


class FeedbackItemOut(BaseModel):
    id: str
    username: str
    question: str
    answer: str
    rating: Literal["up", "down", "unanswered"]
    created_at: datetime


class FeedbackSummaryOut(BaseModel):
    total_up: int
    total_down: int
    total_unanswered: int
    items: list[FeedbackItemOut]


class EvalCaseCreate(BaseModel):
    question: str = Field(min_length=1, max_length=2000)
    expected_answer: str = Field(min_length=1, max_length=4000)
    expected_source: str = Field(default="", max_length=255)


class EvalCaseOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: str
    question: str
    expected_answer: str
    expected_source: str
    created_at: datetime


class EvalCaseResult(BaseModel):
    id: str
    question: str
    expected_answer: str
    expected_source: str
    actual_answer: str
    retrieved_sources: list[str]
    answer_score: float
    source_hit: bool | None
    passed: bool
    latency_ms: int


class EvalRunOut(BaseModel):
    total: int
    passed: int
    pass_rate: float
    source_recall: float | None
    avg_latency_ms: int
    results: list[EvalCaseResult]
