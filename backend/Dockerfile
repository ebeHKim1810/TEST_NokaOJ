FROM python:3.11-slim

WORKDIR /app
ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PYTHONPATH=/app

RUN apt-get update && apt-get install -y --no-install-recommends \
    g++ gcc libpq-dev fonts-dejavu-core && \
    rm -rf /var/lib/apt/lists/*

COPY backend/requirements.txt /app/backend/requirements.txt
RUN pip install --no-cache-dir -r /app/backend/requirements.txt

COPY backend /app/backend
COPY judge /app/judge
COPY database /app/database
COPY scripts /app/scripts

RUN useradd -m -u 1000 noka && mkdir -p /app/storage && chown -R noka:noka /app/storage
USER noka

EXPOSE 8000
CMD ["sh", "-c", "cd /app/backend && alembic upgrade head && cd /app && uvicorn backend.app.main:app --host 0.0.0.0 --port ${PORT:-8000}"]
