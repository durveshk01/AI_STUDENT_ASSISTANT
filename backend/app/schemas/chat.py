import json
from pydantic import BaseModel, ConfigDict, field_validator
from datetime import datetime
from typing import Any, List, Optional

class Source(BaseModel):
    document_id: str
    document_name: str
    page_number: int | None

class MessageBase(BaseModel):
    role: str
    content: str
    sources: Optional[List[Source]] = None

    @field_validator("sources", mode="before")
    @classmethod
    def parse_sources(cls, value: Any) -> Any:
        if isinstance(value, str):
            if not value.strip():
                return None
            try:
                parsed = json.loads(value)
                return parsed if isinstance(parsed, list) else None
            except json.JSONDecodeError:
                return None
        return value

class MessageCreate(MessageBase):
    pass

class MessageResponse(MessageBase):
    id: str
    created_at: datetime
    
    model_config = ConfigDict(from_attributes=True)

class ConversationBase(BaseModel):
    title: str
    subject_id: str | None = None

class ConversationCreate(ConversationBase):
    pass

class ConversationResponse(ConversationBase):
    id: str
    created_at: datetime
    updated_at: datetime | None = None
    messages: List[MessageResponse] = []

    model_config = ConfigDict(from_attributes=True)

class ChatRequest(BaseModel):
    conversation_id: str | None = None
    subject_id: str | None = None
    document_id: str | None = None
    query: str
