"""All runtime configuration, read from AUDIUM_* environment variables.

Every option is documented in docs/configuration.md; keep both in sync.
"""

from functools import cached_property
from pathlib import Path
from typing import Literal

from pydantic import field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_prefix="AUDIUM_", extra="ignore")

    # Paths
    data_dir: Path = Path("/data")
    music_dir: Path = Path("/music")
    database_url: str | None = None

    # HTTP
    host: str = "0.0.0.0"
    port: int = 8080
    base_path: str = ""
    trusted_proxies: str = "127.0.0.1"
    cookie_secure: Literal["auto", "true", "false"] = "auto"
    access_log: bool = False
    api_db_readers: int = 1
    web_dir: Path = Path("/opt/audium/web")
    max_transcodes: int = 4
    subsonic_enabled: bool = True
    # Origins of the audium apps (Tauri), allowed to call /api with a bearer token (CORS, never
    # with cookies). Comma-separated; empty: no app can connect.
    app_origins: str = "tauri://localhost,http://tauri.localhost,https://tauri.localhost"

    # Logging
    log_level: str = "info"
    log_format: Literal["json", "console"] = "json"

    # Auth
    session_ttl_days: int = 30
    admin_user: str | None = None
    admin_password: str | None = None
    login_max_attempts: int = 10
    login_window_minutes: int = 15
    # Encrypts the Subsonic app passwords. Unset: a random key in <data>/secret.key.
    secret_key: str | None = None

    # Demo mode (docs/demo.md): one shared read-only account, shown on the login page. Nothing
    # can be changed through the API, and no admin can log in.
    demo: bool = False
    demo_user: str = "demo"
    demo_password: str = "demo"

    # Library / scanner
    library_roots: str | None = None
    scan_on_start: bool = True
    scan_interval_minutes: int = 360
    scan_workers: int = 4
    analysis_enabled: bool = True
    analysis_workers: int = 1
    # Download the pre-trained style/fingerprint models (~20 MB) into <data>/models on first use.
    analysis_download_models: bool = True
    missing_grace_days: int = 7
    ignored_articles: str = "The El La Los Las Le Les Os As O A"

    @field_validator("base_path")
    @classmethod
    def _normalize_base_path(cls, v: str) -> str:
        v = v.strip().rstrip("/")
        if v and not v.startswith("/"):
            v = "/" + v
        return v

    @property
    def db_url(self) -> str:
        return self.database_url or f"sqlite:///{self.data_dir / 'audium.db'}"

    @property
    def covers_dir(self) -> Path:
        return self.data_dir / "covers"

    @property
    def vectors_dir(self) -> Path:
        return self.data_dir / "vectors"

    @property
    def secret_key_file(self) -> Path:
        return self.data_dir / "secret.key"

    @property
    def backups_dir(self) -> Path:
        return self.data_dir / "backups"

    @cached_property
    def app_origin_list(self) -> list[str]:
        return [o.strip().rstrip("/") for o in self.app_origins.split(",") if o.strip()]

    @cached_property
    def articles(self) -> tuple[str, ...]:
        return tuple(a.casefold() for a in self.ignored_articles.split() if a)
