from typing import List
import os
from google import genai
from google.genai import types
from app.core.config import settings
from .provider import AIProvider


def _strip_json_fences(text: str) -> str:
    cleaned = text.strip()
    if cleaned.startswith("```"):
        lines = cleaned.splitlines()
        if len(lines) >= 3 and lines[-1].strip().startswith("```"):
            cleaned = "\n".join(lines[1:-1]).strip()
    return cleaned


class GeminiProvider(AIProvider):
    def __init__(self, api_key: str, generation_model: str | None = None):
        self.client = genai.Client(
            api_key=api_key,
            http_options=types.HttpOptions(timeout=45000),
        )
        self.embedding_model = "gemini-embedding-001"
        # Keep this in sync with DocumentChunk.embedding and the persisted
        # pgvector(3072) column. Gemini returns 3072 dimensions by default.
        self.embedding_dimensions = 3072
        self.generation_model = (
            generation_model
            or settings.GEMINI_GENERATION_MODEL
            or os.getenv("GEMINI_GENERATION_MODEL", "gemini-3.8-flash")
        )

    def _call_with_retries(
        self,
        operation: str,
        request,
        *,
        retries: int = 2,
        rate_limit_delay: int = 5,
    ):
        """Retry temporary Gemini capacity, timeout, and rate-limit errors."""
        import time
        import httpx
        from google.genai.errors import APIError

        for attempt in range(retries + 1):
            try:
                return request()
            except httpx.TimeoutException:
                if attempt == retries:
                    raise
                delay = 2 ** attempt
                print(
                    f"Gemini {operation} timed out; retrying in {delay}s "
                    f"({retries - attempt} retries left).",
                    flush=True,
                )
                time.sleep(delay)
            except APIError as error:
                if error.code not in {429, 500, 503, 504} or attempt == retries:
                    raise
                delay = rate_limit_delay if error.code == 429 else 2 ** attempt
                print(
                    f"Gemini {operation} returned {error.code}; retrying in {delay}s "
                    f"({retries - attempt} retries left).",
                    flush=True,
                )
                time.sleep(delay)

    def get_embeddings(self, texts: List[str]) -> List[List[float]]:
        # The new genai SDK might fail if we send too many in one batch.
        # Batch inputs and retry transient capacity/rate-limit errors.
        all_embeddings = []
        batch_size = 20

        for i in range(0, len(texts), batch_size):
            batch = texts[i:i + batch_size]
            response = self._call_with_retries(
                "embeddings",
                lambda b=batch: self.client.models.embed_content(
                    model=self.embedding_model,
                    contents=b,
                    config=types.EmbedContentConfig(
                        output_dimensionality=self.embedding_dimensions,
                    ),
                ),
                retries=3,
                rate_limit_delay=30,
            )
            batch_embeddings = [embedding.values for embedding in response.embeddings]
            if len(batch_embeddings) != len(batch):
                raise ValueError(
                    f"Gemini returned {len(batch_embeddings)} embeddings for {len(batch)} inputs."
                )
            if any(len(embedding) != self.embedding_dimensions for embedding in batch_embeddings):
                raise ValueError(
                    f"Gemini returned an embedding with an unexpected dimension; expected {self.embedding_dimensions}."
                )
            all_embeddings.extend(batch_embeddings)

        return all_embeddings

    def generate_answer(self, prompt: str, context: str) -> str:
        full_prompt = f"Context:\n{context}\n\nQuestion:\n{prompt}"
        config = types.GenerateContentConfig(
            automatic_function_calling=types.AutomaticFunctionCallingConfig(disable=True),
        )
        response = self._call_with_retries(
            "generation",
            lambda: self.client.models.generate_content(
                model=self.generation_model,
                contents=full_prompt,
                config=config,
            ),
        )
        if not response.text:
            raise ValueError("Gemini returned an empty response.")
        return response.text

    def generate_answer_stream_sync(self, prompt: str, context: str):
        """Synchronous streaming — safe to call from a sync def endpoint."""
        full_prompt = f"Context:\n{context}\n\nQuestion:\n{prompt}"
        config = types.GenerateContentConfig(
            automatic_function_calling=types.AutomaticFunctionCallingConfig(disable=True),
        )
        response = self._call_with_retries(
            "streaming generation",
            lambda: self.client.models.generate_content_stream(
                model=self.generation_model,
                contents=full_prompt,
                config=config,
            ),
        )
        for chunk in response:
            if chunk.text:
                yield chunk.text

    async def generate_answer_stream(self, prompt: str, context: str):
        """Async streaming — uses the async client to avoid blocking the event loop."""
        full_prompt = f"Context:\n{context}\n\nQuestion:\n{prompt}"
        config = types.GenerateContentConfig(
            automatic_function_calling=types.AutomaticFunctionCallingConfig(disable=True),
        )
        async_response = await self.client.aio.models.generate_content_stream(
            model=self.generation_model,
            contents=full_prompt,
            config=config,
        )
        async for chunk in async_response:
            if chunk.text:
                yield chunk.text

    def generate_structured(self, prompt: str, context: str, response_schema: type) -> any:
        full_prompt = f"Context:\n{context}\n\nPrompt:\n{prompt}"
        response = self._call_with_retries(
            "structured generation",
            lambda: self.client.models.generate_content(
                model=self.generation_model,
                contents=full_prompt,
                config=types.GenerateContentConfig(
                    response_mime_type="application/json",
                    response_schema=response_schema,
                    automatic_function_calling=types.AutomaticFunctionCallingConfig(disable=True),
                ),
            ),
        )
        if not response.text:
            raise ValueError("Gemini returned an empty structured response.")
        # Parse the JSON response into the Pydantic model
        return response_schema.model_validate_json(_strip_json_fences(response.text))
