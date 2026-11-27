from typing import List, Sequence
import os
from google import genai
from google.genai import types
from app.core.config import settings
from .provider import AIProvider

DEFAULT_FALLBACK_MODELS = (
    "gemini-3.5-flash",
    "gemini-3.1-flash-lite",
    "gemini-3.5-flash-lite",
    "gemini-3-flash-preview",
    "gemini-3.6-flash",
    "gemini-3.8-flash",
)


def _strip_json_fences(text: str) -> str:
    cleaned = text.strip()
    if cleaned.startswith("```"):
        lines = cleaned.splitlines()
        if len(lines) >= 3 and lines[-1].strip().startswith("```"):
            cleaned = "\n".join(lines[1:-1]).strip()
    return cleaned


class GeminiProvider(AIProvider):
    def __init__(
        self,
        api_key: str,
        generation_model: str | None = None,
        fallback_models: Sequence[str] | None = None,
    ):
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
            or os.getenv("GEMINI_GENERATION_MODEL", "gemini-3.5-flash")
        )
        configured_fallbacks = (
            list(fallback_models)
            if fallback_models is not None
            else [
                m.strip()
                for m in settings.GEMINI_FALLBACK_MODELS.split(",")
                if m.strip()
            ]
        )
        self.fallback_models = configured_fallbacks or list(DEFAULT_FALLBACK_MODELS)

    def _candidate_models(self) -> list[str]:
        candidates: list[str] = []
        for model in [self.generation_model, *self.fallback_models, *DEFAULT_FALLBACK_MODELS]:
            if model and model not in candidates:
                candidates.append(model)
        return candidates

    @staticmethod
    def _is_retryable(exc: Exception) -> bool:
        import httpx
        from google.genai.errors import APIError

        if isinstance(exc, httpx.TimeoutException):
            return True
        if isinstance(exc, APIError):
            return exc.code in {404, 429, 500, 503, 504}
        return isinstance(exc, ValueError)

    @staticmethod
    def _friendly_error(exc: Exception) -> str:
        import httpx
        from google.genai.errors import APIError

        if isinstance(exc, httpx.TimeoutException):
            return "The AI service timed out. Please try again shortly."
        if isinstance(exc, APIError):
            if exc.code == 429:
                return "The AI service is temporarily rate-limited. Please try again in a moment."
            if exc.code in {500, 503, 504}:
                return "The AI service is temporarily busy. Please try again in a moment."
        return str(exc)

    @staticmethod
    def _short_error(exc: Exception) -> str:
        return str(exc).splitlines()[0][:120]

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

    def _call_with_model_fallback(self, operation: str, request_for_model):
        """Try the primary model and automatically fail over across backup Flash models."""
        last_error: Exception | None = None
        for model in self._candidate_models():
            try:
                return request_for_model(model)
            except Exception as exc:
                if not self._is_retryable(exc):
                    raise
                last_error = exc
                print(
                    f"Gemini {operation} with {model} failed ({self._short_error(exc)}); "
                    f"trying next model.",
                    flush=True,
                )
        assert last_error is not None
        raise RuntimeError(self._friendly_error(last_error)) from last_error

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

        def _run(model: str) -> str:
            response = self.client.models.generate_content(
                model=model,
                contents=full_prompt,
                config=config,
            )
            if not response.text:
                raise ValueError(f"Gemini model {model} returned an empty response.")
            return response.text

        return self._call_with_model_fallback("generation", _run)

    def generate_answer_stream_sync(self, prompt: str, context: str):
        """Synchronous streaming with model fallback before any text is yielded."""
        full_prompt = f"Context:\n{context}\n\nQuestion:\n{prompt}"
        config = types.GenerateContentConfig(
            automatic_function_calling=types.AutomaticFunctionCallingConfig(disable=True),
        )
        last_error: Exception | None = None
        for model in self._candidate_models():
            yielded_any = False
            try:
                response = self.client.models.generate_content_stream(
                    model=model,
                    contents=full_prompt,
                    config=config,
                )
                for chunk in response:
                    if chunk.text:
                        yielded_any = True
                        yield chunk.text
                if yielded_any:
                    return
                raise ValueError(f"Gemini model {model} returned an empty stream.")
            except Exception as exc:
                if yielded_any or not self._is_retryable(exc):
                    raise
                last_error = exc
                print(
                    f"Gemini streaming with {model} failed ({self._short_error(exc)}); "
                    f"trying next model.",
                    flush=True,
                )
        if last_error is not None:
            raise RuntimeError(self._friendly_error(last_error)) from last_error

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

        def _run(model: str):
            response = self.client.models.generate_content(
                model=model,
                contents=full_prompt,
                config=types.GenerateContentConfig(
                    response_mime_type="application/json",
                    response_schema=response_schema,
                    automatic_function_calling=types.AutomaticFunctionCallingConfig(disable=True),
                ),
            )
            if not response.text:
                raise ValueError(f"Gemini model {model} returned an empty structured response.")
            return response_schema.model_validate_json(_strip_json_fences(response.text))

        return self._call_with_model_fallback("structured generation", _run)
