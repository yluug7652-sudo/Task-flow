# Local infrastructure

`docker compose up -d --wait` from the root starts PostgreSQL 18 and Redis 8.
Services bind only to loopback; volumes persist data. These credentials are for local use only.
Never run `docker compose down -v` unless you intend to delete local data.

The initial worker has no Docker. Real checks use native PostgreSQL 15 and Redis 7 instead.
Compose runtime and its image versions remain unverified on that worker.
Deployment, backups, TLS and managed services are later-phase work.
