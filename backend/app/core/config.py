from pydantic import AnyHttpUrl, Field, field_validator, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    ENVIRONMENT: str = "development"
    SECRET_KEY: str = "insecure_dev_secret_key_change_in_production_32bytes_min"
    SESSION_COOKIE_NAME: str = "chess_session_id"
    SESSION_MAX_AGE_SECONDS: int = 86400 * 7  # 7 days
    AUTH_PASSWORD_HASH_WORKERS: int = Field(default=4, ge=1, le=16)
    SENTRY_DSN: str = ""
    SENTRY_RELEASE: str = ""
    SENTRY_TRACES_SAMPLE_RATE: float = Field(default=0.05, ge=0, le=1)
    UPTIME_API_HEARTBEAT_URL: str = ""
    UPTIME_WORKER_HEARTBEAT_URL: str = ""
    UPTIME_HEARTBEAT_INTERVAL_SECONDS: int = Field(default=60, ge=15, le=3600)
    # Port for the worker's Prometheus /metrics endpoint (Prometheus and the heartbeat scrape 8001).
    WORKER_METRICS_PORT: int = Field(default=8001, ge=1, le=65535)
    # Daily housekeeping: how long finished background work and expired links are kept.
    OUTBOX_RETENTION_DAYS: int = Field(default=30, ge=1, le=3650)
    FAILED_OUTBOX_RETENTION_DAYS: int = Field(default=90, ge=1, le=3650)
    ACCOUNT_TOKEN_RETENTION_DAYS: int = Field(default=30, ge=1, le=3650)

    DATABASE_URL: str = (
        "postgresql+asyncpg://chess_admin:chess_secure_pass_2025@localhost:5432/chess_academy"
    )
    # Log every SQL statement; noisy and memory-hungry, so opt-in for debugging only.
    DB_ECHO: bool = False
    DB_POOL_SIZE: int = Field(default=5, ge=1, le=100)
    DB_MAX_OVERFLOW: int = Field(default=10, ge=0, le=100)
    DB_POOL_TIMEOUT_SECONDS: int = Field(default=30, ge=1, le=120)
    REDIS_URL: str = "redis://localhost:6379/0"
    REDIS_MAX_CONNECTIONS: int = Field(default=100, ge=10, le=10000)

    FRONTEND_URL: str = "http://localhost:5173"
    CORS_ORIGINS: list[str | AnyHttpUrl] = [
        "http://localhost:5173",
        "http://127.0.0.1:5173",
        "http://localhost:3000",
    ]

    SMTP_HOST: str = "localhost"
    SMTP_PORT: int = 1025
    SMTP_USER: str = ""
    SMTP_PASSWORD: str = ""
    SMTP_USE_TLS: bool = False
    SMTP_USE_SSL: bool = False
    MAIL_FROM: str = "academy@chessplatform.com"
    # The product's name everywhere people see it (emails, two-step sign-in, pages). Change it
    # here (and in frontend/src/lib/brand.ts) to rename the product.
    PRODUCT_NAME: str = "Meeting Scheduler"
    # Shown on the Terms and Privacy pages: who runs the service and how to reach them
    # (India's DPDP Act asks for a contact for privacy questions and complaints).
    LEGAL_NAME: str = ""
    LEGAL_CONTACT_EMAIL: str = ""
    LEGAL_ADDRESS: str = ""
    # Change when the terms change; organisations accept a specific version.
    TERMS_VERSION: str = "2026-12-09"
    MAIL_FROM_NAME: str = "Meeting Scheduler"
    # Off = no email at all: staff are alerted in the app (bell + push) and admins contact
    # clients by WhatsApp or phone. Everything works either way.
    EMAIL_ENABLED: bool = True

    # Web Push (free, via the browsers' push services). Generate a pair with
    # `python -m app.cli generate-vapid-keys`; empty keys switch push off.
    VAPID_PUBLIC_KEY: str = ""
    VAPID_PRIVATE_KEY: str = ""
    # Contact URL for push services; the site address is fine, no email needed.
    VAPID_SUBJECT: str = ""
    # Fallback prefix of booking references (each organisation normally has its own).
    BOOKING_REFERENCE_PREFIX: str = Field(default="BK", pattern=r"^[A-Z]{2,4}$")
    # Older public links without an organisation (e.g. /book-demo) open this one.
    DEFAULT_ORGANIZATION_SLUG: str = "thirumal-chess-academy"
    # Run queries as this non-superuser role so row-level security applies (local Docker,
    # where the login role is a superuser). Empty when the login role is already restricted.
    DB_SET_ROLE: str = ""
    # Where new organisations and seat requests are announced (besides the bell).
    PLATFORM_OWNER_EMAIL: str = ""
    # Days in the owner's Insights (bookings and emails per day) follow this time zone.
    PLATFORM_TIMEZONE: str = "Asia/Kolkata"
    # Shown next to "emails today" in Insights (Gmail allows about 500 a day).
    EMAIL_DAILY_LIMIT: int = Field(default=500, ge=0)
    # Razorpay (Premium subscriptions). Test keys start with rzp_test_. See docs/setup-razorpay.md.
    RAZORPAY_KEY_ID: str = ""
    RAZORPAY_KEY_SECRET: str = ""
    RAZORPAY_WEBHOOK_SECRET: str = ""
    # Public booking requests allowed per client IP address per hour.
    PUBLIC_BOOKINGS_PER_IP_PER_HOUR: int = Field(default=20, ge=1, le=1000)
    # New organisations registered per client IP address per hour (spam protection).
    REGISTRATIONS_PER_IP_PER_HOUR: int = Field(default=5, ge=1, le=1000)

    MEILISEARCH_URL: str = "http://localhost:7700"
    MEILISEARCH_API_KEY: str = "local-development-only-change-before-deploying"

    GOOGLE_CLIENT_ID: str = ""
    GOOGLE_CLIENT_SECRET: str = ""
    GOOGLE_REDIRECT_URI: str = "http://localhost:5173/api/v1/integrations/google/callback"

    @field_validator("CORS_ORIGINS", mode="before")
    def assemble_cors_origins(cls, v: str | list[str]) -> list[str]:
        if isinstance(v, str) and not v.startswith("["):
            return [i.strip() for i in v.split(",")]
        elif isinstance(v, list):
            return [str(origin) for origin in v]
        return []

    @model_validator(mode="after")
    def validate_production_security(self) -> "Settings":
        if self.ENVIRONMENT.lower() == "production":
            known_sample_keys = {
                "insecure_dev_secret_key_change_in_production_32bytes_min",
                "super_secure_random_key_replace_this_with_64_characters_min",
            }
            if (
                len(self.SECRET_KEY.encode("utf-8")) < 32
                or self.SECRET_KEY in known_sample_keys
                or any(
                    marker in self.SECRET_KEY.lower()
                    for marker in ("replace", "change_me", "example")
                )
            ):
                raise ValueError(
                    "Production SECRET_KEY must be a unique random value of at least 32 bytes"
                )
            if not self.CORS_ORIGINS or any(str(origin) == "*" for origin in self.CORS_ORIGINS):
                raise ValueError("Production CORS_ORIGINS must list the exact academy HTTPS origin")
            if any(not str(origin).startswith("https://") for origin in self.CORS_ORIGINS):
                raise ValueError("Every production CORS origin must use HTTPS")
            allowed_origins = {str(origin).rstrip("/") for origin in self.CORS_ORIGINS}
            if self.FRONTEND_URL.rstrip("/") not in allowed_origins:
                raise ValueError(
                    "Production FRONTEND_URL must match one of the allowed CORS origins"
                )
            if self.EMAIL_ENABLED and not (self.SMTP_HOST and self.MAIL_FROM):
                raise ValueError(
                    "Set SMTP_HOST and MAIL_FROM, or EMAIL_ENABLED=false to run without email"
                )
            if bool(self.VAPID_PUBLIC_KEY) != bool(self.VAPID_PRIVATE_KEY):
                raise ValueError("Set both VAPID_PUBLIC_KEY and VAPID_PRIVATE_KEY, or neither")
        return self

    model_config = SettingsConfigDict(
        env_file=".env", env_file_encoding="utf-8", case_sensitive=True, extra="ignore"
    )


settings = Settings()
